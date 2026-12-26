import * as metadataFragments from '#kataster/metadataFragments'
import * as metadataPlan from '#services/publish/merge/metadataPlan'
import * as objectKeys from '#services/publish/store/objectKeys'

// Pure: builds the global metadata files from the fragments of all Kreise (docs/metadata-format-v2.md, Option C).
// No file system, no AWS. Every order is a code unit order (AD-5): the result depends only on the fragment content.
// The legacy admin.json is sorted by (folded) names, because the live website shows it in file order.

export type AssembleFormat = 'legacy' | 'v2' | 'both'

export const FRAGMENT_ADMIN_FILE = 'admin.json'
export const LEGACY_GLOBAL_FILES = ['admin.json', 'allparzellen.json', 'eigentuemer.json', 'bezeichnungen.json']

const MAX_LISTED = 20
const compare = metadataPlan.byCodeUnit

// One Kreis, already read, verified against its manifest and parsed. allparzellen, eigentuemer and bezeichnungen
// are only needed (and only loaded) for the legacy format.
export interface KreisFragment {
    kreis:string
    manifest:metadataFragments.FragmentManifest
    admin:metadataFragments.LegacyExports['admin']
    allparzellen?:metadataFragments.LegacyExports['allparzellen']
    eigentuemer?:metadataFragments.LegacyExports['eigentuemer']
    bezeichnungen?:any[]
}

export type IdKind = 'gemeinde' | 'buergermeisterei' | 'kreis'

export interface FragmentClash {
    kind:IdKind
    id:string
    // all Kreise that hold the id, sorted, at least two
    kreise:string[]
}

const KIND_ORDER:IdKind[] = ['gemeinde', 'buergermeisterei', 'kreis']

export function neededFiles(format:AssembleFormat):string[] {
    return format === 'v2' ? [FRAGMENT_ADMIN_FILE] : LEGACY_GLOBAL_FILES
}

export function usesLegacy(format:AssembleFormat):boolean {
    return format === 'legacy' || format === 'both'
}

export function usesV2(format:AssembleFormat):boolean {
    return format === 'v2' || format === 'both'
}

function problem(kreis:string, text:string):Error {
    return new Error(`Kreis "${kreis}": ${text} Bitte den Betreuer informieren oder "genmap metadata" und die Veröffentlichung der Fragmente für diesen Kreis wiederholen.`)
}

function isArray(v:any):boolean {
    return Array.isArray(v)
}

function isObject(v:any):boolean {
    return !!v && typeof v === 'object' && !Array.isArray(v)
}

function allObjects(v:any[]):boolean {
    return v.every(isObject)
}

function checkUnique(kreis:string, what:string, ids:string[]):void {
    const seen = new Set<string>()
    for( const id of ids ) {
        if( seen.has(id) ) {
            throw problem(kreis, `${what} "${id}" steht in admin.json mehrfach.`)
        }
        seen.add(id)
    }
}

