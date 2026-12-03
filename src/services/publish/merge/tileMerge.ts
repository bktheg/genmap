import type { DecodedTile, TileFeature } from '#services/publish/merge/tileCodec'

// Pure functions, no project imports besides types: the .cjs specs cannot load '#' aliases.

export const AREAS_LAYER = 'kataster_areas_1826v2'
export const ADMIN_LAYER = 'kataster_admin_1826v1'

// Same names and order as LAYERS in map/kataster/tileLayers.ts (a spec compares both).
export const KNOWN_LAYERS:string[] = [
    AREAS_LAYER,
    'kataster_areas_merged_1826',
    'kataster_buildings_1826',
    'kataster_strassen_1826',
    'kataster_bezeichnungen_1826v3',
    'kataster_orte_1826v1',
    ADMIN_LAYER
]

export interface OwnerFilter {
    gemeinden:Set<string>
    adminIds:Set<string>
}

export interface OwnerSource {
    gemeinden:{ id:string }[]
    adminIds:string[]
}

const MAX_LISTED = 10

// The owned ids are the union of the previous published and the current contribution,
// so that Gemeinden that left a Kreis are removed as well.
export function buildOwnerFilter(local:OwnerSource, remote:OwnerSource|null):OwnerFilter {
    const filter:OwnerFilter = { gemeinden: new Set<string>(), adminIds: new Set<string>() }
    const sources = remote ? [local, remote] : [local]
    sources.forEach(source => {
        source.gemeinden.forEach(g => filter.gemeinden.add(g.id))
        source.adminIds.forEach(id => filter.adminIds.add(id))
    })
    return filter
}

// Same format as adminKey in contributionManifest.ts (a spec pins both).
export function adminOwnerKey(type:any, id:any):string {
    return `${type}:${id}`
}

export function isOwned(layer:string, feature:TileFeature, filter:OwnerFilter):boolean {
    const props = feature.properties
    if( layer === ADMIN_LAYER ) {
        if( props.type === undefined || props.id === undefined ) {
            return false
        }
        return filter.adminIds.has(adminOwnerKey(props.type, props.id))
    }
    if( props.gemeinde === undefined ) {
        return false
    }
    return filter.gemeinden.has(String(props.gemeinde))
}

// The owner id of a feature as used by isOwned: "type:id" for the admin layer, the gemeinde for all others. null if the feature carries none.
export function ownerOf(layer:string, feature:TileFeature):{ admin:boolean, id:string }|null {
    const props = feature.properties || {}
    if( layer === ADMIN_LAYER ) {
        return props.type === undefined || props.type === null || props.id === undefined || props.id === null ? null : { admin: true, id: adminOwnerKey(props.type, props.id) }
    }
    return props.gemeinde === undefined || props.gemeinde === null ? null : { admin: false, id: String(props.gemeinde) }
}

// Canonical description of one feature: sort key and "same feature" comparison.
export function featureSignature(layerName:string, f:TileFeature):string {
    const props = Object.keys(f.properties).sort().map(k => [k, f.properties[k]])
    return layerName + '|' + (f.id === undefined ? '' : f.id) + '|' + f.type + '|' + JSON.stringify(props) + '|' + JSON.stringify(f.geometry)
}

function compareCodeUnits(a:string, b:string):number {
    return a < b ? -1 : a > b ? 1 : 0
}

function sortedSignatures(layer:string, features:TileFeature[]):string[] {
    return features.map(f => featureSignature(layer, f)).sort(compareCodeUnits)
}

// Removes the features owned by the filter from the public tile, adds the contribution and sorts canonically.
// Returns null if no feature is left.
export function mergeTile(publicTile:DecodedTile|null, contributionTile:DecodedTile|null, filter:OwnerFilter):DecodedTile|null {
    const result:DecodedTile = {}
    let count = 0
    const names:string[] = []
    const sources = [publicTile, contributionTile]
    sources.forEach(tile => {
        if( tile ) {
            Object.keys(tile).forEach(name => {
                if( names.indexOf(name) < 0 ) {
                    names.push(name)
                }
            })
        }
    })
    names.forEach(name => {
        const keyed:{ key:string, feature:TileFeature }[] = []
        let extent:number = undefined
        if( publicTile && publicTile[name] ) {
            extent = publicTile[name].extent
            publicTile[name].features.forEach(f => {
                if( !isOwned(name, f, filter) ) {
                    keyed.push({ key: featureSignature(name, f), feature: f })
                }
            })
        }
        if( contributionTile && contributionTile[name] ) {
            if( extent === undefined ) {
                extent = contributionTile[name].extent
            }
            contributionTile[name].features.forEach(f => keyed.push({ key: featureSignature(name, f), feature: f }))
        }
        if( keyed.length === 0 ) {
            return
        }
        keyed.sort((a, b) => compareCodeUnits(a.key, b.key))
        result[name] = { extent, features: keyed.map(k => k.feature) }
        count += keyed.length
    })
    return count === 0 ? null : result
}

// Compares the tile that was decoded from the encoded bytes with the tile that was meant to be written.
export function checkRoundTrip(expected:DecodedTile, actual:DecodedTile, label:string):string[] {
    const problems:string[] = []
    const names = Object.keys(expected).concat(Object.keys(actual)).filter((n, i, all) => all.indexOf(n) === i)
    names.forEach(name => {
        const a = expected[name] ? sortedSignatures(name, expected[name].features) : []
        const b = actual[name] ? sortedSignatures(name, actual[name].features) : []
        if( !sameList(a, b) ) {
            problems.push('Kachel ' + label + ': Ebene ' + name + ' ist nach dem Kodieren nicht identisch (erwartet ' + a.length + ' Objekte, gelesen ' + b.length + ')')
        }
    })
    return problems
}

