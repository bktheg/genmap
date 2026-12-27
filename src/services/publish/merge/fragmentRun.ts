import * as fs from 'fs'
import { consola } from 'consola'
import * as concurrency from '#utils/concurrency'
import * as metadataFragments from '#kataster/metadataFragments'
import * as contributionManifest from '#services/publish/contribution/contributionManifest'
import * as accessCheck from '#services/publish/store/accessCheck'
import * as metadataStore from '#services/publish/store/metadataStore'
import * as objectKeys from '#services/publish/store/objectKeys'
import * as fragmentPlan from '#services/publish/merge/fragmentPlan'
import * as fragmentSource from '#services/publish/merge/fragmentSource'
import * as legacyPlan from '#services/publish/merge/legacyPlan'
import * as legacyRun from '#services/publish/merge/legacyRun'
import * as metadataAssemble from '#services/publish/merge/metadataAssemble'
import * as metadataPlan from '#services/publish/merge/metadataPlan'
import type { Store } from '#services/publish/store/s3Client'

// Publishes the per-Kreis metadata fragments (always, under metadata/) and what is derived from them: the v2 index
// and/or the files in the old format at the bucket root, which the live website reads. Nothing is ever deleted.

const CONCURRENCY = 4
const MAX_ATTEMPTS = 3
const MANIFEST = metadataFragments.FRAGMENT_MANIFEST_FILE

export interface FragmentOptions {
    // the requested Kreise
    kreise:string[]
    // KATASTER_PATH/out_metadata_kreise
    dir:string
    // Gemeinde ids of the local tile contribution per Kreis, only for a warning
    gemeinden:{ [kreis:string]:string[] }
    // what is derived from the fragments, 'v2' if not set: the files the live website reads only on request
    format?:metadataAssemble.AssembleFormat
}

interface OwnKreis {
    kreis:string
    // upload list: name -> sha256 of the verified local bytes (the manifest itself included)
    hashes:{ [name:string]:string }
    etags:{ [name:string]:string }
    plan:fragmentPlan.KreisPlan
}

interface LegacyPrepared {
    // the per-Gemeinde files of the requested Kreise at the bucket root
    perGemeinde:metadataPlan.MetadataPlan
    files:{ [name:string]:{ kreis:string, sha256:string, etag:string|null } }
    // null if the global files cannot be computed
    globals:{ [name:string]:metadataPlan.FileState }|null
    check:legacyPlan.LiveCheck|null
}

export interface PreparedFragments {
    options:FragmentOptions
    format:metadataAssemble.AssembleFormat
    own:OwnKreis[]
    // null if not wanted or not computable
    indexState:metadataPlan.FileState|null
    // why the global files and the index cannot be computed
    problem:string|null
    // null for the format v2
    legacy:LegacyPrepared|null
}

export interface PublishOptions {
    // Receives the path of every object as soon as it was written, also if the run throws later (for the invalidation)
    writtenPaths?:string[]
    // Saves root files before they are overwritten; a new one below KATASTER_PATH if not set
    backup?:legacyRun.RootBackup
    // Global files and index the user has already agreed to
    approved?:string[]
    // Asked before a global file or the index that is not in approved is written; false leaves all of them alone.
    // Not set if the run is confirmed as a whole.
    confirmAssembled?:(keys:string[]) => Promise<boolean>
    // Asked if content would disappear from the website. Without it (or on false) the global files are not written.
    confirmLoss?:(lines:string[]) => Promise<boolean>
    // Receives the text of the root admin.json once it was written
    onAdminWritten?:(text:string) => void
    // Test hook only (never set in production): called after the other Kreise were read, before the first of the
    // global files and the index is written
    beforeIndexWrite?:(attempt:number) => Promise<void>
}

export interface PublishResult {
    written:string[]
    // the published index as compared or written, null if not wanted or not written
    indexText:string|null
    // German texts why something was not written
    problems:string[]
}

function message(e:any):string {
    return e instanceof Error ? e.message : String(e)
}

function localSourceOf(options:FragmentOptions):fragmentSource.FragmentSource {
    return fragmentSource.localSource(options.dir)
}

function sourceOf(store:Store, options:FragmentOptions):fragmentSource.FragmentSource {
    return fragmentSource.combinedSource(localSourceOf(options), fragmentSource.publicSource(store), options.kreise)
}

