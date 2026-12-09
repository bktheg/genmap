import type { ContributionManifest } from '#services/publish/contribution/contributionManifest'

export interface ManifestDiff {
    firstPublication:boolean
    tiles:{ new:string[], changed:string[], unchanged:string[], removed:string[] }
    gemeinden:{ added:string[], removed:string[] }
    adminIds:{ added:string[], removed:string[] }
    fidPrefixChanged:string[]
}

export interface DiffSummary {
    new:number
    changed:number
    unchanged:number
    removed:number
}

function byCodeUnit(a:string, b:string):number {
    return a < b ? -1 : a > b ? 1 : 0
}

export function byTile(a:string, b:string):number {
    const pa = a.split('/').map(Number)
    const pb = b.split('/').map(Number)
    return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2]
}

export function parseManifest(text:string, source:string):ContributionManifest {
    let data:any
    try {
        data = JSON.parse(text)
    }
    catch( e ) {
        throw new Error('Die Datei ' + source + ' ist kein gültiges JSON.')
    }
    if( data === null || typeof data !== 'object' || Array.isArray(data) ) {
        throw new Error('Die Datei ' + source + ' hat kein gültiges Format (Objekt erwartet).')
    }
    if( data.manifestVersion !== 1 ) {
        if( typeof data.manifestVersion === 'number' && data.manifestVersion > 1 ) {
            throw new Error('Die Datei ' + source + ' wurde von einer neueren genmap-Version geschrieben (manifestVersion ' + data.manifestVersion + '). Bitte genmap aktualisieren.')
        }
        throw new Error('Die Datei ' + source + ' hat ein unbekanntes Format (manifestVersion).')
    }
    if( typeof data.kreis !== 'string' ) {
        throw new Error('Die Datei ' + source + ' ist fehlerhaft: "kreis" fehlt oder ist kein Text.')
    }
    if( data.tiles === null || typeof data.tiles !== 'object' || Array.isArray(data.tiles) ) {
        throw new Error('Die Datei ' + source + ' ist fehlerhaft: "tiles" fehlt oder ist kein Objekt.')
    }
    for( const key of Object.keys(data.tiles) ) {
        if( !/^\d+\/\d+\/\d+$/.test(key) ) {
            throw new Error('Die Datei ' + source + ' ist fehlerhaft: ungültiger Kachelname "' + key + '".')
        }
        if( typeof data.tiles[key] !== 'string' || !/^[0-9a-f]{64}$/.test(data.tiles[key]) ) {
            throw new Error('Die Datei ' + source + ' ist fehlerhaft: ungültiger Hash für Kachel "' + key + '".')
        }
    }
    if( !Array.isArray(data.gemeinden) ) {
        throw new Error('Die Datei ' + source + ' ist fehlerhaft: "gemeinden" fehlt oder ist keine Liste.')
    }
    if( !Array.isArray(data.adminIds) ) {
        throw new Error('Die Datei ' + source + ' ist fehlerhaft: "adminIds" fehlt oder ist keine Liste.')
    }
    if( !data.gemeinden.every((g:any) => g !== null && typeof g === 'object' && typeof g.id === 'string' && typeof g.fidPrefix === 'number') ) {
        throw new Error('Die Datei ' + source + ' ist fehlerhaft: "gemeinden" enthält einen ungültigen Eintrag.')
    }
    if( !data.adminIds.every((a:any) => typeof a === 'string') ) {
        throw new Error('Die Datei ' + source + ' ist fehlerhaft: "adminIds" enthält einen ungültigen Eintrag.')
    }
    return data as ContributionManifest
}

function has(obj:object, key:string):boolean {
    return Object.prototype.hasOwnProperty.call(obj, key)
}

function idDiff(local:string[], remote:string[]):{ added:string[], removed:string[] } {
    return {
        added: local.filter(id => remote.indexOf(id) < 0).sort(byCodeUnit),
        removed: remote.filter(id => local.indexOf(id) < 0).sort(byCodeUnit)
    }
}

