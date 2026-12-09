import * as fs from 'fs'
import * as path from 'path'
import { consola } from 'consola'
import * as tileCodec from '#services/publish/merge/tileCodec'
import * as tileMerge from '#services/publish/merge/tileMerge'
import * as manifestDiff from '#services/publish/merge/manifestDiff'
import * as tileStore from '#services/publish/store/tileStore'
import * as objectKeys from '#services/publish/store/objectKeys'
import * as concurrency from '#utils/concurrency'
import * as tileBytes from '#utils/tileBytes'
import { manifestText, MANIFEST_FILE } from '#services/publish/contribution/contributionManifest'
import type { KreisDiff } from '#services/publish/merge/dryRun'
import type { Store } from '#services/publish/store/s3Client'

export const BACKUP_FOLDER = 'out_backup'
export const RUN_FILE = 'run.json'
const MAX_ATTEMPTS = 3
const CONCURRENCY = 8
const PROGRESS_EVERY = 500
const MAX_LISTED = 20

export interface RunOptions {
    baseDir:string
    backupRoot:string
    cacheSeconds:number
    now?:Date
    // Called with the plan after phase 1 (nothing written yet). Returning false aborts the run.
    confirm?:(plan:RunPlan) => Promise<boolean>
}

export interface RunPlan {
    created:number
    replaced:number
    deleted:number
    unchanged:number
    manifests:string[]
}

export interface RunResult {
    created:number
    replaced:number
    deleted:number
    unchanged:number
    backupDir:string|null
    manifests:string[]
    // tiles that were really written (created, replaced or deleted), sorted by tile order
    writtenTiles:string[]
}

type Action = 'create' | 'replace' | 'unchanged' | 'delete' | 'nothing'

interface TilePlan {
    tile:string
    action:Action
    // the state that was read from the public bucket
    etag:string|null
    publicSha:string|null
    publicBytes:Buffer|null
    // the merged result, null if no feature is left
    bytes:Buffer|null
    sha:string|null
    problems:string[]
    tooBig:boolean
}

interface RunInfo {
    run:string
    kreise:string[]
    tiles:{ [tile:string]:{ before:string|null, after:string|null } }
}

export function defaultBackupRoot():string {
    if( !process.env.KATASTER_PATH ) {
        throw new Error('KATASTER_PATH ist nicht gesetzt')
    }
    return path.join(process.env.KATASTER_PATH, BACKUP_FOLDER)
}

export function runName(now:Date):string {
    return now.toISOString().replace(/[-:]/g, '').replace('T', '-').substring(0, 15)
}

function formatNotes(items:string[]):string {
    return items.slice(0, MAX_LISTED).join('\n') + (items.length > MAX_LISTED ? '\n… und ' + (items.length - MAX_LISTED) + ' weitere' : '')
}

function has(obj:object, key:string):boolean {
    return Object.prototype.hasOwnProperty.call(obj, key)
}

function contributionFile(baseDir:string, kreis:string, tile:string):string {
    return path.join(baseDir, kreis, ...tile.split('/')) + '.pbf'
}

function createRunFolder(root:string, name:string):{ dir:string, name:string } {
    fs.mkdirSync(root, { recursive: true })
    for( let n = 1; ; n++ ) {
        const candidate = n === 1 ? name : name + '-' + n
        const dir = path.join(root, candidate)
        try {
            fs.mkdirSync(dir)
            return { dir, name: candidate }
        }
        catch( e ) {
            if( e.code !== 'EEXIST' ) {
                throw new Error('Der Sicherungsordner ' + dir + ' kann nicht angelegt werden (' + (e.code || e.message) + '). Es wurde nichts veröffentlicht.')
            }
        }
    }
}

function writeRunInfo(dir:string, info:RunInfo):void {
    const tiles:RunInfo['tiles'] = {}
    Object.keys(info.tiles).sort(manifestDiff.byTile).forEach(tile => { tiles[tile] = info.tiles[tile] })
    const text = JSON.stringify({ run: info.run, kreise: info.kreise, tiles }, null, 4) + '\n'
    try {
        fs.writeFileSync(path.join(dir, RUN_FILE), text)
    }
    catch( e ) {
        throw new Error('Die Datei ' + path.join(dir, RUN_FILE) + ' kann nicht geschrieben werden (' + (e.code || e.message) + '). Es wurde nichts veröffentlicht.')
    }
}