// AC 7: one fragment has to be consistent in itself
export function checkFragment(f:KreisFragment):void {
    const kreis = f.kreis
    if( !f.manifest || f.manifest.kreis !== kreis ) {
        throw problem(kreis, `Das Manifest gehört zu Kreis "${f.manifest ? f.manifest.kreis : ''}", nicht zum Ordner "${kreis}".`)
    }
    const admin = f.admin
    if( !admin || !isArray(admin.k) || !isArray(admin.b) || !isArray(admin.g) || !isArray(admin.f) ) {
        throw problem(kreis, 'admin.json hat nicht den erwarteten Aufbau (k, b, g, f).')
    }
    if( !allObjects(admin.k) || !allObjects(admin.b) || !allObjects(admin.g) || !allObjects(admin.f) ) {
        throw problem(kreis, 'admin.json hat nicht den erwarteten Aufbau (k, b, g, f): ein Eintrag ist kein Objekt.')
    }
    if( admin.k.length !== 1 || admin.k[0].i !== kreis ) {
        throw problem(kreis, 'admin.json muss genau diesen einen Kreis enthalten.')
    }
    checkUnique(kreis, 'Die Bürgermeisterei', admin.b.map(b => b.i))
    checkUnique(kreis, 'Die Gemeinde', admin.g.map(g => g.i))
    const buergermeistereien = new Set<string>()
    for( const b of admin.b ) {
        if( b.k !== kreis ) {
            throw problem(kreis, `Die Bürgermeisterei "${b.i}" gehört zu Kreis "${b.k}".`)
        }
        buergermeistereien.add(b.i)
    }
    const gemeinden = new Set<string>()
    for( const g of admin.g ) {
        if( !buergermeistereien.has(g.b) ) {
            throw problem(kreis, `Die Gemeinde "${g.i}" gehört zu Bürgermeisterei "${g.b}", die nicht in diesem Kreis liegt.`)
        }
        gemeinden.add(g.i)
    }
    if( !isArray(f.manifest.gemeinden) ) {
        throw problem(kreis, 'Das Manifest führt keine Gemeinden auf.')
    }
    const listed = f.manifest.gemeinden.map(g => g.id).sort(compare)
    const actual = [...gemeinden].sort(compare)
    if( listed.length !== actual.length || listed.some((id, i) => id !== actual[i]) ) {
        throw problem(kreis, 'Die Gemeinden im Manifest stimmen nicht mit denen in admin.json überein.')
    }
    for( const flur of admin.f ) {
        if( !gemeinden.has(flur.g) ) {
            throw problem(kreis, `Die Flur ${flur.n} gehört zu Gemeinde "${flur.g}", die nicht in diesem Kreis liegt.`)
        }
    }
    const foreign = (file:string, ids:string[]) => {
        const other = ids.find(id => !gemeinden.has(id))
        if( other !== undefined ) {
            throw problem(kreis, `${file} enthält Daten der Gemeinde "${other}", die nicht in diesem Kreis liegt.`)
        }
    }
    for( const [name, value] of [['allparzellen.json', f.allparzellen], ['eigentuemer.json', f.eigentuemer]] as [string, any][] ) {
        if( value !== undefined && !isObject(value) ) {
            throw problem(kreis, `${name} hat nicht den erwarteten Aufbau (ein Objekt je Gemeinde).`)
        }
    }
    if( f.bezeichnungen !== undefined && (!isArray(f.bezeichnungen) || !allObjects(f.bezeichnungen)) ) {
        throw problem(kreis, 'bezeichnungen.json hat nicht den erwarteten Aufbau (eine Liste von Einträgen).')
    }
    if( f.allparzellen ) {
        foreign('allparzellen.json', Object.keys(f.allparzellen))
    }
    if( f.eigentuemer ) {
        foreign('eigentuemer.json', Object.keys(f.eigentuemer))
    }
    if( f.bezeichnungen ) {
        foreign('bezeichnungen.json', f.bezeichnungen.map(b => b.g))
    }
}

// AC 6: the same id in two Kreise. A Gemeinde never moves between Kreise (D5), so this is always a clash.
export function findFragmentClashes(fragments:KreisFragment[]):FragmentClash[] {
    const holders = new Map<IdKind, Map<string, Set<string>>>()
    KIND_ORDER.forEach(kind => holders.set(kind, new Map()))
    const add = (kind:IdKind, id:string, kreis:string) => {
        const byId = holders.get(kind)
        if( !byId.has(id) ) {
            byId.set(id, new Set())
        }
        byId.get(id).add(kreis)
    }
    for( const f of fragments ) {
        f.admin.g.forEach(e => add('gemeinde', e.i, f.kreis))
        f.admin.b.forEach(e => add('buergermeisterei', e.i, f.kreis))
        f.admin.k.forEach(e => add('kreis', e.i, f.kreis))
    }
    const clashes:FragmentClash[] = []
    for( const kind of KIND_ORDER ) {
        for( const [id, kreise] of holders.get(kind) ) {
            if( kreise.size > 1 ) {
                clashes.push({ kind, id, kreise: [...kreise].sort(compare) })
            }
        }
    }
    return clashes.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || compare(a.id, b.id))
}

