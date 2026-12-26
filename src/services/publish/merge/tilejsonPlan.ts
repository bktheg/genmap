// Pure functions, no imports: the .cjs specs cannot load '#' aliases.

export const TILEJSON_PATH = '/tilesets/kataster1826/tilejson.json'
export const WILDCARD_THRESHOLD = 50
const FAMILIES = ['parzellen_', 'mutterrollen_', 'haeuserbuch_']
const LIST_LIMIT = 20
const TILE_URL_PATH = '/tilesets/kataster1826/'

export type TilejsonState = 'new' | 'changed' | 'unchanged'

export interface TileResponse {
    status:number
    contentEncoding:string|null
    layerNames:string[]|null
}

function isFiniteNumber(v:unknown):boolean {
    return typeof v === 'number' && isFinite(v)
}

// bbox of a manifest: [west, south, east, north] in degrees, the same order as tilejson bounds.
export function parseBbox(value:unknown, key:string):number[] {
    if( !Array.isArray(value) || value.length !== 4 || !value.every(isFiniteNumber) ) {
        throw new Error('Die Datei ' + key + ' ist fehlerhaft: "bbox" muss genau vier endliche Zahlen enthalten (West, Süd, Ost, Nord). Bitte den Betreuer informieren.')
    }
    const [west, south, east, north] = value as number[]
    if( !(west < east) || !(south < north) ) {
        throw new Error('Die Datei ' + key + ' ist fehlerhaft: "bbox" ist ungültig (West muss kleiner als Ost und Süd kleiner als Nord sein). Bitte den Betreuer informieren.')
    }
    return [west, south, east, north]
}

// true if the bounds in the tilejson text outerText contain those in innerText (both rendered by the same code).
// After our write someone else may have written a tilejson computed from more manifests: that is fine.
export function boundsContain(outerText:string, innerText:string):boolean {
    const boundsOf = (text:string):number[]|null => {
        try {
            const bounds = JSON.parse(text).bounds
            return Array.isArray(bounds) && bounds.length === 4 && bounds.every(isFiniteNumber) ? bounds : null
        }
        catch( e ) {
            return null
        }
    }
    const outer = boundsOf(outerText)
    const inner = boundsOf(innerText)
    if( outer === null || inner === null ) {
        return false
    }
    return outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3]
}

export function unionBounds(boxes:number[][], fallback:number[]):number[] {
    if( boxes.length === 0 ) {
        return fallback.slice()
    }
    return [
        Math.min.apply(null, boxes.map(b => b[0])),
        Math.min.apply(null, boxes.map(b => b[1])),
        Math.max.apply(null, boxes.map(b => b[2])),
        Math.max.apply(null, boxes.map(b => b[3]))
    ]
}

function familyOf(path:string):string|null {
    const name = path.charAt(0) === '/' ? path.substring(1) : path
    for( const family of FAMILIES ) {
        if( name.indexOf(family) === 0 ) {
            return family
        }
    }
    return null
}

// "/metadata/<kreis>/" of a fragment path; metadata/index.json is not in a Kreis folder and stays exact.
function kreisFolderOf(path:string):string|null {
    const match = /^\/metadata\/[^\/]+\//.exec(path)
    return match ? match[0] : null
}

// Sorting without a comparator is by UTF-16 code unit.
export function invalidationPaths(input:{ tilejsonChanged:boolean, metadataPaths:string[] }):string[] {
    // the wildcard that would cover a path: one per root file family and one per Kreis folder
    const groupOf = (p:string):string|null => {
        const family = familyOf(p)
        if( family !== null ) {
            return '/' + family + '*'
        }
        const folder = kreisFolderOf(p)
        return folder === null ? null : folder + '*'
    }
    const unique = input.metadataPaths.filter((p, i) => input.metadataPaths.indexOf(p) === i)
    const counts:{ [group:string]:number } = {}
    unique.forEach(p => {
        const group = groupOf(p)
        if( group !== null ) {
            counts[group] = (counts[group] || 0) + 1
        }
    })
    const result:string[] = unique.map(p => {
        const group = groupOf(p)
        return group !== null && counts[group] > WILDCARD_THRESHOLD ? group : p
    })
    if( input.tilejsonChanged ) {
        result.push(TILEJSON_PATH)
    }
    return result.filter((p, i) => result.indexOf(p) === i).sort()
}

