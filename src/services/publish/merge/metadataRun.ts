import * as fs from 'fs'
import * as path from 'path'
import { consola } from 'consola'
import * as metadataPlan from '#services/publish/merge/metadataPlan'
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
    // Called after the plan was shown (nothing written yet). Returning false aborts the run.
    confirm:() => Promise<boolean>
}

export interface MetadataResult {
    new:string[]
    changed:string[]
    unchanged:string[]
    written:string[]
    // CloudFront paths of new and changed files, for the invalidation (Story 2.6)
    changedPaths:string[]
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
    await concurrency.forEachLimit(selection.files, CONCURRENCY, async (name) => {
        const sha256 = tileStore.sha256Of(readFile(options.dir, name))
        hashes[name] = sha256
        const remote = await metadataStore.headMetadata(store, name)
        etags[name] = remote === null ? null : remote.etag
        plan[metadataPlan.classify({ sha256 }, remote)].push(name)
    })
    const byCodeUnit = metadataPlan.byCodeUnit
    plan.new.sort(byCodeUnit)
    plan.changed.sort(byCodeUnit)
    plan.unchanged.sort(byCodeUnit)
    metadataPlan.formatPlan(plan, !!options.verbose).forEach(line => consola.log(line))

    const result:MetadataResult = { new: plan.new, changed: plan.changed, unchanged: plan.unchanged, written: [], changedPaths: metadataPlan.changedPaths(plan) }
    if( options.dryRun ) {
        consola.success('Trockenlauf beendet, es wurde nichts geschrieben.')
        consola.info(metadataPlan.REMINDER)
        return result
    }
    const toWrite = plan.new.concat(plan.changed).sort(byCodeUnit)
    if( toWrite.length === 0 ) {
        consola.success('Alle Metadaten-Dateien sind unverändert, es wurde nichts geschrieben.')
        consola.info(metadataPlan.REMINDER)
        return result
    }
    if( !(await options.confirm()) ) {
        throw new Error('Abgebrochen. Es wurden keine Metadaten veröffentlicht.')
    }

    const sizes:{ [name:string]:number } = {}
    let writeError:Error|null = null
    try {
        await concurrency.forEachLimit(toWrite, CONCURRENCY, async (name) => {
            const bytes = readFile(options.dir, name)
            if( tileStore.sha256Of(bytes) !== hashes[name] ) {
                throw new Error('Die Datei ' + name + ' hat sich während des Veröffentlichens geändert. Bitte erneut ausführen.')
            }
            const outcome = await metadataStore.writeMetadata(store, name, bytes, hashes[name], etags[name])
            if( outcome === 'conflict' ) {
                throw new Error('Jemand anderes hat ' + name + ' gerade geändert. Die Datei wurde nicht überschrieben. Bitte später "genmap metadata" und den Befehl erneut ausführen oder klären, wer die Datei veröffentlicht hat.')
            }
            sizes[name] = bytes.length
            result.written.push(name)
            if( options.writtenPaths ) {
                options.writtenPaths.push('/' + name)
            }
        })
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
    consola.success('Metadaten veröffentlicht: ' + plan.new.length + ' neu, ' + plan.changed.length + ' geändert, ' + plan.unchanged.length + ' unverändert')
    consola.info(metadataPlan.REMINDER)
    return result
}
