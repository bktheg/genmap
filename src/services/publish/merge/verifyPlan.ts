import type { DecodedTile, TileFeature } from '#services/publish/merge/tileCodec'

// Pure functions, no project imports besides types: the .cjs specs cannot load '#' aliases.
// The layer names, the owner rule and the tile order are passed in as VerifyRules (built from tileMerge/manifestDiff by verifyRun).

export interface VerifyRules {
    knownLayers:string[]
    areasLayer:string
    ownerOf:(layer:string, feature:TileFeature) => { admin:boolean, id:string }|null
    byTile:(a:string, b:string) => number
}

export interface VerifyManifest {
    kreis:string
    manifest:{ gemeinden:{ id:string }[], adminIds:string[], tiles:{ [tile:string]:string } }
}

export type ProblemKind = 'decode' | 'layer' | 'fid' | 'unknownOwner' | 'doubleOwner' | 'missingTile' | 'unlistedTile' | 'foreignTile' | 'size' | 'manifest'

export interface Problem {
    kind:ProblemKind
    // null for problems that belong to no tile
    tile:string|null
    text:string
}

// Gemeinde ids and admin keys ("type:id") with the Kreise whose manifest claims them.
export interface OwnerIndex {
    gemeinden:Map<string, string[]>
    adminIds:Map<string, string[]>
}

const MAX_LISTED_IDS = 10
export const MAX_PER_GROUP = 20

const GROUPS:{ kind:ProblemKind, title:string }[] = [
    { kind: 'manifest', title: 'Manifeste, die sich nicht lesen lassen' },
    { kind: 'decode', title: 'Kacheln, die sich nicht dekodieren lassen' },
    { kind: 'layer', title: 'Unbekannte Ebenen' },
    { kind: 'fid', title: 'Doppelte fid in einer Kachel' },
    { kind: 'unknownOwner', title: 'Objekte, die zu keinem Kreis-Manifest gehören' },
    { kind: 'doubleOwner', title: 'Ids, die in mehreren Manifesten stehen' },
    { kind: 'missingTile', title: 'Kacheln, die ein Manifest aufführt, die aber im öffentlichen Kachelset fehlen' },
    { kind: 'unlistedTile', title: 'Öffentliche Kacheln, die kein Manifest aufführt' },
    { kind: 'foreignTile', title: 'Objekte eines Kreises in Kacheln, die dessen Manifest nicht aufführt' },
    { kind: 'size', title: 'Zu große Kacheln' }
]

export function compareCodeUnits(a:string, b:string):number {
    return a < b ? -1 : a > b ? 1 : 0
}

function addOwner(map:Map<string, string[]>, id:string, kreis:string):void {
    const owners = map.get(id)
    if( !owners ) {
        map.set(id, [kreis])
    }
    else if( owners.indexOf(kreis) < 0 ) {
        owners.push(kreis)
    }
}

export function ownerIndex(manifests:VerifyManifest[]):OwnerIndex {
    const index:OwnerIndex = { gemeinden: new Map<string, string[]>(), adminIds: new Map<string, string[]>() }
    manifests.forEach(m => {
        m.manifest.gemeinden.forEach(g => addOwner(index.gemeinden, g.id, m.kreis))
        m.manifest.adminIds.forEach(id => addOwner(index.adminIds, id, m.kreis))
    })
    return index
}

// "Owned by two manifests" means: the same Gemeinde id (or admin key) is claimed by two manifests. This is a data problem that does not
// depend on tiles, so it is reported once per id and not once per feature.
export function ownerConflicts(index:OwnerIndex):Problem[] {
    const problems:Problem[] = []
    const collect = (map:Map<string, string[]>, label:string) => {
        map.forEach((kreise, id) => {
            if( kreise.length > 1 ) {
                problems.push({ kind: 'doubleOwner', tile: null, text: label + ' ' + id + ' steht in den Manifesten von ' + kreise.slice().sort(compareCodeUnits).join(', ') })
            }
        })
    }
    collect(index.gemeinden, 'Gemeinde')
    collect(index.adminIds, 'Verwaltungseinheit')
    return problems
}

function listed(items:string[]):string {
    return items.slice(0, MAX_LISTED_IDS).join(', ') + (items.length > MAX_LISTED_IDS ? ' und ' + (items.length - MAX_LISTED_IDS) + ' weitere' : '')
}