function removeBackup(dir:string, tile:string):void {
    fs.rmSync(path.join(dir, ...tile.split('/')) + '.pbf', { force: true })
}

function writeBackup(dir:string, tile:string, bytes:Buffer):void {
    const file = path.join(dir, ...tile.split('/')) + '.pbf'
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, bytes)
    }
    catch( e ) {
        throw new Error('Die Sicherung ' + file + ' kann nicht geschrieben werden (' + (e.code || e.message) + '). Kachel ' + tile + ' wurde nicht verändert.')
    }
}

// Reads the public tile once and folds all requested Kreise that touch it into one result (phase 1: no writes).
async function computeTile(store:Store, tile:string, kreise:KreisDiff[], baseDir:string):Promise<TilePlan> {
    const current = await tileStore.readPublicTile(store, tile)
    const plan:TilePlan = {
        tile, action: 'nothing', etag: current ? current.etag : null, publicSha: current ? current.sha256 : null,
        publicBytes: current ? current.bytes : null, bytes: null, sha: null, problems: [], tooBig: false
    }
    let decoded:tileCodec.DecodedTile|null = null
    if( current ) {
        try {
            decoded = tileCodec.decodeTile(tileCodec.gunzipTile(current.bytes))
        }
        catch( e ) {
            plan.problems.push('Kachel ' + tile + ': die veröffentlichte Kachel ist nicht lesbar (' + (e.code || e.message) + ')')
            return plan
        }
    }
    for( const k of kreise ) {
        const contributes = has(k.local.tiles, tile)
        let contribution:tileCodec.DecodedTile|null = null
        if( contributes ) {
            const file = contributionFile(baseDir, k.kreis, tile)
            try {
                const contributionBytes = fs.readFileSync(file)
                if( tileStore.sha256Of(contributionBytes) !== k.local.tiles[tile] ) {
                    plan.problems.push('Kachel ' + tile + ': der Beitrag ' + file + ' stimmt nicht mehr mit dem Manifest überein, bitte "genmap publish-prepare ' + k.kreis + '" erneut ausführen')
                    return plan
                }
                contribution = tileCodec.decodeTile(tileCodec.gunzipTile(contributionBytes))
            }
            catch( e ) {
                plan.problems.push('Kachel ' + tile + ': der Beitrag ' + file + ' ist nicht lesbar (' + (e.code || e.message) + ')')
                return plan
            }
        }
        const filter = tileMerge.buildOwnerFilter(k.local, k.remote)
        const merged = tileMerge.mergeTile(decoded, contribution, filter)
        tileMerge.checkMerged(decoded, merged, contribution, filter, tile, tileMerge.buildOwnerFilter(k.local, null)).forEach(p => plan.problems.push(p))
        decoded = merged
    }
    if( decoded ) {
        plan.bytes = tileBytes.gzipTile(tileCodec.encodeTile(decoded, tileMerge.KNOWN_LAYERS))
        // the bytes that will be uploaded must decode to exactly the tile that was checked
        try {
            tileMerge.checkRoundTrip(decoded, tileCodec.decodeTile(tileCodec.gunzipTile(plan.bytes)), tile).forEach(p => plan.problems.push(p))
        }
        catch( e ) {
            plan.problems.push('Kachel ' + tile + ': die kodierte Kachel ist nicht lesbar (' + (e.code || e.message) + ')')
        }
        plan.sha = tileStore.sha256Of(plan.bytes)
        if( tileBytes.classifyTileSize(plan.bytes.length) === 'fail' ) {
            plan.tooBig = true
            plan.problems.push('Kachel ' + tile + ': ' + Math.round(plan.bytes.length / 1024) + ' KB (gzip) sind mehr als erlaubt (' + Math.round(tileBytes.TILE_MAX_BYTES / 1024) + ' KB)')
        }
        else if( tileBytes.classifyTileSize(plan.bytes.length) === 'warn' ) {
            consola.warn('Kachel ' + tile + ' ist mit ' + Math.round(plan.bytes.length / 1024) + ' KB (gzip) größer als ' + Math.round(tileBytes.TILE_WARN_BYTES / 1024) + ' KB')
        }
    }
    if( plan.bytes === null ) {
        plan.action = current ? 'delete' : 'nothing'
    }
    else if( !current ) {
        plan.action = 'create'
    }
    else {
        plan.action = plan.sha === current.sha256 ? 'unchanged' : 'replace'
    }
    if( plan.action === 'unchanged' || plan.action === 'nothing' ) {
        plan.publicBytes = null
    }
    return plan
}

