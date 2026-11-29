export function tileFilePath(z:number, x:number, y:number):string {
    return `${z}/${x}/${y}.pbf`;
}

export function childTiles(z:number, x:number, y:number, maxZoom:number):number[][] {
    if( z >= maxZoom ) {
        return [];
    }
    return [[z + 1, 2 * x, 2 * y], [z + 1, 2 * x + 1, 2 * y], [z + 1, 2 * x, 2 * y + 1], [z + 1, 2 * x + 1, 2 * y + 1]];
}

export function tilejsonText(tilejson:object):string {
    return JSON.stringify(tilejson, null, 4) + '\n';
}

export function roundBounds(b:number[]):number[] {
    return b.map(v => Math.round(v * 1e6) / 1e6);
}
