import * as fs from 'fs'
import * as path from 'path'
import { consola } from 'consola'
import { ListObjectsV2Command } from '@aws-sdk/client-s3'
import * as concurrency from '#utils/concurrency'
import * as metadataFragments from '#kataster/metadataFragments'
import * as contributionManifest from '#services/publish/contribution/contributionManifest'
import * as accessCheck from '#services/publish/store/accessCheck'
import * as metadataStore from '#services/publish/store/metadataStore'
import * as objectKeys from '#services/publish/store/objectKeys'
import * as metadataPlan from '#services/publish/merge/metadataPlan'
import * as metadataAssemble from '#services/publish/merge/metadataAssemble'
import type { Store } from '#services/publish/store/s3Client'

// Where the per-Kreis fragments are read from: a local folder (out_metadata_kreise) or the public store (metadata/<kreis>/).
// Reading only. combinedSource takes the own Kreise from the local folder and all others from the public store (publish).

export interface FragmentSource {
    // Kreis ids (folder names), sorted by code unit
    listKreise():Promise<string[]>
    // the bytes of metadata/<kreis>/<name>, null if it does not exist
    readFile(kreis:string, name:string):Promise<Buffer|null>
    // German text for "no Kreis found", names the place that was searched
    describeEmpty():string
    // folders of the last listKreise() that were ignored because their name is no valid Kreis id
    ignoredFolders():string[]
}

const KREIS_PATTERN = /^[a-z0-9_-]+$/
const FILE_PATTERN = /^[A-Za-z0-9_.-]+\.json$/

function checkNames(kreis:string, name:string):void {
    if( !KREIS_PATTERN.test(kreis) || !FILE_PATTERN.test(name) || name.indexOf('..') >= 0 ) {
        throw new Error(`Ungültiger Name für ein Fragment: "${kreis}/${name}".`)
    }
}

// A symbolic link or junction to a folder counts as a folder
function isFolder(dir:string, entry:fs.Dirent):boolean {
    if( entry.isDirectory() ) {
        return true
    }
    if( entry.isSymbolicLink() ) {
        try {
            return fs.statSync(path.join(dir, entry.name)).isDirectory()
        }
        catch( e ) {
            return false
        }
    }
    return false
}

export function localSource(dir:string):FragmentSource {
    let ignored:string[] = []
    return {
        async listKreise() {
            ignored = []
            if( !fs.existsSync(dir) ) {
                return []
            }
            const kreise:string[] = []
            for( const entry of fs.readdirSync(dir, { withFileTypes: true }) ) {
                if( !isFolder(dir, entry) ) {
                    continue
                }
                if( KREIS_PATTERN.test(entry.name) ) {
                    kreise.push(entry.name)
                }
                else {
                    ignored.push(entry.name)
                    consola.warn(`Der Ordner ${path.join(dir, entry.name)} hat keinen gültigen Kreis-Namen und wird ignoriert.`)
                }
            }
            return kreise.sort(metadataPlan.byCodeUnit)
        },
        async readFile(kreis, name) {
            checkNames(kreis, name)
            const file = path.join(dir, kreis, name)
            return fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file) : null
        },
        describeEmpty() {
            return `Im Ordner ${dir} liegt kein Kreis. Bitte zuerst "genmap metadata" ausführen.`
        },
        ignoredFolders() {
            return ignored
        }
    }
}

export function publicSource(store:Store):FragmentSource {
    let ignored:string[] = []
    return {
        async listKreise() {
            ignored = []
            const kreise:string[] = []
            let token:string|undefined
            try {
                do {
                    const response = await store.s3.send(new ListObjectsV2Command({
                        Bucket: store.config.publicBucket,
                        Prefix: objectKeys.METADATA_PREFIX,
                        Delimiter: '/',
                        ContinuationToken: token
                    }))
                    // objects directly under metadata/ (index.json) are not folders and are ignored
                    for( const entry of response.CommonPrefixes || [] ) {
                        if( !entry.Prefix ) {
                            continue
                        }
                        const kreis = entry.Prefix.substring(objectKeys.METADATA_PREFIX.length).replace(/\/$/, '')
                        if( KREIS_PATTERN.test(kreis) ) {
                            kreise.push(kreis)
                        }
                        else {
                            ignored.push(kreis)
                            consola.warn('Der Ordner ' + entry.Prefix + ' hat keinen gültigen Kreis-Namen und wird ignoriert.')
                        }
                    }
                    token = response.IsTruncated ? response.NextContinuationToken : undefined
                } while( token )
            }
            catch( e ) {
                throw new Error(accessCheck.describeReadFailure(objectKeys.METADATA_PREFIX, e))
            }
            return kreise.sort(metadataPlan.byCodeUnit)
        },
        async readFile(kreis, name) {
            checkNames(kreis, name)
            return metadataStore.readObject(store, objectKeys.fragmentKey(kreis, name))
        },
        describeEmpty() {
            return `Im öffentlichen Speicher liegt unter ${objectKeys.METADATA_PREFIX} noch kein Kreis. Die Fragmente müssen zuerst veröffentlicht werden.`
        },
        ignoredFolders() {
            return ignored
        }
    }
}