async function readOwnFile(local:fragmentSource.FragmentSource, kreis:string, name:string):Promise<Buffer> {
    let bytes:Buffer|null
    try {
        bytes = await local.readFile(kreis, name)
    }
    catch( e ) {
        throw new Error('Die Datei ' + name + ' konnte nicht gelesen werden (' + ((e as any).code || message(e)) + '). Ist sie in Benutzung?')
    }
    if( bytes === null ) {
        throw new Error('Die Datei ' + name + ' fehlt, obwohl die ' + MANIFEST + ' sie aufführt.')
    }
    return bytes
}

async function readManifest(local:fragmentSource.FragmentSource, kreis:string):Promise<Buffer|null> {
    try {
        return await local.readFile(kreis, MANIFEST)
    }
    catch( e ) {
        throw new Error('Die Datei ' + MANIFEST + ' konnte nicht gelesen werden (' + ((e as any).code || message(e)) + '). Ist sie in Benutzung?')
    }
}

// The own fragment for the index, from the local folder and only in the state that was verified and uploaded.
async function loadVerifiedOwn(local:fragmentSource.FragmentSource, own:OwnKreis, format:metadataAssemble.AssembleFormat):Promise<metadataAssemble.KreisFragment> {
    const changed = 'Die lokalen Metadaten-Fragmente des Kreises "' + own.kreis + '" haben sich während des Veröffentlichens geändert. Die globalen Dateien wurden nicht geschrieben, bitte den Befehl erneut ausführen.'
    const manifestBytes = await readManifest(local, own.kreis)
    if( manifestBytes === null || contributionManifest.sha256Hex(manifestBytes) !== own.hashes[MANIFEST] ) {
        throw new Error(changed)
    }
    const pinned:fragmentSource.FragmentSource = Object.assign({}, local, {
        readFile: async (kreis:string, name:string) => name === MANIFEST ? manifestBytes : local.readFile(kreis, name)
    })
    try {
        return await fragmentSource.loadKreisFragment(pinned, own.kreis, format)
    }
    catch( e ) {
        throw new Error(changed + '\n' + message(e))
    }
}

// Verifies every file of the local manifest and the consistency of the fragment. null without a local manifest.
async function verifyOwn(local:fragmentSource.FragmentSource, kreis:string):Promise<{ fragment:metadataAssemble.KreisFragment, hashes:{ [name:string]:string } }|null> {
    try {
        const manifestBytes = await readManifest(local, kreis)
        if( manifestBytes === null ) {
            return null
        }
        const manifest = fragmentSource.parseManifest(manifestBytes, kreis)
        const hashes:{ [name:string]:string } = {}
        for( const name of Object.keys(manifest.files).sort(metadataPlan.byCodeUnit) ) {
            if( name === MANIFEST || !metadataFragments.isOwnedFragmentFile(name) ) {
                throw new Error('Die ' + MANIFEST + ' führt "' + name + '" auf, das ist keine Fragment-Datei.')
            }
            const sha256 = contributionManifest.sha256Hex(await readOwnFile(local, kreis, name))
            if( sha256 !== String(manifest.files[name]).toLowerCase() ) {
                throw new Error('Die Datei ' + name + ' passt nicht zur Prüfsumme in der ' + MANIFEST + '.')
            }
            hashes[name] = sha256
        }
        hashes[MANIFEST] = contributionManifest.sha256Hex(manifestBytes)
        const fragment = await fragmentSource.loadKreisFragment(local, kreis, 'legacy')
        metadataAssemble.checkFragment(fragment)
        return { fragment, hashes }
    }
    catch( e ) {
        throw new Error('Die lokalen Metadaten-Fragmente des Kreises "' + kreis + '" sind fehlerhaft. ' + message(e)
            + '\nBitte "genmap metadata" erneut ausführen. Es wurde nichts veröffentlicht.')
    }
}

// All other published Kreise, each on its own so that a failure can be attributed to a Kreis.
async function loadOthers(source:fragmentSource.FragmentSource, ownKreise:string[], format:metadataAssemble.AssembleFormat):Promise<{ fragments:metadataAssemble.KreisFragment[], broken:string[] }> {
    const kreise = (await source.listKreise()).filter(k => ownKreise.indexOf(k) < 0)
    const slots:metadataAssemble.KreisFragment[] = new Array(kreise.length)
    const errors:string[] = new Array(kreise.length)
    await concurrency.forEachLimit(kreise, CONCURRENCY, async (kreis, index) => {
        try {
            const fragment = await fragmentSource.loadKreisFragment(source, kreis, format)
            if( fragment ) {
                metadataAssemble.checkFragment(fragment)
            }
            slots[index] = fragment
        }
        catch( e ) {
            const text = message(e)
            errors[index] = text.indexOf('"' + kreis + '"') >= 0 ? text : 'Kreis "' + kreis + '": ' + text
        }
    })
    return { fragments: slots.filter(f => !!f), broken: errors.filter(e => !!e) }
}