export function compareManifests(local:ContributionManifest, remote:ContributionManifest|null):ManifestDiff {
    const localTiles = Object.keys(local.tiles)
    if( remote == null ) {
        return {
            firstPublication: true,
            tiles: { new: localTiles.sort(byTile), changed: [], unchanged: [], removed: [] },
            gemeinden: { added: [], removed: [] },
            adminIds: { added: [], removed: [] },
            fidPrefixChanged: []
        }
    }
    if( local.kreis !== remote.kreis ) {
        throw new Error('Die veröffentlichte Datei manifests/' + local.kreis + '/manifest.json gehört zu Kreis "' + remote.kreis + '", erwartet war "' + local.kreis + '". Bitte den Betreuer informieren.')
    }
    const result:ManifestDiff = {
        firstPublication: false,
        tiles: { new: [], changed: [], unchanged: [], removed: [] },
        gemeinden: idDiff(local.gemeinden.map(g => g.id), remote.gemeinden.map(g => g.id)),
        adminIds: idDiff(local.adminIds, remote.adminIds),
        fidPrefixChanged: []
    }
    localTiles.forEach(tile => {
        const hash = has(remote.tiles, tile) ? remote.tiles[tile] : undefined
        if( hash === undefined ) {
            result.tiles.new.push(tile)
        }
        else if( hash !== local.tiles[tile] ) {
            result.tiles.changed.push(tile)
        }
        else {
            result.tiles.unchanged.push(tile)
        }
    })
    Object.keys(remote.tiles).forEach(tile => {
        if( !has(local.tiles, tile) ) {
            result.tiles.removed.push(tile)
        }
    })
    result.tiles.new.sort(byTile)
    result.tiles.changed.sort(byTile)
    result.tiles.unchanged.sort(byTile)
    result.tiles.removed.sort(byTile)
    local.gemeinden.forEach(g => {
        const other = remote.gemeinden.find(r => r.id === g.id)
        if( other && other.fidPrefix !== g.fidPrefix ) {
            result.fidPrefixChanged.push(g.id)
        }
    })
    result.fidPrefixChanged.sort(byCodeUnit)
    return result
}

export function summarize(diff:ManifestDiff):DiffSummary {
    return {
        new: diff.tiles.new.length,
        changed: diff.tiles.changed.length,
        unchanged: diff.tiles.unchanged.length,
        removed: diff.tiles.removed.length
    }
}

const LIST_LIMIT = 20

export function formatDiff(kreis:string, diff:ManifestDiff, verbose:boolean):string[] {
    const lines:string[] = []
    const s = summarize(diff)
    if( diff.firstPublication ) {
        lines.push('Kreis ' + kreis + ': Erstveröffentlichung, es gibt noch keinen veröffentlichten Stand; alle ' + s.new + ' Kacheln sind neu')
    }
    else {
        lines.push('Kreis ' + kreis)
        lines.push('neu: ' + s.new + ', geändert: ' + s.changed + ', unverändert: ' + s.unchanged + ', entfernt: ' + s.removed)
    }
    const ids:[string, string[]][] = [
        ['Gemeinden hinzugekommen', diff.gemeinden.added],
        ['Gemeinden entfallen', diff.gemeinden.removed],
        ['adminIds hinzugekommen', diff.adminIds.added],
        ['adminIds entfallen', diff.adminIds.removed]
    ]
    ids.forEach(([label, list]) => {
        if( list.length > 0 ) {
            lines.push(label + ': ' + list.join(', '))
        }
    })
    const categories:[string, string[], boolean][] = [
        ['neu', diff.tiles.new, true],
        ['geändert', diff.tiles.changed, true],
        ['entfernt', diff.tiles.removed, true],
        ['unverändert', diff.tiles.unchanged, false]
    ]
    categories.forEach(([label, tiles, always]) => {
        if( !always && !verbose ) {
            return
        }
        const shown = verbose ? tiles : tiles.slice(0, LIST_LIMIT)
        shown.forEach(t => lines.push(label + ' ' + t))
        if( shown.length < tiles.length ) {
            lines.push('… und ' + (tiles.length - shown.length) + ' weitere (alle mit --verbose)')
        }
    })
    return lines
}
