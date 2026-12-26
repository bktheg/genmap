import * as fs from 'fs'
import { consola } from 'consola'
import { ListObjectsV2Command } from '@aws-sdk/client-s3'
import * as concurrency from '#utils/concurrency'
import * as metadataFragments from '#kataster/metadataFragments'
import * as contributionManifest from '#services/publish/contribution/contributionManifest'
import * as accessCheck from '#services/publish/store/accessCheck'
import * as metadataStore from '#services/publish/store/metadataStore'
import * as objectKeys from '#services/publish/store/objectKeys'
import * as fragmentPlan from '#services/publish/merge/fragmentPlan'
import * as fragmentSource from '#services/publish/merge/fragmentSource'
import * as metadataAssemble from '#services/publish/merge/metadataAssemble'
import * as metadataPlan from '#services/publish/merge/metadataPlan'
import type { Store } from '#services/publish/store/s3Client'

// Publishes the per-Kreis metadata fragments and the v2 index (Story 4.4). Every key written here lies under
// metadata/; nothing is ever deleted.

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
}

interface OwnKreis {
    kreis:string
    // upload list: name -> sha256 of the verified local bytes (the manifest itself included)
    hashes:{ [name:string]:string }
    etags:{ [name:string]:string }
    plan:fragmentPlan.KreisPlan
}

export interface PreparedFragments {
    options:FragmentOptions
    own:OwnKreis[]
    // null if the index cannot be computed, then indexProblem says why
    indexState:metadataPlan.FileState|null
    indexProblem:string|null
}

export interface PublishOptions {
    // Receives the path of every object as soon as it was written, also if the run throws later (for the invalidation)
    writtenPaths?:string[]
    // Asked once before the index is written; false leaves the index alone. Not set if the run was already confirmed.
    confirmIndex?:() => Promise<boolean>
    // Test hook only (never set in production): called after the other Kreise were read, before the index is written
    beforeIndexWrite?:(attempt:number) => Promise<void>
}