// Problems of one decoded tile. listedBy are the Kreise whose manifest lists this tile.
// (d) is reported per tile and distinct unknown id with the feature count, not per feature.
export function verifyTile(tile:string, decoded:DecodedTile, index:OwnerIndex, listedBy:string[], rules:VerifyRules):Problem[] {
    const problems:Problem[] = []
    const prefix = 'Kachel ' + tile + ': '
    const unknown = new Map<string, number>()
    const foreign = new Map<string, number>()

    Object.keys(decoded).forEach(name => {
        if( rules.knownLayers.indexOf(name) < 0 ) {
            problems.push({ kind: 'layer', tile, text: prefix + 'unbekannte Ebene "' + name + '"' })
            // the owner rule is only defined for known layers
            return
        }
        decoded[name].features.forEach(f => {
            const owner = rules.ownerOf(name, f)
            if( owner === null ) {
                const label = name + ': ohne Besitzer-Angabe (gemeinde bzw. type/id)'
                unknown.set(label, (unknown.get(label) || 0) + 1)
                return
            }
            const kreise = (owner.admin ? index.adminIds : index.gemeinden).get(owner.id)
            if( !kreise ) {
                const label = name + ': ' + (owner.admin ? 'Verwaltungseinheit ' : 'Gemeinde ') + owner.id
                unknown.set(label, (unknown.get(label) || 0) + 1)
            }
            else if( listedBy.length > 0 && !kreise.some(k => listedBy.indexOf(k) >= 0) ) {
                const label = kreise.slice().sort(compareCodeUnits).join('/')
                foreign.set(label, (foreign.get(label) || 0) + 1)
            }
        })
    })

    if( decoded[rules.areasLayer] ) {
        const seen = new Set<string>()
        const clashes:string[] = []
        decoded[rules.areasLayer].features.forEach(f => {
            if( f.id === undefined ) {
                return
            }
            const key = String(f.id)
            if( seen.has(key) && clashes.indexOf(key) < 0 ) {
                clashes.push(key)
            }
            seen.add(key)
        })
        if( clashes.length > 0 ) {
            problems.push({ kind: 'fid', tile, text: prefix + 'doppelte fid in ' + rules.areasLayer + ': ' + listed(clashes) })
        }
    }
    Array.from(unknown.keys()).sort(compareCodeUnits).forEach(label => {
        problems.push({ kind: 'unknownOwner', tile, text: prefix + unknown.get(label) + ' Objekte in Ebene ' + label + ' gehören zu keinem Kreis-Manifest' })
    })
    Array.from(foreign.keys()).sort(compareCodeUnits).forEach(label => {
        problems.push({ kind: 'foreignTile', tile, text: prefix + foreign.get(label) + ' Objekte von Kreis ' + label + ', dessen Manifest die Kachel nicht aufführt' })
    })
    if( listedBy.length === 0 ) {
        problems.push({ kind: 'unlistedTile', tile, text: prefix + 'wird von keinem Manifest aufgeführt' })
    }
    return problems
}

// Tiles that a manifest lists but that are missing in the public tileset.
export function verifyTileSet(publicTiles:string[], manifests:VerifyManifest[]):Problem[] {
    const present = new Set<string>(publicTiles)
    const problems:Problem[] = []
    manifests.forEach(m => {
        Object.keys(m.manifest.tiles).forEach(tile => {
            if( !present.has(tile) ) {
                problems.push({ kind: 'missingTile', tile, text: 'Kachel ' + tile + ' (Kreis ' + m.kreis + '): im Manifest, aber nicht im öffentlichen Kachelset' })
            }
        })
    })
    return problems
}

// tile name -> Kreise whose manifest lists it
export function listedByTile(manifests:VerifyManifest[]):Map<string, string[]> {
    const result = new Map<string, string[]>()
    manifests.forEach(m => Object.keys(m.manifest.tiles).forEach(tile => addOwner(result, tile, m.kreis)))
    return result
}

export interface ReportInfo {
    tiles:number
    kreise:number
    // true if a manifest could not be read: the owner check (d) is then incomplete
    ownersIncomplete:boolean
}

// Stable, bounded German report: grouped by kind, sorted by tile order and code unit, at most MAX_PER_GROUP entries per group.
export function formatReport(problems:Problem[], info:ReportInfo, rules:VerifyRules):string[] {
    const lines:string[] = []
    const sorted = problems.slice().sort((a, b) => {
        if( a.tile === null || b.tile === null ) {
            return a.tile === b.tile ? compareCodeUnits(a.text, b.text) : a.tile === null ? 1 : -1
        }
        return rules.byTile(a.tile, b.tile) || compareCodeUnits(a.text, b.text)
    })
    const counts:string[] = []
    GROUPS.forEach(group => {
        const items = sorted.filter(p => p.kind === group.kind)
        if( items.length === 0 ) {
            return
        }
        counts.push(items.length + ' × ' + group.title)
        lines.push(group.title + ' (' + items.length + '):')
        items.slice(0, MAX_PER_GROUP).forEach(p => lines.push('  ' + p.text))
        if( items.length > MAX_PER_GROUP ) {
            lines.push('  … und ' + (items.length - MAX_PER_GROUP) + ' weitere')
        }
    })
    if( problems.length === 0 ) {
        lines.push('Keine Probleme gefunden: ' + info.tiles + ' Kacheln, ' + info.kreise + ' Kreise geprüft.')
    }
    else {
        lines.push(problems.length + ' Probleme gefunden (' + info.tiles + ' Kacheln, ' + info.kreise + ' Kreise geprüft): ' + counts.join('; '))
    }
    if( info.ownersIncomplete ) {
        lines.push('Hinweis: Mindestens ein Manifest konnte nicht gelesen werden. Die Prüfungen auf Objekte ohne Kreis-Manifest (d), Ids in mehreren Manifesten (e) und nicht aufgeführte Kacheln (f) sind deshalb unvollständig, davon abgeleitete Meldungen werden nicht ausgegeben.')
    }
    return lines
}