const KIND_LABEL = { gemeinde: 'Gemeinde', buergermeisterei: 'Bürgermeisterei', kreis: 'Kreis-Id' }

export function formatFragmentClash(clash:FragmentClash):string {
    const quoted = clash.kreise.map(k => `"${k}"`)
    const where = quoted.length === 2
        ? `in Kreis ${quoted[0]} und in Kreis ${quoted[1]}`
        : `in den Kreisen ${quoted.slice(0, -1).join(', ')} und ${quoted[quoted.length - 1]}`
    return `${KIND_LABEL[clash.kind]} "${clash.id}" steht ${where}.`
}

export function clashError(clashes:FragmentClash[]):string {
    const lines = clashes.map(formatFragmentClash)
    const listed = lines.slice(0, MAX_LISTED)
    if( lines.length > MAX_LISTED ) {
        listed.push('… und ' + (lines.length - MAX_LISTED) + ' weitere')
    }
    return 'Die globalen Metadaten wurden nicht zusammengesetzt: ' + clashes.length + ' Id-Konflikt(e) zwischen Kreisen.\n' + listed.join('\n')
        + '\nBitte die Id in einem der Kreise umbenennen, danach "genmap metadata" und das Veröffentlichen der Fragmente erneut ausführen.'
}

function byContent(a:any, b:any):number {
    return compare(metadataFragments.serializeMetadata(a), metadataFragments.serializeMetadata(b))
}

function unionAdmin(fragments:KreisFragment[]):metadataFragments.LegacyExports['admin'] {
    const k = [].concat(...fragments.map(f => f.admin.k)).sort((x, y) => compare(x.i, y.i) || byContent(x, y))
    const b = [].concat(...fragments.map(f => f.admin.b)).sort((x, y) => compare(x.i, y.i) || byContent(x, y))
    const g = [].concat(...fragments.map(f => f.admin.g)).sort((x, y) => compare(x.i, y.i) || byContent(x, y))
    const f = [].concat(...fragments.map(f => f.admin.f)).sort((x, y) => compare(x.g, y.g) || (x.n < y.n ? -1 : x.n > y.n ? 1 : 0) || byContent(x, y))
    return { k, b, g, f }
}

const FOLDED:{ [c:string]:string } = { 'ä': 'a', 'ö': 'o', 'ü': 'u', 'ß': 'ss' }

// Machine independent replacement for localeCompare: no locale API
export function foldName(name:any):string {
    return String(name == null ? '' : name).toLowerCase().replace(/[äöüß]/g, c => FOLDED[c])
}

type SortKey = (string|number)[]

function sortByKey<T>(entries:T[], keyOf:(entry:T) => SortKey):T[] {
    const keyed = entries.map(entry => ({ entry, key: keyOf(entry) }))
    keyed.sort((x, y) => {
        for( let i = 0; i < x.key.length; i++ ) {
            const a = x.key[i]
            const b = y.key[i]
            const diff = typeof a === 'number' && typeof b === 'number' ? a - b : compare(String(a), String(b))
            if( diff !== 0 ) {
                return diff
            }
        }
        return byContent(x.entry, y.entry)
    })
    return keyed.map(k => k.entry)
}