// The union of the owner filters of the Kreise that touch one tile (previous and current Gemeinden).
function ownerFilterOf(kreise:KreisDiff[]):tileMerge.OwnerFilter {
    const filter:tileMerge.OwnerFilter = { gemeinden: new Set<string>(), adminIds: new Set<string>() }
    kreise.forEach(k => {
        const own = tileMerge.buildOwnerFilter(k.local, k.remote)
        own.gemeinden.forEach(id => filter.gemeinden.add(id))
        own.adminIds.forEach(id => filter.adminIds.add(id))
    })
    return filter
}

// Reads a written tile again. Another content than ours is fine if someone else merged their Kreis into it after our
// write (concurrent publication, AD-10): the features of our Kreise must still be exactly the ones we wrote.
async function verifyTile(store:Store, written:{ tile:string, after:string|null, bytes:Buffer|null }, filter:tileMerge.OwnerFilter):Promise<string|null> {
    const key = objectKeys.tileKey(written.tile)
    let current:tileStore.PublicTile|null
    try {
        current = await tileStore.readPublicTile(store, written.tile)
    }
    catch( e ) {
        return e.message
    }
    if( current === null ) {
        return written.after === null ? null : key + ' fehlt nach dem Schreiben'
    }
    if( written.after !== null && current.sha256 === written.after ) {
        return null
    }
    let stored:tileCodec.DecodedTile
    try {
        stored = tileCodec.decodeTile(tileCodec.gunzipTile(current.bytes))
    }
    catch( e ) {
        return key + ' ist nach dem Schreiben nicht lesbar (' + (e.code || e.message) + ')'
    }
    const ours = written.bytes ? tileCodec.decodeTile(tileCodec.gunzipTile(written.bytes)) : null
    const problems = tileMerge.checkOwnedKept(ours, stored, filter, written.tile)
    if( problems.length > 0 ) {
        return problems.join('; ')
    }
    consola.info('Die Kachel ' + written.tile + ' wurde nach dem Schreiben von jemand anderem erneut verschmolzen; die Objekte der veröffentlichten Kreise sind unverändert.')
    return null
}

function progress(label:string, done:number, total:number):void {
    if( total >= PROGRESS_EVERY && (done % PROGRESS_EVERY === 0) && done < total ) {
        consola.info(label + ': ' + done + ' von ' + total)
    }
}

