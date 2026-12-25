import * as metadataPlan from '#services/publish/merge/metadataPlan'
import * as contributionManifest from '#services/publish/contribution/contributionManifest'

// Pure functions that turn the legacy metadata export objects (see metadataJsonWriter) into the per-Kreis
// fragments of docs/metadata-format-v2.md. No database, no file system. Every order is a code unit order,
// never localeCompare, so that the bytes do not depend on the machine (AD-5).

export const METADATA_FRAGMENT_FOLDER = 'out_metadata_kreise'
export const FRAGMENT_MANIFEST_FILE = 'manifest.json'

export interface FragmentManifest {
    manifestVersion:number
    kreis:string
    gemeinden:{ id:string, bbox:number[] }[]
    files:{ [name:string]:string }
}

export interface LegacyExports {
    admin:{ k:any[], b:any[], g:any[], f:any[] }
    allparzellen:{ [gemeinde:string]:{ [flur:string]:any[] } }
    eigentuemer:{ [gemeinde:string]:any[] }
    bezeichnungen:any[]
}

export interface PerGemeindeExports {
    parzellen:{ gemeinde:string, flur:number, data:any[] }[]
    mutterrollen:Map<string, any>
    haeuserbuch:Map<string, any>
}

const compare = metadataPlan.byCodeUnit

// Same serialisation as the legacy files: null and undefined are dropped, no indentation, no trailing newline.
export function serializeMetadata(data:any):string {
    return JSON.stringify(data, (k, v) => v != null ? v : undefined, 0)
}

function cmpNumber(a:number, b:number):number {
    return a < b ? -1 : a > b ? 1 : 0
}

function cmpPosition(a:number[], b:number[]):number {
    return cmpNumber(a?.[0] ?? 0, b?.[0] ?? 0) || cmpNumber(a?.[1] ?? 0, b?.[1] ?? 0)
}

function cmpNullableNumberLast(a:number, b:number):number {
    if( a == null || b == null ) {
        return a == null ? (b == null ? 0 : 1) : -1
    }
    return cmpNumber(a, b)
}

// Last tie-break of every sort: the serialised content, so equal keys never depend on the input order
function cmpContent(a:any, b:any):number {
    return compare(serializeMetadata(a), serializeMetadata(b))
}

function str(v:any):string {
    return v == null ? '' : String(v)
}