export interface PublishResult {
    written:string[]
    // the published index as compared or written, null if it was not written because of indexProblem
    indexText:string|null
    indexProblem:string|null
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
async function loadVerifiedOwn(local:fragmentSource.FragmentSource, own:OwnKreis):Promise<metadataAssemble.KreisFragment> {
    const changed = 'Die lokalen Metadaten-Fragmente des Kreises "' + own.kreis + '" haben sich während des Veröffentlichens geändert. Der Metadaten-Index wurde nicht geschrieben, bitte den Befehl erneut ausführen.'
    const manifestBytes = await readManifest(local, own.kreis)
    if( manifestBytes === null || contributionManifest.sha256Hex(manifestBytes) !== own.hashes[MANIFEST] ) {
        throw new Error(changed)
    }
    const pinned:fragmentSource.FragmentSource = Object.assign({}, local, {
        readFile: async (kreis:string, name:string) => name === MANIFEST ? manifestBytes : local.readFile(kreis, name)
    })
    try {
        return await fragmentSource.loadKreisFragment(pinned, own.kreis, 'v2')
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
async function loadOthers(source:fragmentSource.FragmentSource, ownKreise:string[]):Promise<{ fragments:metadataAssemble.KreisFragment[], broken:string[] }> {
    const kreise = (await source.listKreise()).filter(k => ownKreise.indexOf(k) < 0)
    const slots:metadataAssemble.KreisFragment[] = new Array(kreise.length)
    const errors:string[] = new Array(kreise.length)
    await concurrency.forEachLimit(kreise, CONCURRENCY, async (kreis, index) => {
        try {
            const fragment = await fragmentSource.loadKreisFragment(source, kreis, 'v2')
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

// problem is the reason only ("veröffentlichte ..."), the caller says what it means for its run
function buildIndexText(own:metadataAssemble.KreisFragment[], others:{ fragments:metadataAssemble.KreisFragment[], broken:string[] }):{ text:string|null, problem:string|null } {
    if( others.broken.length > 0 ) {
        return { text: null, problem: 'veröffentlichte Fragmente anderer Kreise nicht geprüft werden können:\n' + others.broken.join('\n') }
    }
    const all = own.concat(others.fragments)
    const clashes = metadataAssemble.findFragmentClashes(all)
    if( clashes.length > 0 ) {
        return { text: null, problem: 'veröffentlichte Kreise gemeinsame Ids haben.\n' + metadataAssemble.clashError(clashes) }
    }
    return { text: metadataAssemble.assemble(all, 'v2').get(objectKeys.METADATA_INDEX_KEY), problem: null }
}

// Keys under the prefix, relative to it. Listing instead of HEAD: a missing key can answer 403 (publishing-access.md).
async function listNames(store:Store, prefix:string):Promise<string[]> {
    const names:string[] = []
    let token:string|undefined
    try {
        do {
            const response = await store.s3.send(new ListObjectsV2Command({ Bucket: store.config.publicBucket, Prefix: prefix, ContinuationToken: token }))
            for( const entry of response.Contents || [] ) {
                names.push(entry.Key.substring(prefix.length))
            }
            token = response.IsTruncated ? response.NextContinuationToken : undefined
        } while( token )
    }
    catch( e ) {
        throw new Error(accessCheck.describeReadFailure(prefix, e))
    }
    return names
}

async function headIndex(store:Store):Promise<metadataStore.RemoteMetadata|null> {
    const names = await listNames(store, objectKeys.METADATA_INDEX_KEY)
    return names.indexOf('') < 0 ? null : metadataStore.headObject(store, objectKeys.METADATA_INDEX_KEY)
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

    const ownKreise = verified.map(v => v.kreis)
    const ownFragments = verified.map(v => v.fragment)
    const others = await loadOthers(sourceOf(store, options), ownKreise)
    const clashes = metadataAssemble.findFragmentClashes(ownFragments.concat(others.fragments))
        .filter(c => c.kreise.some(k => ownKreise.indexOf(k) >= 0))
    if( clashes.length > 0 ) {
        throw new Error('Es wurde nichts veröffentlicht.\n' + metadataAssemble.clashError(clashes))
    }

    const own:OwnKreis[] = []
    for( const v of verified ) {
        const listed = await listNames(store, objectKeys.fragmentKey(v.kreis, ''))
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

    const remoteIndex = await headIndex(store)
    const index = buildIndexText(ownFragments, others)
    let indexProblem:string|null = null
    if( index.problem !== null ) {
        indexProblem = 'Der Metadaten-Index lässt sich derzeit nicht berechnen, weil ' + index.problem
        if( others.broken.length > 0 ) {
            indexProblem += '\nId-Konflikte mit diesen Kreisen wurden nicht geprüft.'
        }
    }
    const indexState = index.text === null ? null : metadataPlan.classify({ sha256: contributionManifest.sha256Hex(Buffer.from(index.text, 'utf8')) }, remoteIndex)
    return { options, own, indexState, indexProblem }
}

export function planLines(prepared:PreparedFragments, verbose:boolean):string[] {
    const lines:string[] = []
    prepared.own.forEach(o => lines.push(...fragmentPlan.formatKreisPlan(o.plan, verbose)))
    lines.push(fragmentPlan.formatIndexState(prepared.indexState))
    return lines
}

export function hasChanges(prepared:PreparedFragments):boolean {
    return prepared.own.some(o => fragmentPlan.filesToWrite(o.plan).length > 0)
        || (prepared.indexState !== null && prepared.indexState !== 'unchanged')
}

// The paths a real run would refresh
export function changedPaths(prepared:PreparedFragments):string[] {
    const paths:string[] = []
    prepared.own.forEach(o => paths.push(...fragmentPlan.changedPaths(o.plan)))
    if( prepared.indexState !== null && prepared.indexState !== 'unchanged' ) {
        paths.push('/' + objectKeys.METADATA_INDEX_KEY)
    }
    return paths
}

async function publishKreis(store:Store, local:fragmentSource.FragmentSource, own:OwnKreis, onWritten:(key:string) => void):Promise<void> {
    const toWrite = fragmentPlan.filesToWrite(own.plan)
    const sizes:{ [name:string]:number } = {}
    const write = async (name:string) => {
        const bytes = await readOwnFile(local, own.kreis, name)
        if( contributionManifest.sha256Hex(bytes) !== own.hashes[name] ) {
            throw new Error('Die Datei ' + name + ' des Kreises "' + own.kreis + '" hat sich während des Veröffentlichens geändert. Bitte erneut ausführen.')
        }
        const key = objectKeys.fragmentKey(own.kreis, name)
        const etag = Object.prototype.hasOwnProperty.call(own.etags, name) ? own.etags[name] : null
        if( await metadataStore.writeObject(store, key, bytes, own.hashes[name], etag) === 'conflict' ) {
            throw new Error('Jemand anderes hat ' + key + ' gerade geändert. Vermutlich veröffentlicht noch jemand den Kreis "' + own.kreis + '". Die Datei wurde nicht überschrieben; bitte klären und den Befehl erneut ausführen.')
        }
        sizes[name] = bytes.length
        onWritten(key)
    }
    const verify = async (names:string[]) => {
        await concurrency.forEachLimit(names, CONCURRENCY, async (name) => {
            const key = objectKeys.fragmentKey(own.kreis, name)
            const check = await metadataStore.headObject(store, key)
            if( check === null || check.sha256 !== own.hashes[name] || check.contentLength !== sizes[name] ) {
                throw new Error('Die Prüfung von ' + key + ' nach dem Schreiben stimmt nicht mit dem Erwarteten überein. Bitte den Befehl erneut ausführen.')
            }
        })
    }
    const data = toWrite.filter(name => name !== 'admin.json' && name !== MANIFEST)
    await concurrency.forEachLimit(data, CONCURRENCY, write)
    if( toWrite.indexOf('admin.json') >= 0 ) {
        await write('admin.json')
    }
    // the manifest is only written after everything it names was found to be there
    await verify(toWrite.filter(name => name !== MANIFEST))
    if( toWrite.indexOf(MANIFEST) >= 0 ) {
        await write(MANIFEST)
        await verify([MANIFEST])
    }
}

async function publishIndex(store:Store, prepared:PreparedFragments, options:PublishOptions, onWritten:(key:string) => void):Promise<{ indexText:string|null, indexProblem:string|null }> {
    const key = objectKeys.METADATA_INDEX_KEY
    const source = sourceOf(store, prepared.options)
    const ownKreise = prepared.own.map(o => o.kreis)
    const local = localSourceOf(prepared.options)
    let confirmed = !options.confirmIndex
    for( let attempt = 1; ; attempt++ ) {
        // The ETag must be read BEFORE the fragments of the others: an index written by someone else after our
        // reading then changes the ETag and our write fails instead of dropping their Kreis.
        const remote = await headIndex(store)
        const own:metadataAssemble.KreisFragment[] = []
        for( const prep of prepared.own ) {
            own.push(await loadVerifiedOwn(local, prep))
        }
        const index = buildIndexText(own, await loadOthers(source, ownKreise))
        if( index.text === null ) {
            return { indexText: null, indexProblem: 'Der Metadaten-Index wurde nicht geschrieben, weil ' + index.problem
                + '\nDie Kacheln und die eigenen Fragmente sind davon nicht betroffen. Bitte den Befehl später wiederholen.' }
        }
        const bytes = Buffer.from(index.text, 'utf8')
        const sha256 = contributionManifest.sha256Hex(bytes)
        if( metadataPlan.classify({ sha256 }, remote) === 'unchanged' ) {
            return { indexText: index.text, indexProblem: null }
        }
        if( !confirmed ) {
            if( !await options.confirmIndex() ) {
                return { indexText: null, indexProblem: 'Der Metadaten-Index wurde nicht geschrieben (abgebrochen). Die Kacheln und die eigenen Fragmente sind davon nicht betroffen.' }
            }
            confirmed = true
        }
        if( options.beforeIndexWrite ) {
            await options.beforeIndexWrite(attempt)
        }
        if( await metadataStore.writeObject(store, key, bytes, sha256, remote === null ? null : remote.etag) === 'written' ) {
            onWritten(key)
            const check = await metadataStore.headObject(store, key)
            if( check !== null && check.sha256 === sha256 && check.contentLength === bytes.length ) {
                return { indexText: index.text, indexProblem: null }
            }
            // someone else may have written the index after us: fine if it names our Kreise with our state
            const stored = await metadataStore.readObject(store, key)
            const storedEntries = stored === null ? null : fragmentPlan.indexEntries(stored.toString('utf8'))
            const ownEntries = fragmentPlan.indexEntries(index.text).filter(e => ownKreise.indexOf(e.k) >= 0)
            if( storedEntries === null || !fragmentPlan.containsEntries(storedEntries, ownEntries) ) {
                throw new Error('Die Prüfung von ' + key + ' nach dem Schreiben stimmt nicht mit dem Erwarteten überein. Bitte den Befehl erneut ausführen.')
            }
            consola.info('Die Datei ' + key + ' wurde nach dem Schreiben von jemand anderem neu geschrieben; die eigenen Kreise sind darin enthalten.')
            return { indexText: stored.toString('utf8'), indexProblem: null }
        }
        if( attempt >= MAX_ATTEMPTS ) {
            throw new Error('Die Datei ' + key + ' wurde während des Schreibens ' + MAX_ATTEMPTS + ' Mal von jemand anderem verändert. Vermutlich veröffentlicht gerade noch jemand; bitte kurz warten und den Befehl wiederholen.')
        }
        consola.warn('Die Datei ' + key + ' wurde zwischenzeitlich verändert, berechne sie neu (Versuch ' + attempt + ' von ' + MAX_ATTEMPTS + ')')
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
    const local = localSourceOf(prepared.options)
    for( const own of prepared.own ) {
        await publishKreis(store, local, own, onWritten)
    }
    const index = await publishIndex(store, prepared, options, onWritten)
    return { written, indexText: index.indexText, indexProblem: index.indexProblem }
}
