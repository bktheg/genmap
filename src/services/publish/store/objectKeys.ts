export const TILESET_PREFIX = 'tilesets/kataster1826/'
export const MANIFEST_PREFIX = 'manifests/'
export const TILEJSON_KEY = TILESET_PREFIX + 'tilejson.json'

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