// [[x,y], ...] (the legacy ring) -> [[minLng,minLat],[maxLng,maxLat]]; the values are already rounded
export function toTwoPointBox(points:number[][]):number[][] {
    if( !points || points.length == 0 ) {
        return undefined
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for( const p of points ) {
        minX = Math.min(minX, p[0])
        maxX = Math.max(maxX, p[0])
        minY = Math.min(minY, p[1])
        maxY = Math.max(maxY, p[1])
    }
    return [[minX, minY], [maxX, maxY]]
}

export function kreisIdsOf(admin:LegacyExports['admin']):string[] {
    return admin.k.map(k => k.i as string).sort(compare)
}

export function splitAdminByKreis(admin:LegacyExports['admin'], kreis:string):LegacyExports['admin'] {
    const k = admin.k.filter(e => e.i == kreis)
    const bAll = admin.b.filter(e => e.k == kreis)
    const buergermeistereien = new Set<string>(bAll.map(e => e.i))
    // only Gemeinden with local data (bb): a Gemeinde without done data in the local database is not exported
    const g = admin.g.filter(e => buergermeistereien.has(e.b) && e.bb != null).map(e => ({ ...e, bb: toTwoPointBox(e.bb) })).sort((x, y) => compare(x.i, y.i))
    const usedBuergermeistereien = new Set<string>(g.map(e => e.b))
    const b = bAll.filter(e => usedBuergermeistereien.has(e.i)).sort((x, y) => compare(x.i, y.i))
    const gemeinden = new Set<string>(g.map(e => e.i))
    const f = admin.f.filter(e => gemeinden.has(e.g)).map(e => ({ ...e, box: toTwoPointBox(e.box) })).sort((x, y) => compare(x.g, y.g) || cmpNumber(x.n, y.n))
    return { k, b, g, f }
}

export function gemeindeIdsOf(admin:LegacyExports['admin']):Set<string> {
    return new Set<string>(admin.g.map(e => e.i))
}

export function sliceAllParzellen(all:LegacyExports['allparzellen'], gemeinden:Set<string>):LegacyExports['allparzellen'] {
    const out = {}
    for( const g of Object.keys(all).filter(g => gemeinden.has(g)).sort(compare) ) {
        out[g] = {}
        for( const flur of Object.keys(all[g]).sort((a, b) => cmpNumber(Number(a), Number(b)) || compare(a, b)) ) {
            out[g][flur] = all[g][flur].slice().sort((a, b) => compare(str(a.n), str(b.n)) || compare(str(a.a), str(b.a)) || cmpPosition(a.p, b.p) || cmpContent(a, b))
        }
    }
    return out
}

export function sliceEigentuemer(all:LegacyExports['eigentuemer'], gemeinden:Set<string>):LegacyExports['eigentuemer'] {
    const out = {}
    for( const g of Object.keys(all).filter(g => gemeinden.has(g)).sort(compare) ) {
        out[g] = all[g].slice().sort((a, b) => compare(str(a.id), str(b.id)) || compare(str(a.n), str(b.n)) || cmpContent(a, b))
    }
    return out
}

export function sliceBezeichnungen(all:any[], gemeinden:Set<string>):any[] {
    return all.filter(b => gemeinden.has(b.g)).sort((a, b) =>
        compare(a.g, b.g)
        || cmpNullableNumberLast(a.f, b.f)
        || compare(str(a.n), str(b.n))
        || cmpNumber(a.t, b.t)
        || cmpPosition(a.l, b.l)
        || cmpContent(a, b))
}

// v2: no "u" (subareas) per owner. The keys are inserted in code unit order, but JavaScript enumerates integer-like
// keys (Artikel-Nr "1", "2", "10") in ascending numeric order; the result is deterministic either way.
export function toFragmentMutterrollen(mutterrollen:{ [artikelNr:string]:any }):{ [artikelNr:string]:any } {
    const out = {}
    for( const nr of Object.keys(mutterrollen).sort(compare) ) {
        const { u, ...rest } = mutterrollen[nr]
        out[nr] = rest
    }
    return out
}

// v2: no "t" per building, "u" and "i" only when not empty, sorted by number and position
export function toFragmentParzellen(parzellen:any[]):any[] {
    return parzellen.map(p => {
        const out:any = {}
        for( const key of Object.keys(p) ) {
            const v = p[key]
            if( (key == 'i' || key == 'u') && (v == null || v.length == 0) ) {
                continue
            }
            out[key] = key == 'b' && v != null ? v.map(e => ({ b: e.b, n: e.n })) : v
        }
        return out
    }).sort((a, b) => compare(str(a.n), str(b.n)) || cmpPosition(a.p, b.p) || cmpContent(a, b))
}

export function parzellenFileName(gemeinde:string, flur:number):string {
    return `parzellen_${gemeinde}_${flur}.json`
}

// Every file of one Kreis directory except the manifest: name -> serialised content. Only the Gemeinden of the
// split admin export (done and with local data) are exported, so admin.json, the manifest and all other files agree.
export function buildKreisFiles(kreis:string, legacy:LegacyExports, perGemeinde:PerGemeindeExports):Map<string, string> {
    const admin = splitAdminByKreis(legacy.admin, kreis)
    const all = gemeindeIdsOf(admin)

    const files = new Map<string, string>()
    files.set('admin.json', serializeMetadata(admin))
    files.set('allparzellen.json', serializeMetadata(sliceAllParzellen(legacy.allparzellen, all)))
    files.set('eigentuemer.json', serializeMetadata(sliceEigentuemer(legacy.eigentuemer, all)))
    files.set('bezeichnungen.json', serializeMetadata(sliceBezeichnungen(legacy.bezeichnungen, all)))
    for( const p of perGemeinde.parzellen.filter(p => all.has(p.gemeinde)) ) {
        files.set(parzellenFileName(p.gemeinde, p.flur), serializeMetadata(toFragmentParzellen(p.data)))
    }
    for( const [g, data] of perGemeinde.mutterrollen ) {
        if( all.has(g) ) {
            files.set(`mutterrollen_${g}.json`, serializeMetadata(toFragmentMutterrollen(data)))
        }
    }
    for( const [g, data] of perGemeinde.haeuserbuch ) {
        if( all.has(g) ) {
            files.set(`haeuserbuch_${g}.json`, serializeMetadata(data))
        }
    }
    return files
}

// Gemeinden of the Kreis that are done in the static data but have no data in the local database (not exported)
export function gemeindenWithoutBox(admin:LegacyExports['admin'], kreis:string):string[] {
    const buergermeistereien = new Set<string>(admin.b.filter(e => e.k == kreis).map(e => e.i))
    return admin.g.filter(g => buergermeistereien.has(g.b) && g.bb == null).map(g => g.i as string).sort(compare)
}

export function buildFragmentManifest(kreis:string, admin:LegacyExports['admin'], files:Map<string, Buffer>):FragmentManifest {
    const hashes = {}
    for( const name of [...files.keys()].filter(n => n != FRAGMENT_MANIFEST_FILE).sort(compare) ) {
        hashes[name] = contributionManifest.sha256Hex(files.get(name))
    }
    return {
        manifestVersion: 1,
        kreis,
        gemeinden: admin.g.map(g => ({ id: g.i as string, bbox: [g.bb[0][0], g.bb[0][1], g.bb[1][0], g.bb[1][1]] })).sort((a, b) => compare(a.id, b.id)),
        files: hashes
    }
}

// Files in a Kreis directory that this command owns (and may therefore delete when they are no longer produced)
export function isOwnedFragmentFile(name:string):boolean {
    return name == FRAGMENT_MANIFEST_FILE
        || /^(admin|allparzellen|eigentuemer|bezeichnungen)\.json$/.test(name)
        || /^(parzellen|mutterrollen|haeuserbuch)_[^/\\]+\.json$/.test(name)
}