// The files of a fragment that have to be read for this format
function loadFormat(format:metadataAssemble.AssembleFormat):metadataAssemble.AssembleFormat {
    return metadataAssemble.usesLegacy(format) ? 'legacy' : 'v2'
}

// problem is the reason only ("veröffentlichte ..."), the caller says what it means for its run
function buildAssembled(format:metadataAssemble.AssembleFormat, own:metadataAssemble.KreisFragment[], others:{ fragments:metadataAssemble.KreisFragment[], broken:string[] }):{ files:Map<string, string>|null, problem:string|null } {
    if( others.broken.length > 0 ) {
        return { files: null, problem: 'veröffentlichte Fragmente anderer Kreise nicht geprüft werden können:\n' + others.broken.join('\n') }
    }
    const all = own.concat(others.fragments)
    const clashes = metadataAssemble.findFragmentClashes(all)
    if( clashes.length > 0 ) {
        return { files: null, problem: 'veröffentlichte Kreise gemeinsame Ids haben.\n' + metadataAssemble.clashError(clashes) }
    }
    return { files: metadataAssemble.assemble(all, format), problem: null }
}

// "Der Metadaten-Index" / "Die globalen Dateien im alten Format (und der Metadaten-Index)"
function subject(keys:string[]):{ name:string, many:boolean } {
    const index = keys.indexOf(objectKeys.METADATA_INDEX_KEY) >= 0
    const legacy = keys.some(legacyPlan.isGlobalFile)
    if( !legacy ) {
        return { name: 'Der Metadaten-Index', many: false }
    }
    return { name: 'Die globalen Dateien im alten Format' + (index ? ' und der Metadaten-Index' : ''), many: true }
}

// Global files and index, in the order in which they are written
function assembledKeys(format:metadataAssemble.AssembleFormat):string[] {
    return (metadataAssemble.usesLegacy(format) ? legacyPlan.GLOBAL_FILES : [])
        .concat(metadataAssemble.usesV2(format) ? [objectKeys.METADATA_INDEX_KEY] : [])
}

async function headIndex(store:Store):Promise<metadataStore.RemoteMetadata|null> {
    const names = await metadataStore.listNames(store, objectKeys.METADATA_INDEX_KEY)
    return names.indexOf('') < 0 ? null : metadataStore.headObject(store, objectKeys.METADATA_INDEX_KEY)
}

// Head results of the global files and the index that exist
async function assembledHeads(store:Store, format:metadataAssemble.AssembleFormat):Promise<{ [key:string]:metadataStore.RemoteMetadata }> {
    const heads = metadataAssemble.usesLegacy(format) ? await legacyRun.rootHeads(store, legacyPlan.GLOBAL_FILES) : {}
    if( metadataAssemble.usesV2(format) ) {
        const index = await headIndex(store)
        if( index !== null ) {
            heads[objectKeys.METADATA_INDEX_KEY] = index
        }
    }
    return heads
}

function sha256Of(text:string):string {
    return contributionManifest.sha256Hex(Buffer.from(text, 'utf8'))
}

async function prepareLegacy(store:Store, own:OwnKreis[], files:Map<string, string>|null, heads:{ [key:string]:metadataStore.RemoteMetadata }):Promise<LegacyPrepared> {
    const local:LegacyPrepared['files'] = {}
    own.forEach(o => Object.keys(o.hashes).filter(legacyPlan.isPerGemeindeFile).forEach(name => {
        local[name] = { kreis: o.kreis, sha256: o.hashes[name], etag: null }
    }))
    const names = Object.keys(local).sort(metadataPlan.byCodeUnit)
    const remote = await legacyRun.rootHeads(store, names)
    const perGemeinde:metadataPlan.MetadataPlan = { new: [], changed: [], unchanged: [] }
    names.forEach(name => {
        const head = Object.prototype.hasOwnProperty.call(remote, name) ? remote[name] : null
        local[name].etag = head === null ? null : head.etag
        perGemeinde[metadataPlan.classify(local[name], head)].push(name)
    })
    if( files === null ) {
        return { perGemeinde, files: local, globals: null, check: null }
    }
    const globals:{ [name:string]:metadataPlan.FileState } = {}
    legacyPlan.GLOBAL_FILES.forEach(name => {
        globals[name] = metadataPlan.classify({ sha256: sha256Of(files.get(name)) }, heads[name] || null)
    })
    const check = await legacyRun.checkLive(store, files.get(legacyPlan.ADMIN_FILE), !!heads[legacyPlan.ADMIN_FILE])
    return { perGemeinde, files: local, globals, check }
}