function tileOrder(a:string, b:string):number {
    const pa = a.split('/').map(Number)
    const pb = b.split('/').map(Number)
    return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2]
}

// The tile for the website check: the first (in tile order) of the highest zoom among the tiles that were written,
// otherwise among the fallback tiles. null if there is none. Deterministic, no randomness.
export function pickCheckTile(written:string[], fallback:string[]):string|null {
    const all = written.length > 0 ? written : fallback
    const candidates = all.filter(t => /^\d+\/\d+\/\d+$/.test(t))
    if( candidates.length === 0 ) {
        return null
    }
    let highest = -1
    candidates.forEach(t => { highest = Math.max(highest, Number(t.split('/')[0])) })
    return candidates.filter(t => Number(t.split('/')[0]) === highest).sort(tileOrder)[0]
}

export function formatTilejsonPlan(state:TilejsonState):string {
    const label = state === 'new' ? 'neu' : state === 'changed' ? 'geändert' : 'unverändert'
    return 'tilejson: ' + label
}

export function formatInvalidationPlan(paths:string[], dry:boolean):string[] {
    if( paths.length === 0 ) {
        return ['Auffrischung der Auslieferung: nichts zu tun']
    }
    const lines:string[] = [(dry ? 'Ein echter Lauf würde ' + paths.length + (paths.length === 1 ? ' Pfad' : ' Pfade') + ' in der Auslieferung auffrischen:' : 'Aufzufrischen: ' + paths.length + (paths.length === 1 ? ' Pfad' : ' Pfade') + ':')]
    paths.slice(0, LIST_LIMIT).forEach(p => lines.push(p))
    if( paths.length > LIST_LIMIT ) {
        lines.push('… und ' + (paths.length - LIST_LIMIT) + ' weitere')
    }
    return lines
}

export function evaluateTilejson(text:string, expected:{ serverUrl:string, layers:string[], text:string }):{ problems:string[], stale:boolean } {
    const problems:string[] = []
    let data:any
    try {
        data = JSON.parse(text)
    }
    catch( e ) {
        return { problems: ['Die tilejson-Datei ist kein gültiges JSON.'], stale: false }
    }
    if( data === null || typeof data !== 'object' ) {
        return { problems: ['Die tilejson-Datei hat kein gültiges Format.'], stale: false }
    }
    const prefix = expected.serverUrl + TILE_URL_PATH
    if( !Array.isArray(data.tiles) || typeof data.tiles[0] !== 'string' || data.tiles[0].indexOf(prefix) !== 0 ) {
        problems.push('Die Kachel-Adresse in der tilejson-Datei beginnt nicht mit ' + prefix)
    }
    const ids:string[] = Array.isArray(data.vector_layers) ? data.vector_layers.map((l:any) => l && l.id) : []
    const missing = expected.layers.filter(l => ids.indexOf(l) < 0)
    const extra = ids.filter(l => expected.layers.indexOf(l) < 0)
    if( missing.length > 0 ) {
        problems.push('In der tilejson-Datei fehlen Ebenen: ' + missing.join(', '))
    }
    if( extra.length > 0 ) {
        problems.push('In der tilejson-Datei stehen unbekannte Ebenen: ' + extra.join(', '))
    }
    return { problems, stale: problems.length === 0 && text !== expected.text }
}

export function evaluateTile(response:TileResponse, tile:string, knownLayers:string[]):string[] {
    const problems:string[] = []
    if( response.status !== 200 ) {
        problems.push('Die Kachel ' + tile + ' antwortet mit Status ' + response.status + ' statt 200.')
        return problems
    }
    if( response.contentEncoding === null || response.contentEncoding.toLowerCase() !== 'gzip' ) {
        problems.push('Die Kachel ' + tile + ' wird nicht mit gzip ausgeliefert (content-encoding: ' + (response.contentEncoding || 'fehlt') + ').')
    }
    if( response.layerNames === null || response.layerNames.length === 0 ) {
        problems.push('Die Kachel ' + tile + ' enthält keine Ebene.')
    }
    else {
        const unknown = response.layerNames.filter(l => knownLayers.indexOf(l) < 0)
        if( unknown.length > 0 ) {
            problems.push('Die Kachel ' + tile + ' enthält unbekannte Ebenen: ' + unknown.join(', '))
        }
    }
    return problems
}