// After a write: the features owned by the filter must be exactly the expected ones; other features may differ
// (someone else may have merged their Kreis into the tile after our write). Returns German problem texts.
export function checkOwnedKept(expected:DecodedTile|null, actual:DecodedTile|null, filter:OwnerFilter, label:string):string[] {
    const problems:string[] = []
    const expectedTile = expected || {}
    const actualTile = actual || {}
    const names = Object.keys(expectedTile).concat(Object.keys(actualTile)).filter((n, i, all) => all.indexOf(n) === i)
    names.forEach(name => {
        const want = expectedTile[name] ? sortedSignatures(name, expectedTile[name].features.filter(f => isOwned(name, f, filter))) : []
        const got = actualTile[name] ? sortedSignatures(name, actualTile[name].features.filter(f => isOwned(name, f, filter))) : []
        if( !sameList(want, got) ) {
            problems.push('Kachel ' + label + ': Ebene ' + name + ': die Objekte der veröffentlichten Kreise stimmen nach dem Schreiben nicht (erwartet ' + want.length + ', gelesen ' + got.length + ')')
        }
    })
    return problems
}

function listed(items:string[]):string {
    return items.slice(0, MAX_LISTED).join(', ') + (items.length > MAX_LISTED ? ' und ' + (items.length - MAX_LISTED) + ' weitere' : '')
}

function sameList(a:string[], b:string[]):boolean {
    return a.length === b.length && a.every((s, i) => s === b[i])
}

// Returns German problem texts, empty if the merged tile is fine. label names the tile in messages.
// filter is the union filter (used to find the features X owns in the public tile); contributionFilter is the filter of the
// current local contribution only (default: filter): a contribution must not carry features of ids that X no longer claims.
export function checkMerged(before:DecodedTile|null, merged:DecodedTile|null, contribution:DecodedTile|null, filter:OwnerFilter, label:string, contributionFilter:OwnerFilter = filter):string[] {
    const problems:string[] = []
    const prefix = 'Kachel ' + label + ': '
    const mergedTile = merged || {}
    const beforeTile = before || {}
    const contributionTile = contribution || {}

    Object.keys(mergedTile).forEach(name => {
        if( KNOWN_LAYERS.indexOf(name) < 0 ) {
            problems.push(prefix + 'unbekannte Ebene "' + name + '"')
        }
    })
    Object.keys(contributionTile).forEach(name => {
        if( KNOWN_LAYERS.indexOf(name) < 0 ) {
            problems.push(prefix + 'der Beitrag enthält die unbekannte Ebene "' + name + '"')
        }
    })

    const layerNames = Object.keys(beforeTile).concat(Object.keys(mergedTile), Object.keys(contributionTile)).filter((n, i, all) => all.indexOf(n) === i)
    layerNames.forEach(name => {
        const beforeFeatures = beforeTile[name] ? beforeTile[name].features : []
        const mergedFeatures = mergedTile[name] ? mergedTile[name].features : []
        const contributionFeatures = contributionTile[name] ? contributionTile[name].features : []

        if( beforeTile[name] && contributionTile[name] && beforeTile[name].features.length > 0 && contributionTile[name].features.length > 0
            && beforeTile[name].extent !== contributionTile[name].extent ) {
            problems.push(prefix + 'Ebene ' + name + ': unterschiedliche Ausdehnung (extent) in der veröffentlichten Kachel (' + beforeTile[name].extent + ') und im Beitrag (' + contributionTile[name].extent + ')')
        }

        const keptBefore = sortedSignatures(name, beforeFeatures.filter(f => !isOwned(name, f, filter)))
        const keptMerged = sortedSignatures(name, mergedFeatures.filter(f => !isOwned(name, f, filter)))
        if( !sameList(keptBefore, keptMerged) ) {
            problems.push(prefix + 'Ebene ' + name + ': Objekte anderer Kreise haben sich verändert (vorher ' + keptBefore.length + ', nachher ' + keptMerged.length + ')')
        }

        const foreign = contributionFeatures.filter(f => !isOwned(name, f, contributionFilter))
        if( foreign.length > 0 ) {
            problems.push(prefix + 'Ebene ' + name + ': der Beitrag enthält ' + foreign.length + ' Objekte, die nicht zu diesem Kreis gehören')
        }

        const ownedMerged = sortedSignatures(name, mergedFeatures.filter(f => isOwned(name, f, filter)))
        const ownedContribution = sortedSignatures(name, contributionFeatures.filter(f => isOwned(name, f, filter)))
        if( !sameList(ownedMerged, ownedContribution) ) {
            problems.push(prefix + 'Ebene ' + name + ': die Objekte des Kreises stimmen nicht mit dem Beitrag überein (Beitrag ' + ownedContribution.length + ', Ergebnis ' + ownedMerged.length + ')')
        }
    })

    if( mergedTile[AREAS_LAYER] ) {
        const seen = new Set<string>()
        const clashes:string[] = []
        mergedTile[AREAS_LAYER].features.forEach(f => {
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
            problems.push(prefix + 'doppelte fid in ' + AREAS_LAYER + ': ' + listed(clashes))
        }
    }
    return problems
}
