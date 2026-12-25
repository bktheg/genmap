export const TILESET_PREFIX = 'tilesets/kataster1826/'
export const MANIFEST_PREFIX = 'manifests/'
export const TILEJSON_KEY = TILESET_PREFIX + 'tilejson.json'
export const METADATA_PREFIX = 'metadata/'
export const METADATA_INDEX_KEY = METADATA_PREFIX + 'index.json'

export function manifestKey(kreis:string):string {
    return MANIFEST_PREFIX + kreis + '/manifest.json'
}

// tile is a manifest key "z/x/y"
export function tileKey(tile:string):string {
    return TILESET_PREFIX + tile + '.pbf'
}

// Metadata files live at the bucket root under their own file name (the keys the frontend requests).
export function metadataKey(fileName:string):string {
    return fileName
}

// Per-Kreis metadata fragment: metadata/<kreis>/<name> (docs/metadata-format-v2.md)
export function fragmentKey(kreis:string, name:string):string {
    return METADATA_PREFIX + kreis + '/' + name
}

// Inverse of tileKey: "tilesets/kataster1826/z/x/y.pbf" -> "z/x/y", null for every other key.
export function tileNameFromKey(key:string):string|null {
    if( key.indexOf(TILESET_PREFIX) !== 0 ) {
        return null
    }
    // canonical numbers only (no leading zeros), so that tileKey(tileNameFromKey(key)) === key
    const match = /^((0|[1-9]\d*)\/(0|[1-9]\d*)\/(0|[1-9]\d*))\.pbf$/.exec(key.substring(TILESET_PREFIX.length))
    return match && Number(match[2]) <= 30 ? match[1] : null
}