// Read only. Throws if the own data is damaged or clashes. null if no requested Kreis has local fragments.
export async function prepare(store:Store, options:FragmentOptions):Promise<PreparedFragments|null> {
    const local = localSourceOf(options)
    const kreise = options.kreise.filter((k, i) => options.kreise.indexOf(k) === i).sort(metadataPlan.byCodeUnit)
    const verified:{ kreis:string, fragment:metadataAssemble.KreisFragment, hashes:{ [name:string]:string } }[] = []
    for( const kreis of kreise ) {
        const result = fs.existsSync(options.dir) ? await verifyOwn(local, kreis) : null
        if( result === null ) {
            consola.warn('Für den Kreis "' + kreis + '" liegen keine Metadaten-Fragmente vor, dafür bitte "genmap metadata" ausführen. Die Kacheln sind davon nicht betroffen, veröffentlichte Metadaten dieses Kreises bleiben unverändert.')
            continue
        }
        const listedIds = result.fragment.manifest.gemeinden.map(g => g.id).sort(metadataPlan.byCodeUnit)
        const tileIds = (options.gemeinden[kreis] || []).slice().sort(metadataPlan.byCodeUnit)
        if( listedIds.join('\n') !== tileIds.join('\n') ) {
            consola.warn('Kreis "' + kreis + '": die Gemeinden der Metadaten-Fragmente (' + listedIds.join(', ') + ') unterscheiden sich von denen der Kacheln (' + tileIds.join(', ') + '). Bitte "genmap metadata" und "genmap publish-prepare ' + kreis + '" prüfen.')
        }
        verified.push({ kreis, fragment: result.fragment, hashes: result.hashes })
    }
    if( verified.length === 0 ) {
        return null
    }

    const format = options.format || 'v2'
    const ownKreise = verified.map(v => v.kreis)
    const ownFragments = verified.map(v => v.fragment)
    const others = await loadOthers(sourceOf(store, options), ownKreise, loadFormat(format))
    const clashes = metadataAssemble.findFragmentClashes(ownFragments.concat(others.fragments))
        .filter(c => c.kreise.some(k => ownKreise.indexOf(k) >= 0))
    if( clashes.length > 0 ) {
        throw new Error('Es wurde nichts veröffentlicht.\n' + metadataAssemble.clashError(clashes))
    }

    const own:OwnKreis[] = []
    for( const v of verified ) {
        const listed = await metadataStore.listNames(store, objectKeys.fragmentKey(v.kreis, ''))
        const remote:{ [name:string]:metadataStore.RemoteMetadata } = {}
        await concurrency.forEachLimit(listed.filter(name => Object.prototype.hasOwnProperty.call(v.hashes, name)), CONCURRENCY, async (name) => {
            const head = await metadataStore.headObject(store, objectKeys.fragmentKey(v.kreis, name))
            if( head !== null ) {
                remote[name] = head
            }
        })
        const etags:{ [name:string]:string } = {}
        Object.keys(remote).forEach(name => { etags[name] = remote[name].etag })
        own.push({ kreis: v.kreis, hashes: v.hashes, etags, plan: fragmentPlan.planKreis(v.kreis, v.hashes, remote, listed) })
    }

    const heads = await assembledHeads(store, format)
    const assembled = buildAssembled(format, ownFragments, others)
    let problem:string|null = null
    if( assembled.problem !== null ) {
        const what = subject(assembledKeys(format))
        problem = what.name + (what.many ? ' lassen' : ' lässt') + ' sich derzeit nicht berechnen, weil ' + assembled.problem
        if( others.broken.length > 0 ) {
            problem += '\nId-Konflikte mit diesen Kreisen wurden nicht geprüft.'
        }
    }
    const indexState = assembled.files === null || !metadataAssemble.usesV2(format) ? null
        : metadataPlan.classify({ sha256: sha256Of(assembled.files.get(objectKeys.METADATA_INDEX_KEY)) }, heads[objectKeys.METADATA_INDEX_KEY] || null)
    const legacy = metadataAssemble.usesLegacy(format) ? await prepareLegacy(store, own, assembled.files, heads) : null
    return { options, format, own, indexState, problem, legacy }
}

