import { PbfReader } from 'pbf'
import { VectorTile } from '@mapbox/vector-tile'
import { fromVectorTileJs } from '@maplibre/vt-pbf'
import * as zlib from 'zlib'

export interface TileFeature {
    id:number|undefined
    type:number
    properties:{ [key:string]:number|string|boolean }
    geometry:number[][][]
}

export interface TileLayerData {
    extent:number
    features:TileFeature[]
}

export interface DecodedTile {
    [layer:string]:TileLayerData
}

export const DEFAULT_EXTENT = 4096

// raw is the stored gzip data of a tile
export function gunzipTile(raw:Buffer):Buffer {
    return zlib.gunzipSync(raw)
}

export function decodeTile(pbf:Buffer):DecodedTile {
    const tile = new VectorTile(new PbfReader(pbf))
    const result:DecodedTile = {}
    for( const name of Object.keys(tile.layers) ) {
        const layer = tile.layers[name]
        const features:TileFeature[] = []
        for( let i = 0; i < layer.length; i++ ) {
            const f = layer.feature(i)
            features.push({
                id: f.id,
                type: f.type,
                properties: f.properties,
                geometry: f.loadGeometry().map(ring => ring.map(p => [p.x, p.y]))
            })
        }
        result[name] = { extent: layer.extent, features }
    }
    return result
}

// Layers are written in the order given, layers without features are omitted.
export function encodeTile(tile:DecodedTile, layerOrder:string[]):Buffer {
    const layers:any = {}
    for( const name of layerOrder ) {
        const data = tile[name]
        if( !data || data.features.length === 0 ) {
            continue
        }
        const feats = data.features
        layers[name] = {
            version: 2,
            name,
            extent: data.extent || DEFAULT_EXTENT,
            length: feats.length,
            feature: (i:number) => ({
                id: feats[i].id,
                type: feats[i].type,
                properties: feats[i].properties,
                extent: data.extent || DEFAULT_EXTENT,
                loadGeometry: () => feats[i].geometry.map(ring => ring.map(([x, y]) => ({ x, y })))
            })
        }
    }
    return Buffer.from(fromVectorTileJs({ layers }))
}