export async function publishRun(store:Store, plans:KreisDiff[], options:RunOptions):Promise<RunResult> {
    const kreise = plans.slice().sort((a, b) => a.kreis < b.kreis ? -1 : a.kreis > b.kreis ? 1 : 0)
    const touched:string[] = []
    kreise.forEach(k => {
        k.diff.tiles.new.concat(k.diff.tiles.changed, k.diff.tiles.removed).forEach(tile => {
            if( touched.indexOf(tile) < 0 ) {
                touched.push(tile)
            }
        })
    })
    touched.sort(manifestDiff.byTile)
    kreise.forEach(k => {
        const d = k.diff
        if( k.remote && d.tiles.new.length + d.tiles.changed.length + d.tiles.removed.length + d.gemeinden.added.length + d.gemeinden.removed.length + d.adminIds.added.length + d.adminIds.removed.length === 0 ) {
            consola.info('Kreis ' + k.kreis + ': keine neuen, geänderten oder entfernten Kacheln und gleiche Gemeinden, es werden keine Kacheln geschrieben')
        }
    })
    const involvedByTile:{ [tile:string]:KreisDiff[] } = {}
    kreise.forEach(k => {
        k.diff.tiles.new.concat(k.diff.tiles.changed, k.diff.tiles.removed).forEach(tile => {
            (involvedByTile[tile] = involvedByTile[tile] || []).push(k)
        })
    })

    // Phase 1: compute and check everything in memory, nothing is written.
    consola.start('Prüfe und verschmelze ' + touched.length + ' Kacheln (es wird noch nichts geschrieben)')
    const computed:TilePlan[] = new Array(touched.length)
    let done = 0
    await concurrency.forEachLimit(touched, CONCURRENCY, async (tile, index) => {
        computed[index] = await computeTile(store, tile, involvedByTile[tile], options.baseDir)
        done++
        progress('Kacheln geprüft', done, touched.length)
    })
    const problems:string[] = []
    computed.forEach(p => p.problems.forEach(text => problems.push(text)))
    if( problems.length > 0 ) {
        throw new Error('Es wurde nichts veröffentlicht. ' + problems.length + ' Probleme gefunden:\n' + formatNotes(problems))
    }

    const writes = computed.filter(p => p.action === 'create' || p.action === 'replace' || p.action === 'delete')
    const manifestBytes:{ [kreis:string]:Buffer } = {}
    const pendingManifests:string[] = []
    for( const k of kreise ) {
        const bytes = fs.readFileSync(path.join(options.baseDir, k.kreis, MANIFEST_FILE))
        manifestBytes[k.kreis] = bytes
        const stored = await tileStore.readManifestBytes(store, k.kreis)
        if( stored === null || !stored.equals(bytes) ) {
            pendingManifests.push(k.kreis)
        }
        else {
            consola.info('Kreis ' + k.kreis + ': das veröffentlichte Manifest ist bereits identisch und wird nicht neu geschrieben')
        }
    }
    const plan:RunPlan = {
        created: computed.filter(p => p.action === 'create').length,
        replaced: computed.filter(p => p.action === 'replace').length,
        deleted: computed.filter(p => p.action === 'delete').length,
        unchanged: computed.filter(p => p.action === 'unchanged').length,
        manifests: pendingManifests
    }
    consola.info('Plan: ' + plan.created + ' Kacheln neu, ' + plan.replaced + ' ersetzt, ' + plan.deleted + ' gelöscht, ' + plan.unchanged + ' unverändert; Manifest wird geschrieben für: ' + (plan.manifests.length > 0 ? plan.manifests.join(', ') : 'keinen Kreis'))
    if( options.confirm && (writes.length > 0 || pendingManifests.length > 0) && !(await options.confirm(plan)) ) {
        throw new Error('Abgebrochen. Es wurde nichts veröffentlicht.')
    }
    const result:RunResult = {
        created: 0, replaced: 0, deleted: 0, unchanged: computed.filter(p => p.action === 'unchanged').length,
        backupDir: null, manifests: [], writtenTiles: []
    }
    const written:{ tile:string, after:string|null, bytes:Buffer|null }[] = []

    // Phase 2: backups, run.json, conditional writes.
    if( writes.length > 0 ) {
        const folder = createRunFolder(options.backupRoot, runName(options.now || new Date()))
        result.backupDir = folder.dir
        const info:RunInfo = { run: folder.name, kreise: kreise.map(k => k.kreis), tiles: {} }
        writes.forEach(p => { info.tiles[p.tile] = { before: p.publicSha, after: p.sha } })
        writeRunInfo(folder.dir, info)
        consola.start('Schreibe ' + writes.length + ' Kacheln (Sicherung in ' + folder.dir + ')')
        const writtenTiles:string[] = []
        let written2 = 0
        let finished = false
        try {
        await concurrency.forEachLimit(writes, CONCURRENCY, async (first) => {
            let plan = first
            for( let attempt = 1; ; attempt++ ) {
                if( plan.action === 'unchanged' || plan.action === 'nothing' ) {
                    delete info.tiles[plan.tile]
                    removeBackup(folder.dir, plan.tile)
                    result.unchanged++
                    return
                }
                if( plan.publicBytes ) {
                    writeBackup(folder.dir, plan.tile, plan.publicBytes)
                }
                else {
                    removeBackup(folder.dir, plan.tile)
                }
                const outcome = plan.action === 'delete'
                    ? await tileStore.deletePublicTile(store, plan.tile, plan.etag)
                    : await tileStore.writePublicTile(store, plan.tile, plan.bytes, plan.sha, plan.etag, options.cacheSeconds)
                if( outcome === 'written' ) {
                    if( plan.action === 'create' ) { result.created++ }
                    else if( plan.action === 'replace' ) { result.replaced++ }
                    else { result.deleted++ }
                    info.tiles[plan.tile] = { before: plan.publicSha, after: plan.sha }
                    writtenTiles.push(plan.tile)
                    written.push({ tile: plan.tile, after: plan.sha, bytes: plan.bytes })
                    written2++
                    progress('Kacheln geschrieben', written2, writes.length)
                    return
                }
                if( attempt >= MAX_ATTEMPTS ) {
                    throw new Error('Die Kachel ' + objectKeys.tileKey(plan.tile) + ' wurde während des Schreibens ' + MAX_ATTEMPTS + ' Mal von jemand anderem verändert. Vermutlich veröffentlicht gerade noch jemand; bitte kurz warten und den Befehl wiederholen. Das Manifest wurde nicht veröffentlicht.')
                }
                consola.warn('Die Kachel ' + plan.tile + ' wurde zwischenzeitlich verändert, lese sie neu und verschmelze erneut (Versuch ' + attempt + ' von ' + MAX_ATTEMPTS + ')')
                plan = await computeTile(store, plan.tile, involvedByTile[plan.tile], options.baseDir)
                if( plan.problems.length > 0 ) {
                    throw new Error('Es wurden Kacheln geschrieben, das Manifest aber nicht. Kachel ' + plan.tile + ' besteht die Prüfung nach dem Neulesen nicht:\n' + formatNotes(plan.problems))
                }
            }
        })
        finished = true
        }
        finally {
            // run.json lists only what was really written, also if the run aborts
            const real:RunInfo['tiles'] = {}
            writtenTiles.forEach(t => { real[t] = info.tiles[t] })
            info.tiles = real
            try {
                writeRunInfo(folder.dir, info)
            }
            catch( e ) {
                if( finished ) {
                    throw e
                }
                consola.warn(e.message)
            }
        }

        result.writtenTiles = writtenTiles.slice().sort(manifestDiff.byTile)

        // Phase 3: verify what was written
        consola.start('Prüfe die geschriebenen Kacheln')
        const discrepancies:string[] = []
        let checked = 0
        await concurrency.forEachLimit(written, CONCURRENCY, async (w) => {
            const problem = await verifyTile(store, w, ownerFilterOf(involvedByTile[w.tile]))
            if( problem ) {
                discrepancies.push(problem)
            }
            checked++
            progress('Kacheln geprüft', checked, written.length)
        })
        if( discrepancies.length > 0 ) {
            throw new Error('Nach dem Schreiben stimmen ' + discrepancies.length + ' Kacheln nicht überein, das Manifest wurde nicht veröffentlicht. Der Vorgang kann wiederholt werden:\n' + formatNotes(discrepancies.sort()))
        }
    }

    // Phase 4: manifests last, each one verified after writing
    for( const kreis of pendingManifests ) {
        try {
            await tileStore.writeManifest(store, kreis, manifestBytes[kreis])
            const problem = await tileStore.verifyManifest(store, kreis, manifestBytes[kreis])
            if( problem ) {
                throw new Error(problem)
            }
        }
        catch( e ) {
            throw new Error('Manifest für ' + kreis + ' fehlgeschlagen: ' + e.message + (result.manifests.length > 0 ? '. Bereits geschrieben: ' + result.manifests.join(', ') : '. Es wurde noch kein Manifest geschrieben') + '. Der Vorgang kann wiederholt werden.')
        }
        result.manifests.push(kreis)
    }
    return result
}
