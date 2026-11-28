import * as zlib from 'zlib';

export const TILE_WARN_BYTES = 200 * 1024;
export const TILE_MAX_BYTES = 500 * 1024;

const GZIP_OS_UNIX = 3;

export function gzipTile(raw:Buffer):Buffer {
    const out = zlib.gzipSync(raw, { level: 9 });
    out.fill(0, 4, 8);
    out[9] = GZIP_OS_UNIX;
    return out;
}

export function tileFilePath(z:number, x:number, y:number):string {
    return `${z}/${x}/${y}.pbf`;
}

export function childTiles(z:number, x:number, y:number, maxZoom:number):number[][] {
    if( z >= maxZoom ) {
        return [];
    }
    return [[z + 1, 2 * x, 2 * y], [z + 1, 2 * x + 1, 2 * y], [z + 1, 2 * x, 2 * y + 1], [z + 1, 2 * x + 1, 2 * y + 1]];
}

export function classifyTileSize(bytes:number):'ok'|'warn'|'fail' {
    if( bytes > TILE_MAX_BYTES ) {
        return 'fail';
    }
    if( bytes > TILE_WARN_BYTES ) {
        return 'warn';
    }
    return 'ok';
}

export function tilejsonText(tilejson:object):string {
    return JSON.stringify(tilejson, null, 4) + '\n';
}

export function roundBounds(b:number[]):number[] {
    return b.map(v => Math.round(v * 1e6) / 1e6);
}