export function planLines(prepared:PreparedFragments, verbose:boolean):string[] {
    const lines:string[] = []
    prepared.own.forEach(o => lines.push(...fragmentPlan.formatKreisPlan(o.plan, verbose)))
    const legacy = prepared.legacy
    if( legacy ) {
        lines.push(...(legacy.globals === null ? ['Altes Format: globale Dateien nicht berechenbar, es werden keine Dateien im alten Format geschrieben'] : legacyPlan.globalStateLines(legacy.globals)))
        lines.push(...legacyPlan.perGemeindeLines(legacy.perGemeinde, verbose))
        if( legacy.check ) {
            lines.push(...legacyPlan.liveCheckLines(legacy.check))
        }
    }
    if( metadataAssemble.usesV2(prepared.format) ) {
        lines.push(fragmentPlan.formatIndexState(prepared.indexState))
    }
    return lines
}

// Global files and index that differ from the published ones
export function plannedAssembled(prepared:PreparedFragments):string[] {
    const globals = prepared.legacy && prepared.legacy.globals
    const keys = globals ? legacyPlan.GLOBAL_FILES.filter(name => globals[name] !== 'unchanged') : []
    return keys.concat(prepared.indexState !== null && prepared.indexState !== 'unchanged' ? [objectKeys.METADATA_INDEX_KEY] : [])
}

function plannedPerGemeinde(prepared:PreparedFragments):string[] {
    return prepared.legacy ? prepared.legacy.perGemeinde.new.concat(prepared.legacy.perGemeinde.changed).sort(metadataPlan.byCodeUnit) : []
}

// true if the run would write files the live website reads
export function changesLive(prepared:PreparedFragments):boolean {
    return plannedPerGemeinde(prepared).length > 0 || plannedAssembled(prepared).some(legacyPlan.isGlobalFile)
}

export function hasChanges(prepared:PreparedFragments):boolean {
    return prepared.own.some(o => fragmentPlan.filesToWrite(o.plan).length > 0)
        || plannedPerGemeinde(prepared).length > 0
        || plannedAssembled(prepared).length > 0
}

// The paths a real run would refresh
export function changedPaths(prepared:PreparedFragments):string[] {
    const paths:string[] = []
    prepared.own.forEach(o => paths.push(...fragmentPlan.changedPaths(o.plan)))
    const legacy = prepared.legacy
    // a real run writes no root file then
    const blocked = !!legacy && (legacy.globals === null || legacy.check.state === 'unreadable')
    const root = blocked ? plannedAssembled(prepared).filter(key => !legacyPlan.isGlobalFile(key))
        : plannedPerGemeinde(prepared).concat(plannedAssembled(prepared))
    root.forEach(key => paths.push('/' + key))
    return paths
}

function changedByOthers(key:string, kreis:string):Error {
    return new Error('Jemand anderes hat ' + key + ' gerade geändert. Vermutlich veröffentlicht noch jemand den Kreis "' + kreis + '". Die Datei wurde nicht überschrieben; bitte klären und den Befehl erneut ausführen.')
}

function wrongAfterWrite(key:string):Error {
    return new Error('Die Prüfung von ' + key + ' nach dem Schreiben stimmt nicht mit dem Erwarteten überein. Bitte den Befehl erneut ausführen.')
}

async function readOwnVerified(local:fragmentSource.FragmentSource, kreis:string, name:string, sha256:string):Promise<Buffer> {
    const bytes = await readOwnFile(local, kreis, name)
    if( contributionManifest.sha256Hex(bytes) !== sha256 ) {
        throw new Error('Die Datei ' + name + ' des Kreises "' + kreis + '" hat sich während des Veröffentlichens geändert. Bitte erneut ausführen.')
    }
    return bytes
}

// below this a halfway line adds nothing, the upload is over in a few seconds
const HALFWAY_FROM = 20

// One line when half of the files are written
function halfway(prefix:string, total:number):() => void {
    let done = 0
    return () => {
        done++
        if( total >= HALFWAY_FROM && done === Math.ceil(total / 2) ) {
            consola.info(prefix + done + ' von ' + total + ' Dateien geschrieben')
        }
    }
}

function fileCount(count:number):string {
    return count + (count === 1 ? ' Datei' : ' Dateien')
}