// The requested Kreise that have a local manifest come from local, every other Kreis from remote. Local Kreise
// that were not requested never appear.
export function combinedSource(local:FragmentSource, remote:FragmentSource, requested:string[]):FragmentSource {
    const fromLocal = async (kreis:string) =>
        requested.indexOf(kreis) >= 0 && await local.readFile(kreis, metadataFragments.FRAGMENT_MANIFEST_FILE) !== null
    return {
        async listKreise() {
            const kreise = await remote.listKreise()
            for( const kreis of requested ) {
                if( kreise.indexOf(kreis) < 0 && await fromLocal(kreis) ) {
                    kreise.push(kreis)
                }
            }
            return kreise.sort(metadataPlan.byCodeUnit)
        },
        async readFile(kreis, name) {
            return (await fromLocal(kreis) ? local : remote).readFile(kreis, name)
        },
        describeEmpty() {
            return remote.describeEmpty()
        },
        ignoredFolders() {
            return remote.ignoredFolders()
        }
    }
}

function parseJson(bytes:Buffer, kreis:string, name:string):any {
    try {
        return JSON.parse(bytes.toString('utf8'))
    }
    catch( e ) {
        throw new Error(`Kreis "${kreis}": ${name} ist kein gültiges JSON. Bitte den Betreuer informieren.`)
    }
}

export function parseManifest(bytes:Buffer, kreis:string):metadataFragments.FragmentManifest {
    const manifest = parseJson(bytes, kreis, metadataFragments.FRAGMENT_MANIFEST_FILE)
    const fail = (text:string) => new Error(`Kreis "${kreis}": ${metadataFragments.FRAGMENT_MANIFEST_FILE} ${text} Bitte den Betreuer informieren.`)
    if( !manifest || typeof manifest !== 'object' || manifest.manifestVersion !== 1 ) {
        throw new Error(`Kreis "${kreis}": ${metadataFragments.FRAGMENT_MANIFEST_FILE} hat eine Version, die diese genmap-Version nicht lesen kann. Bitte genmap aktualisieren.`)
    }
    if( typeof manifest.kreis !== 'string' ) {
        throw fail('nennt keinen Kreis.')
    }
    if( !Array.isArray(manifest.gemeinden) || manifest.gemeinden.some(g => !g || typeof g.id !== 'string' || !Array.isArray(g.bbox)) ) {
        throw fail('hat keine gültige Liste der Gemeinden.')
    }
    if( !manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files) ) {
        throw fail('hat keine gültige Liste der Dateien.')
    }
    return manifest
}

// Reads manifest.json first, then only the files the format needs, and checks each against the SHA-256 of the manifest.
// null (with a warning) if the Kreis has no manifest. A missing or damaged file aborts: nothing is assembled from
// unverified bytes.
export async function loadKreisFragment(source:FragmentSource, kreis:string, format:metadataAssemble.AssembleFormat):Promise<metadataAssemble.KreisFragment|null> {
    const manifestBytes = await source.readFile(kreis, metadataFragments.FRAGMENT_MANIFEST_FILE)
    if( manifestBytes === null ) {
        consola.warn(`Im Ordner des Kreises "${kreis}" liegt keine ${metadataFragments.FRAGMENT_MANIFEST_FILE}, der Kreis wird ignoriert.`)
        return null
    }
    const manifest = parseManifest(manifestBytes, kreis)
    const parsed:{ [name:string]:any } = {}
    for( const name of metadataAssemble.neededFiles(format) ) {
        const expected = manifest.files[name]
        if( typeof expected !== 'string' ) {
            throw new Error(`Kreis "${kreis}": ${name} steht nicht in der ${metadataFragments.FRAGMENT_MANIFEST_FILE}. Bitte den Betreuer informieren.`)
        }
        const bytes = await source.readFile(kreis, name)
        if( bytes === null ) {
            throw new Error(`Kreis "${kreis}": ${name} fehlt, obwohl die ${metadataFragments.FRAGMENT_MANIFEST_FILE} sie aufführt. Vermutlich wird der Kreis gerade veröffentlicht; bitte später wiederholen.`)
        }
        if( contributionManifest.sha256Hex(bytes) !== expected.toLowerCase() ) {
            throw new Error(`Kreis "${kreis}": ${name} passt nicht zur Prüfsumme in der ${metadataFragments.FRAGMENT_MANIFEST_FILE}. Vermutlich wird der Kreis gerade veröffentlicht oder die Datei ist beschädigt; bitte später wiederholen.`)
        }
        parsed[name] = parseJson(bytes, kreis, name)
    }
    return {
        kreis,
        manifest,
        admin: parsed['admin.json'],
        allparzellen: parsed['allparzellen.json'],
        eigentuemer: parsed['eigentuemer.json'],
        bezeichnungen: parsed['bezeichnungen.json']
    }
}

export interface LoadedFragments {
    fragments:metadataAssemble.KreisFragment[]
    // Kreise without manifest and folders with an invalid Kreis name: not part of the result, the caller has to report them
    skipped:string[]
}

// All Kreise of the source, loaded with at most 4 parallel reads, sorted by Kreis id.
export async function loadAllFragmentsReport(source:FragmentSource, format:metadataAssemble.AssembleFormat):Promise<LoadedFragments> {
    const kreise = await source.listKreise()
    const slots:metadataAssemble.KreisFragment[] = new Array(kreise.length)
    await concurrency.forEachLimit(kreise, 4, async (kreis, index) => {
        slots[index] = await loadKreisFragment(source, kreis, format)
    })
    const fragments = slots.filter(f => !!f)
    if( fragments.length === 0 ) {
        throw new Error(source.describeEmpty())
    }
    const withoutManifest = kreise.filter((kreis, index) => !slots[index])
    const skipped = withoutManifest.concat(source.ignoredFolders()).sort(metadataPlan.byCodeUnit)
    return { fragments, skipped }
}

export async function loadAllFragments(source:FragmentSource, format:metadataAssemble.AssembleFormat):Promise<metadataAssemble.KreisFragment[]> {
    return (await loadAllFragmentsReport(source, format)).fragments
}
