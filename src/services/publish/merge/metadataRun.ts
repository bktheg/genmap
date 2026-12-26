import * as fs from 'fs'
import * as path from 'path'
import { consola } from 'consola'
import * as metadataPlan from '#services/publish/merge/metadataPlan'
import * as legacyPlan from '#services/publish/merge/legacyPlan'
import * as legacyRun from '#services/publish/merge/legacyRun'
import * as metadataStore from '#services/publish/store/metadataStore'
import * as tileStore from '#services/publish/store/tileStore'
import * as concurrency from '#utils/concurrency'
import type { Store } from '#services/publish/store/s3Client'

const CONCURRENCY = 4

export interface MetadataOptions {
    dir:string
    dryRun:boolean
    verbose?:boolean
    // Receives '/<name>' of every file as soon as it was written, also if the run throws later (for the invalidation)
    writtenPaths?:string[]
    // Saves files before they are overwritten; a new one below KATASTER_PATH if not set
    backup?:legacyRun.RootBackup
    // Called after the plan was shown (nothing written yet). Returning false aborts the run.
    confirm:() => Promise<boolean>
    // Asked if content would disappear from the website. Without it (or on false) the global files are not written.
    confirmLoss?:(lines:string[]) => Promise<boolean>
    // Receives the text of admin.json once it was written
    onAdminWritten?:(text:string) => void
}

export interface MetadataResult {
    new:string[]
    changed:string[]
    unchanged:string[]
    written:string[]
    // CloudFront paths of new and changed files, for the invalidation (Story 2.6)
    changedPaths:string[]
    // why nothing was written, null if nothing is wrong
    problem:string|null
}

function readFile(dir:string, name:string):Buffer {
    try {
        return fs.readFileSync(path.join(dir, name))
    }
    catch( e ) {
        throw new Error('Die Datei ' + name + ' konnte nicht gelesen werden (' + (e.code || e.message) + '). Ist sie in Benutzung?')
    }
}

