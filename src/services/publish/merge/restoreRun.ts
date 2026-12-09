import * as fs from 'fs'
import * as path from 'path'
import { consola } from 'consola'
import * as restorePlan from '#services/publish/merge/restorePlan'
import * as manifestDiff from '#services/publish/merge/manifestDiff'
import * as tileStore from '#services/publish/store/tileStore'
import * as objectKeys from '#services/publish/store/objectKeys'
import * as concurrency from '#utils/concurrency'
import { RUN_FILE } from '#services/publish/merge/publishRun'
import type { Store } from '#services/publish/store/s3Client'

const CONCURRENCY = 8
const MAX_LISTED = 20

export interface RestoreOptions {
    // the folder KATASTER_PATH/out_backup/<run>
    runDir:string
    force:boolean
    dryRun:boolean
    cacheSeconds:number
    // Called with the number of tiles to delete and restore after the plan was printed. Returning false aborts before any write.
    confirm?:(plan:{ restore:number, delete:number }) => Promise<boolean>
}

export interface RestoreResult extends restorePlan.RestoreOutcome {
    info:restorePlan.RunInfo
    // true if a plan was executed (not a dry run, not aborted, something to do)
    executed:boolean
    // true if something remains that the maintainer has to look at
    problems:boolean
}

function backupFile(runDir:string, tile:string):string {
    return path.join(runDir, ...tile.split('/')) + '.pbf'
}

function describeFs(file:string, e:any):string {
    return 'Die Datei ' + file + ' kann nicht gelesen werden (' + (e.code === 'ENOENT' ? 'fehlt' : (e.code || e.message)) + ')'
}

function readRunInfo(runDir:string):restorePlan.RunInfo {
    const file = path.join(runDir, RUN_FILE)
    let text:string
    try {
        text = fs.readFileSync(file, 'utf-8')
    }
    catch( e ) {
        throw new Error(describeFs(file, e) + '. Es wurde nichts verändert. Bitte den Betreuer informieren.')
    }
    let info:restorePlan.RunInfo
    try {
        info = restorePlan.parseRunInfo(text, file)
    }
    catch( e ) {
        throw new Error(e.message + ' Es wurde nichts verändert. Bitte den Betreuer informieren.')
    }
    if( info.run !== path.basename(runDir) ) {
        throw new Error('Die Datei ' + file + ' gehört zum Lauf "' + info.run + '", der Ordner heißt aber "' + path.basename(runDir) + '" (umbenannt oder kopiert?). Es wurde nichts verändert. Bitte den Betreuer informieren.')
    }
    return info
}

// All backups must exist and still match "before"; otherwise the whole restore aborts before anything is written.
function checkBackups(runDir:string, info:restorePlan.RunInfo):{ [tile:string]:boolean } {
    const backups:{ [tile:string]:boolean } = {}
    const problems:string[] = []
    Object.keys(info.tiles).sort(manifestDiff.byTile).forEach(tile => {
        const before = info.tiles[tile].before
        if( before === null ) {
            return
        }
        const file = backupFile(runDir, tile)
        let bytes:Buffer
        try {
            bytes = fs.readFileSync(file)
        }
        catch( e ) {
            problems.push(describeFs(file, e))
            return
        }
        if( tileStore.sha256Of(bytes) !== before ) {
            problems.push('Die Sicherung ' + file + ' stimmt nicht mehr mit der Prüfsumme in ' + RUN_FILE + ' überein (verändert?)')
            return
        }
        backups[tile] = true
    })
    if( problems.length > 0 ) {
        throw new Error('Die Sicherung ist unvollständig oder verändert, es wurde nichts zurückgeschrieben. ' + problems.length + ' Probleme:\n'
            + problems.slice(0, MAX_LISTED).join('\n') + (problems.length > MAX_LISTED ? '\n… und ' + (problems.length - MAX_LISTED) + ' weitere' : ''))
    }
    return backups
}