// The order of metadataJsonWriter.ts: k by name; b by Kreis id, name; g by Kreis name, Buergermeisterei name, name;
// f by Kreis name, Buergermeisterei name, Gemeinde name, Flur number. Ties by id.
export function sortAdminLikeLive(admin:metadataFragments.LegacyExports['admin']):metadataFragments.LegacyExports['admin'] {
    const byId = (entries:any[]) => new Map<string, any>(entries.map(e => [e.i, e]))
    const kreise = byId(admin.k)
    const buergermeistereien = byId(admin.b)
    const gemeinden = byId(admin.g)
    const kreisName = (b:any) => foldName(b && kreise.get(b.k) && kreise.get(b.k).n)
    const gemeindeKey = (g:any):SortKey => {
        const b = g && buergermeistereien.get(g.b)
        return [kreisName(b), foldName(b && b.n), foldName(g && g.n), g ? g.i : '']
    }
    return {
        k: sortByKey(admin.k as any[], k => [foldName(k.n), k.i]),
        b: sortByKey(admin.b as any[], b => [foldName(b.k), b.k, foldName(b.n), b.i]),
        g: sortByKey(admin.g as any[], g => gemeindeKey(g)),
        f: sortByKey(admin.f as any[], f => gemeindeKey(gemeinden.get(f.g)).concat(Number(f.n), String(f.n)))
    }
}

// The index of v2 (D1): { k, b, g, f, s }. s lists the Kreise with the folder and the hash of their admin.json.
function buildIndex(fragments:KreisFragment[], admin:metadataFragments.LegacyExports['admin']):any {
    const s = fragments.map(f => {
        const h = f.manifest.files ? f.manifest.files[FRAGMENT_ADMIN_FILE] : undefined
        if( !h || typeof h !== 'string' ) {
            throw problem(f.kreis, 'Das Manifest führt admin.json nicht auf.')
        }
        return { k: f.kreis, p: objectKeys.METADATA_PREFIX + f.kreis + '/', h: h.toLowerCase() }
    })
    return { k: admin.k, b: admin.b, g: admin.g, f: admin.f, s }
}

function requireLegacyParts(f:KreisFragment):void {
    for( const name of ['allparzellen', 'eigentuemer', 'bezeichnungen'] ) {
        if( !f[name] ) {
            throw problem(f.kreis, `${name}.json wurde nicht gelesen.`)
        }
    }
}

// Bucket key -> serialised content. legacy: the four root files, v2: metadata/index.json, both: all five.
export function assemble(input:KreisFragment[], format:AssembleFormat):Map<string, string> {
    if( input.length === 0 ) {
        throw new Error('Es wurde kein Kreis gefunden, aus dem die globalen Metadaten zusammengesetzt werden könnten.')
    }
    const fragments = input.slice().sort((a, b) => compare(a.kreis, b.kreis))
    fragments.forEach(checkFragment)
    const clashes = findFragmentClashes(fragments)
    if( clashes.length > 0 ) {
        throw new Error(clashError(clashes))
    }
    const admin = unionAdmin(fragments)
    const result = new Map<string, string>()
    if( usesV2(format) ) {
        result.set(objectKeys.METADATA_INDEX_KEY, metadataFragments.serializeMetadata(buildIndex(fragments, admin)))
    }
    if( usesLegacy(format) ) {
        fragments.forEach(requireLegacyParts)
        const all = metadataFragments.gemeindeIdsOf(admin)
        const allparzellen = Object.assign({}, ...fragments.map(f => f.allparzellen))
        const eigentuemer = Object.assign({}, ...fragments.map(f => f.eigentuemer))
        const bezeichnungen = [].concat(...fragments.map(f => f.bezeichnungen))
        result.set(objectKeys.metadataKey('admin.json'), metadataFragments.serializeMetadata(sortAdminLikeLive(admin)))
        result.set(objectKeys.metadataKey('allparzellen.json'), metadataFragments.serializeMetadata(metadataFragments.sliceAllParzellen(allparzellen, all)))
        result.set(objectKeys.metadataKey('eigentuemer.json'), metadataFragments.serializeMetadata(metadataFragments.sliceEigentuemer(eigentuemer, all)))
        result.set(objectKeys.metadataKey('bezeichnungen.json'), metadataFragments.serializeMetadata(metadataFragments.sliceBezeichnungen(bezeichnungen, all)))
    }
    return result
}
