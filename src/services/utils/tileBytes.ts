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

export function classifyTileSize(bytes:number):'ok'|'warn'|'fail' {
    if( bytes > TILE_MAX_BYTES ) {
        return 'fail';
    }
    if( bytes > TILE_WARN_BYTES ) {
        return 'warn';
    }
    return 'ok';
}