export async function restoreRun(store:Store, options:RestoreOptions):Promise<RestoreResult> {
    const info = readRunInfo(options.runDir)
    const tiles = Object.keys(info.tiles).sort(manifestDiff.byTile)
    const backups = checkBackups(options.runDir, info)

    consola.start('Lese den aktuellen Stand von ' + tiles.length + ' Kacheln')
    const states:{ [tile:string]:tileStore.PublicTile|null } = {}
    await concurrency.forEachLimit(tiles, CONCURRENCY, async (tile) => {
        states[tile] = await tileStore.readPublicTile(store, tile)
    })
    const current:{ [tile:string]:string|null } = {}
    tiles.forEach(tile => { current[tile] = states[tile] ? states[tile].sha256 : null })

    const items = restorePlan.planRestore(info, current, backups, options.force, manifestDiff.byTile)
    restorePlan.formatPlan(info, items).forEach(line => consola.log(line))

    const outcome:restorePlan.RestoreOutcome = { restored: [], deleted: [], already: [], skipped: [], failed: [] }
    items.forEach(i => {
        if( i.action === 'already' ) { outcome.already.push(i.tile) }
        else if( i.action === 'skip-changed' ) { outcome.skipped.push({ tile: i.tile, reason: 'seit dem Lauf verändert' }) }
    })
    const work = items.filter(i => i.action === 'restore' || i.action === 'delete')
    items.filter(i => i.action === 'error-no-backup').forEach(i => outcome.failed.push({ tile: i.tile, reason: 'keine Sicherung vorhanden' }))
    // Tiles changed since the run are skipped on purpose and listed; only failures and lost races make the command fail.
    const result:RestoreResult = { ...outcome, info, executed: false, problems: outcome.failed.length > 0 }
    if( options.dryRun ) {
        consola.success('Trockenlauf beendet, es wurde nichts geschrieben.')
        return result
    }
    if( work.length === 0 ) {
        consola.info('Es gibt nichts zurückzuschreiben.')
        return result
    }
    const restoreCount = work.filter(i => i.action === 'restore').length
    if( options.confirm && !(await options.confirm({ restore: restoreCount, delete: work.length - restoreCount })) ) {
        throw new Error('Abgebrochen. Es wurde nichts zurückgeschrieben.')
    }

    consola.start('Schreibe ' + work.length + ' Kacheln zurück')
    result.executed = true
    let stop = false
    let lostRace = false
    await concurrency.forEachLimit(work, CONCURRENCY, async (item) => {
        if( stop ) {
            outcome.failed.push({ tile: item.tile, reason: 'nicht bearbeitet, weil ein früherer Fehler den Vorgang abgebrochen hat' })
            return
        }
        const entry = info.tiles[item.tile]
        const state = states[item.tile]
        try {
            let written:string|null
            if( item.action === 'delete' ) {
                written = await tileStore.deletePublicTile(store, item.tile, state.etag)
            }
            else {
                const bytes = fs.readFileSync(backupFile(options.runDir, item.tile))
                if( tileStore.sha256Of(bytes) !== entry.before ) {
                    throw new Error('Die Sicherung ' + backupFile(options.runDir, item.tile) + ' hat sich während des Vorgangs verändert. Bitte den Betreuer informieren.')
                }
                written = await tileStore.writePublicTile(store, item.tile, bytes, entry.before, state ? state.etag : null, options.cacheSeconds)
            }
            if( written === 'conflict' ) {
                lostRace = true
                outcome.skipped.push({ tile: item.tile, reason: objectKeys.tileKey(item.tile) + ' wurde zwischenzeitlich verändert (vermutlich veröffentlicht gerade jemand), übersprungen' })
                return
            }
            const problem = await tileStore.verifyWritten(store, item.tile, item.action === 'delete' ? null : entry.before)
            if( problem ) {
                outcome.failed.push({ tile: item.tile, reason: problem })
            }
            else if( item.action === 'delete' ) {
                outcome.deleted.push(item.tile)
            }
            else {
                outcome.restored.push(item.tile)
            }
        }
        catch( e ) {
            stop = true
            outcome.failed.push({ tile: item.tile, reason: e.message })
        }
    })
    const sortTiles = (a:string, b:string) => manifestDiff.byTile(a, b)
    outcome.restored.sort(sortTiles)
    outcome.deleted.sort(sortTiles)
    outcome.skipped.sort((a, b) => sortTiles(a.tile, b.tile))
    outcome.failed.sort((a, b) => sortTiles(a.tile, b.tile))
    result.restored = outcome.restored
    result.deleted = outcome.deleted
    result.skipped = outcome.skipped
    result.failed = outcome.failed
    result.problems = outcome.failed.length > 0 || lostRace
    return result
}