async function publishKreis(store:Store, local:fragmentSource.FragmentSource, own:OwnKreis, onWritten:(key:string) => void):Promise<void> {
    const toWrite = fragmentPlan.filesToWrite(own.plan)
    const sizes:{ [name:string]:number } = {}
    const label = 'Kreis ' + own.kreis + ': '
    const progress = halfway(label, toWrite.length)
    if( toWrite.length > 0 ) {
        consola.start(label + 'schreibe die Metadaten-Fragmente (' + fileCount(toWrite.length) + ')')
    }
    const write = async (name:string) => {
        const bytes = await readOwnVerified(local, own.kreis, name, own.hashes[name])
        const key = objectKeys.fragmentKey(own.kreis, name)
        const etag = Object.prototype.hasOwnProperty.call(own.etags, name) ? own.etags[name] : null
        if( await metadataStore.writeObject(store, key, bytes, own.hashes[name], etag) === 'conflict' ) {
            throw changedByOthers(key, own.kreis)
        }
        sizes[name] = bytes.length
        onWritten(key)
        progress()
    }
    const verify = async (names:string[]) => {
        await concurrency.forEachLimit(names, CONCURRENCY, async (name) => {
            const key = objectKeys.fragmentKey(own.kreis, name)
            const check = await metadataStore.headObject(store, key)
            if( check === null || check.sha256 !== own.hashes[name] || check.contentLength !== sizes[name] ) {
                throw wrongAfterWrite(key)
            }
        })
    }
    const data = toWrite.filter(name => name !== 'admin.json' && name !== MANIFEST)
    await concurrency.forEachLimit(data, CONCURRENCY, write)
    if( toWrite.indexOf('admin.json') >= 0 ) {
        await write('admin.json')
    }
    if( toWrite.length > 0 ) {
        consola.start(label + 'prüfe die geschriebenen Dateien')
    }
    // the manifest is only written after everything it names was found to be there
    await verify(toWrite.filter(name => name !== MANIFEST))
    if( toWrite.indexOf(MANIFEST) >= 0 ) {
        await write(MANIFEST)
        await verify([MANIFEST])
    }
}

// The per-Gemeinde files at the bucket root: the fragment bytes. Only one writer each, so a conflict aborts.
async function publishPerGemeinde(store:Store, local:fragmentSource.FragmentSource, legacy:LegacyPrepared, backup:() => legacyRun.RootBackup, onWritten:(key:string) => void):Promise<void> {
    const toWrite = legacy.perGemeinde.new.concat(legacy.perGemeinde.changed).sort(metadataPlan.byCodeUnit)
    const progress = halfway('Altes Format: ', toWrite.length)
    if( toWrite.length > 0 ) {
        consola.start('Altes Format: schreibe die Dateien je Gemeinde (' + fileCount(toWrite.length) + ')')
    }
    await concurrency.forEachLimit(toWrite, CONCURRENCY, async (name) => {
        const file = legacy.files[name]
        const bytes = await readOwnVerified(local, file.kreis, name, file.sha256)
        if( file.etag !== null ) {
            await backup().save(store, name)
        }
        if( await metadataStore.writeObject(store, name, bytes, file.sha256, file.etag) === 'conflict' ) {
            throw changedByOthers(name, file.kreis)
        }
        if( file.etag !== null ) {
            backup().written(name, file.sha256)
        }
        onWritten(name)
        progress()
        const check = await metadataStore.headObject(store, name)
        if( check === null || check.sha256 !== file.sha256 || check.contentLength !== bytes.length ) {
            throw wrongAfterWrite(name)
        }
    })
}

const UNAFFECTED = 'Die Kacheln und die eigenen Fragmente sind davon nicht betroffen.'

interface RootBlock {
    text:string
    // true if nothing that is derived from the fragments can be written, the index included
    final:boolean
}

// Asked before the first root file is written: if the global files are blocked, the per-Gemeinde files are not written
// either, so that the live website keeps one consistent state. null if nothing speaks against writing.
async function checkRoot(store:Store, prepared:PreparedFragments, options:PublishOptions, acceptedLoss:Set<string>):Promise<RootBlock|null> {
    const format = prepared.format
    const local = localSourceOf(prepared.options)
    const heads = await assembledHeads(store, format)
    const own:metadataAssemble.KreisFragment[] = []
    for( const prep of prepared.own ) {
        own.push(await loadVerifiedOwn(local, prep, loadFormat(format)))
    }
    const others = await loadOthers(sourceOf(store, prepared.options), prepared.own.map(o => o.kreis), loadFormat(format))
    const assembled = buildAssembled(format, own, others)
    const perGemeinde = '\nDie Dateien je Gemeinde (parzellen_*, mutterrollen_*, haeuserbuch_*) wurden deshalb auch nicht geschrieben.'
    if( assembled.files === null ) {
        const what = subject(assembledKeys(format))
        return { final: true, text: what.name + ' wurden nicht geschrieben, weil ' + assembled.problem + perGemeinde + '\n' + UNAFFECTED + ' Bitte den Befehl später wiederholen.' }
    }
    const check = await legacyRun.checkLive(store, assembled.files.get(legacyPlan.ADMIN_FILE), !!heads[legacyPlan.ADMIN_FILE])
    if( check.state === 'unreadable' ) {
        return { final: false, text: legacyPlan.liveCheckLines(check).join('\n') }
    }
    if( check.state === 'lost' ) {
        const lines = legacyPlan.lostLines(check.lost)
        if( !(options.confirmLoss && await options.confirmLoss(lines)) ) {
            return { final: false, text: lines.join('\n') + '\nDie Dateien im alten Format (global und je Gemeinde) wurden nicht geschrieben.' }
        }
        legacyPlan.lostItems(check.lost).forEach(item => acceptedLoss.add(item))
    }
    return null
}