export async function publishMetadata(store:Store, options:MetadataOptions):Promise<MetadataResult> {
    let entries:fs.Dirent[]
    try {
        entries = fs.readdirSync(options.dir, { withFileTypes: true })
    }
    catch( e ) {
        if( e.code === 'ENOENT' ) {
            throw new Error('Der Ordner ' + options.dir + ' existiert nicht. Bitte zuerst "genmap metadata" ausführen.')
        }
        throw new Error('Der Ordner ' + options.dir + ' konnte nicht gelesen werden (' + (e.code || e.message) + ').')
    }
    const selection = metadataPlan.selectFiles(entries.map(e => ({ name: e.name, isFile: e.isFile() })))
    selection.skipped.forEach(name => consola.warn('Die Datei ' + name + ' hat einen ungültigen oder unbekannten Namen und wird nicht veröffentlicht.'))
    if( selection.files.length === 0 ) {
        throw new Error('Im Ordner ' + options.dir + ' liegen keine Metadaten-Dateien (*.json). Bitte zuerst "genmap metadata" ausführen.')
    }

    const hashes:{ [name:string]:string } = {}
    const etags:{ [name:string]:string|null } = {}
    const plan:metadataPlan.MetadataPlan = { new: [], changed: [], unchanged: [] }
    const heads = await legacyRun.rootHeads(store, selection.files)
    for( const name of selection.files ) {
        const sha256 = tileStore.sha256Of(readFile(options.dir, name))
        hashes[name] = sha256
        const remote = Object.prototype.hasOwnProperty.call(heads, name) ? heads[name] : null
        etags[name] = remote === null ? null : remote.etag
        plan[metadataPlan.classify({ sha256 }, remote)].push(name)
    }
    const byCodeUnit = metadataPlan.byCodeUnit
    plan.new.sort(byCodeUnit)
    plan.changed.sort(byCodeUnit)
    plan.unchanged.sort(byCodeUnit)
    metadataPlan.formatPlan(plan, !!options.verbose).forEach(line => consola.log(line))

    const result:MetadataResult = { new: plan.new, changed: plan.changed, unchanged: plan.unchanged, written: [], changedPaths: metadataPlan.changedPaths(plan), problem: null }
    let toWrite = plan.new.concat(plan.changed).sort(byCodeUnit)
    let check:legacyPlan.LiveCheck|null = null
    if( toWrite.some(legacyPlan.isGlobalFile) ) {
        if( selection.files.indexOf(legacyPlan.ADMIN_FILE) < 0 ) {
            // e.g. a restore from a backup without it: what the website lists does not change
            consola.log('admin.json ist nicht dabei, die veröffentlichte bleibt unverändert.')
        }
        else {
            check = await legacyRun.checkLive(store, readFile(options.dir, legacyPlan.ADMIN_FILE).toString('utf8'), !!heads[legacyPlan.ADMIN_FILE])
            legacyPlan.liveCheckLines(check).forEach(line => consola.log(line))
        }
    }
    if( check && check.state === 'unreadable' ) {
        result.changedPaths = []
    }
    if( options.dryRun ) {
        consola.success('Trockenlauf beendet, es wurde nichts geschrieben.')
        return result
    }
    if( toWrite.length === 0 ) {
        consola.success('Alle Metadaten-Dateien sind unverändert, es wurde nichts geschrieben.')
        return result
    }
    if( !(await options.confirm()) ) {
        throw new Error('Abgebrochen. Es wurden keine Metadaten veröffentlicht.')
    }
    if( check && check.state === 'unreadable' ) {
        result.problem = legacyPlan.liveCheckLines(check).join('\n')
    }
    else if( check && check.state === 'lost' && !(options.confirmLoss && await options.confirmLoss(legacyPlan.lostLines(check.lost))) ) {
        result.problem = legacyPlan.lostLines(check.lost).join('\n') + '\nEs wurde keine Datei geschrieben.'
    }
    if( result.problem !== null ) {
        toWrite = []
    }
    let rootBackup = options.backup
    const backup = () => rootBackup || (rootBackup = legacyRun.createBackup(legacyRun.defaultBackupRoot()))

    const sizes:{ [name:string]:number } = {}
    let writeError:Error|null = null
    const write = async (name:string) => {
        const bytes = readFile(options.dir, name)
        if( tileStore.sha256Of(bytes) !== hashes[name] ) {
            throw new Error('Die Datei ' + name + ' hat sich während des Veröffentlichens geändert. Bitte erneut ausführen.')
        }
        if( etags[name] !== null ) {
            await backup().save(store, name)
        }
        const outcome = await metadataStore.writeMetadata(store, name, bytes, hashes[name], etags[name])
        if( outcome === 'conflict' ) {
            throw new Error('Jemand anderes hat ' + name + ' gerade geändert. Die Datei wurde nicht überschrieben. Bitte später "genmap metadata" und den Befehl erneut ausführen oder klären, wer die Datei veröffentlicht hat.')
        }
        if( etags[name] !== null ) {
            backup().written(name, hashes[name])
        }
        sizes[name] = bytes.length
        result.written.push(name)
        if( options.writtenPaths ) {
            options.writtenPaths.push('/' + name)
        }
        if( name === legacyPlan.ADMIN_FILE && options.onAdminWritten ) {
            options.onAdminWritten(bytes.toString('utf8'))
        }
    }
    // the global files one after the other and last, admin.json at the very end
    try {
        await concurrency.forEachLimit(toWrite.filter(name => !legacyPlan.isGlobalFile(name)), CONCURRENCY, write)
        for( const name of legacyPlan.GLOBAL_FILES.filter(name => toWrite.indexOf(name) >= 0) ) {
            await write(name)
        }
    }
    catch( e ) {
        writeError = e
    }

    const problems:string[] = []
    await concurrency.forEachLimit(result.written.slice().sort(byCodeUnit), CONCURRENCY, async (name) => {
        const remote = await metadataStore.headMetadata(store, name)
        if( remote === null ) {
            problems.push(name + ' fehlt nach dem Schreiben')
        }
        else if( remote.sha256 !== hashes[name] ) {
            problems.push(name + ' hat nach dem Schreiben eine andere Prüfsumme als erwartet')
        }
        else if( remote.contentLength !== sizes[name] ) {
            problems.push(name + ' hat nach dem Schreiben eine andere Größe als erwartet')
        }
    })
    if( writeError ) {
        const remaining = toWrite.filter(name => result.written.indexOf(name) < 0)
        throw new Error(writeError.message +
            '\nBereits geschrieben (' + result.written.length + '): ' + (result.written.length > 0 ? result.written.slice().sort(byCodeUnit).join(', ') : 'keine') +
            '\nNicht geschrieben (' + remaining.length + '): ' + remaining.join(', ') +
            (problems.length > 0 ? '\nAbweichungen bei den geschriebenen Dateien:\n' + problems.sort(byCodeUnit).join('\n') : '') +
            '\nBitte den Befehl erneut ausführen, bereits geschriebene Dateien werden dann übersprungen.')
    }
    if( problems.length > 0 ) {
        problems.sort(byCodeUnit)
        throw new Error('Die Prüfung nach dem Schreiben hat Abweichungen gefunden:\n' + problems.join('\n'))
    }
    const count = (names:string[]) => names.filter(name => result.written.indexOf(name) >= 0).length
    if( result.written.length > 0 ) {
        consola.success('Metadaten veröffentlicht: ' + count(plan.new) + ' neu, ' + count(plan.changed) + ' geändert, ' + plan.unchanged.length + ' unverändert')
    }
    return result
}