// What a run that stops now has already changed on the website, '' if nothing
function alreadyWritten(written:string[]):string {
    const globals = written.filter(legacyPlan.isGlobalFile).filter((key, i, all) => all.indexOf(key) === i)
    const perGemeinde = written.filter(legacyPlan.isPerGemeindeFile).length
    const items = globals.concat(perGemeinde > 0 ? [perGemeinde + ' Dateien je Gemeinde'] : [])
    return items.length === 0 ? '' : 'Achtung: bereits geschrieben wurden ' + items.join(', ') + '. Die Webseite hat damit einen gemischten Stand; bitte den Befehl erneut ausführen oder die Sicherung zurückspielen.'
}

// The global files and the index, both assembled from the fragments of all Kreise. Shared by all contributors:
// after a conflict everything is read and computed again.
async function publishAssembled(store:Store, prepared:PreparedFragments, options:PublishOptions, backup:() => legacyRun.RootBackup, onWritten:(key:string) => void, written:string[], rootBlock:string|null, acceptedLoss:Set<string>):Promise<{ indexText:string|null, problems:string[] }> {
    const format = prepared.format
    const source = sourceOf(store, prepared.options)
    const local = localSourceOf(prepared.options)
    const ownKreise = prepared.own.map(o => o.kreis)
    const approved = new Set<string>(options.approved || [])
    // why the global files of the old format are left alone; once set it stays
    let blocked:string|null = rootBlock
    let indexText:string|null = null
    const done = (problem?:string) => {
        const problems = [blocked, problem].filter(p => !!p)
        const partly = alreadyWritten(written)
        return { indexText, problems: problems.length > 0 && partly !== '' ? problems.concat(partly) : problems }
    }
    const globalsWritten = () => written.some(legacyPlan.isGlobalFile)
    const notWritten = (keys:string[]) => {
        const what = subject(keys)
        return what.name + (what.many ? ' wurden' : ' wurde') + (globalsWritten() ? ' nur teilweise' : ' nicht') + ' geschrieben'
    }

    // reads the fragments of all other Kreise, which takes a moment
    if( written.length > 0 ) {
        const keys = assembledKeys(format)
        const globals = keys.some(legacyPlan.isGlobalFile)
        const index = keys.indexOf(objectKeys.METADATA_INDEX_KEY) >= 0
        consola.start('Berechne ' + (!globals ? 'den Metadaten-Index' : 'die globalen Dateien' + (index ? ' und den Metadaten-Index' : '')))
    }

    try {
    for( let attempt = 1; ; attempt++ ) {
        // The ETags must be read BEFORE the fragments of the others: a file written by someone else after our
        // reading then changes the ETag and our write fails instead of dropping their Kreis.
        const heads = await assembledHeads(store, format)
        const own:metadataAssemble.KreisFragment[] = []
        for( const prep of prepared.own ) {
            own.push(await loadVerifiedOwn(local, prep, loadFormat(format)))
        }
        const assembled = buildAssembled(format, own, await loadOthers(source, ownKreise, loadFormat(format)))
        if( assembled.files === null ) {
            const keys = assembledKeys(format).filter(key => blocked === null || !legacyPlan.isGlobalFile(key))
            return done(keys.length === 0 ? undefined : notWritten(keys) + ', weil ' + assembled.problem
                + '\n' + UNAFFECTED + ' Bitte den Befehl später wiederholen.')
        }
        let pending = assembledKeys(format).filter(key => metadataPlan.classify({ sha256: sha256Of(assembled.files.get(key)) }, heads[key] || null) !== 'unchanged')
        if( blocked === null && pending.some(legacyPlan.isGlobalFile) ) {
            const check = await legacyRun.checkLive(store, assembled.files.get(legacyPlan.ADMIN_FILE), !!heads[legacyPlan.ADMIN_FILE])
            if( check.state === 'unreadable' ) {
                blocked = legacyPlan.liveCheckLines(check).join('\n')
            }
            else if( check.state === 'lost' && !legacyPlan.lostItems(check.lost).every(item => acceptedLoss.has(item)) ) {
                const lines = legacyPlan.lostLines(check.lost)
                if( options.confirmLoss && await options.confirmLoss(lines) ) {
                    legacyPlan.lostItems(check.lost).forEach(item => acceptedLoss.add(item))
                }
                else {
                    blocked = lines.join('\n') + '\n' + notWritten(legacyPlan.GLOBAL_FILES) + '.'
                }
            }
        }
        if( blocked !== null ) {
            pending = pending.filter(key => !legacyPlan.isGlobalFile(key))
        }
        if( metadataAssemble.usesV2(format) && pending.indexOf(objectKeys.METADATA_INDEX_KEY) < 0 ) {
            indexText = assembled.files.get(objectKeys.METADATA_INDEX_KEY)
        }
        if( pending.length === 0 ) {
            return done()
        }
        if( options.confirmAssembled && pending.some(key => !approved.has(key)) ) {
            if( !await options.confirmAssembled(pending) ) {
                return done(notWritten(pending) + ' (abgebrochen). ' + UNAFFECTED)
            }
            pending.forEach(key => approved.add(key))
        }
        if( options.beforeIndexWrite ) {
            await options.beforeIndexWrite(attempt)
        }

        let changed:string|null = null
        for( const key of pending ) {
            const text = assembled.files.get(key)
            const bytes = Buffer.from(text, 'utf8')
            const sha256 = contributionManifest.sha256Hex(bytes)
            const etag = heads[key] ? heads[key].etag : null
            const save = legacyPlan.isGlobalFile(key) && etag !== null
            if( save ) {
                await backup().save(store, key)
            }
            if( await metadataStore.writeObject(store, key, bytes, sha256, etag) === 'conflict' ) {
                changed = key
                break
            }
            if( save ) {
                backup().written(key, sha256)
            }
            onWritten(key)
            if( key === legacyPlan.ADMIN_FILE && options.onAdminWritten ) {
                options.onAdminWritten(text)
            }
            const check = await metadataStore.headObject(store, key)
            if( check === null || check.sha256 !== sha256 || check.contentLength !== bytes.length ) {
                changed = key
                break
            }
            if( key === objectKeys.METADATA_INDEX_KEY ) {
                indexText = text
            }
        }
        if( changed === null ) {
            return done()
        }
        if( attempt >= MAX_ATTEMPTS ) {
            throw new Error('Die Datei ' + changed + ' wurde während des Schreibens ' + MAX_ATTEMPTS + ' Mal von jemand anderem verändert. Vermutlich veröffentlicht gerade noch jemand; bitte kurz warten und den Befehl wiederholen.')
        }
        consola.warn('Die Datei ' + changed + ' wurde zwischenzeitlich verändert, berechne sie neu (Versuch ' + attempt + ' von ' + MAX_ATTEMPTS + ')')
    }
    }
    catch( e ) {
        const context = [blocked, alreadyWritten(written)].filter(p => !!p)
        throw context.length === 0 ? e : new Error([message(e)].concat(context).join('\n'))
    }
}

export async function publish(store:Store, prepared:PreparedFragments, options:PublishOptions = {}):Promise<PublishResult> {
    const written:string[] = []
    const onWritten = (key:string) => {
        written.push(key)
        if( options.writtenPaths ) {
            options.writtenPaths.push('/' + key)
        }
    }
    let rootBackup = options.backup
    const backup = () => rootBackup || (rootBackup = legacyRun.createBackup(legacyRun.defaultBackupRoot()))
    const local = localSourceOf(prepared.options)
    for( const own of prepared.own ) {
        await publishKreis(store, local, own, onWritten)
    }
    const acceptedLoss = new Set<string>()
    let block:RootBlock|null = null
    if( prepared.legacy && prepared.legacy.perGemeinde.new.length + prepared.legacy.perGemeinde.changed.length > 0 ) {
        block = await checkRoot(store, prepared, options, acceptedLoss)
        if( block === null ) {
            await publishPerGemeinde(store, local, prepared.legacy, backup, onWritten)
        }
    }
    if( block !== null && block.final ) {
        return { written, indexText: null, problems: [block.text] }
    }
    const assembled = await publishAssembled(store, prepared, options, backup, onWritten, written, block && block.text, acceptedLoss)
    return { written, ...assembled }
}
