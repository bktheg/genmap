export const TILE_EXTENT = 4096;
export const TILE_BUFFER = 80;
export const MAX_ZOOM = 16;
export const SIMPLIFY_TILE_UNITS = 1;
export const BEZEICHNUNGEN_FULL_ZOOM = 15;
export const ORTE_FULL_ZOOM = 12;

const WORLD_SIZE_3857 = 40075016.6855784;

export interface TileLayer {
    name:string;
    table:string;
    columns:string[];
    idColumn?:string;
    orderBy:string;
    scope:'gemeinde'|'admin';
    zoomRule?:'areasMinZoom'|'mergedMaxZoom';
    simplify:boolean;
    thinFullZoom?:number;
    numberColumns?:string[];
    booleanColumns?:string[];
}

const GEMEINDE_ORDER = 'gemeinde COLLATE "C", rid';

export const LAYERS:TileLayer[] = [
    { name: 'kataster_areas_1826v2', table: 'kataster_tile_areas', columns: ['gemeinde', 'flur', 'flurstueck', 'flaeche', 'eigentuemer', 'artikel', 'typplain', 'typ', 'ownerColor'], idColumn: 'fid', orderBy: 'fid', scope: 'gemeinde', zoomRule: 'areasMinZoom', simplify: true, numberColumns: ['flur', 'typ'] },
    { name: 'kataster_areas_merged_1826', table: 'kataster_tile_merged', columns: ['gemeinde', 'flur', 'typ'], orderBy: GEMEINDE_ORDER, scope: 'gemeinde', zoomRule: 'mergedMaxZoom', simplify: true, numberColumns: ['flur', 'typ'] },
    { name: 'kataster_buildings_1826', table: 'kataster_tile_buildings', columns: ['gemeinde', 'flur', 'flurstueck', 'bezeichnung', 'typ', 'hnr', 'important'], orderBy: GEMEINDE_ORDER, scope: 'gemeinde', simplify: true, numberColumns: ['flur'], booleanColumns: ['important'] },
    { name: 'kataster_strassen_1826', table: 'kataster_tile_strassen', columns: ['gemeinde', 'name'], orderBy: GEMEINDE_ORDER, scope: 'gemeinde', simplify: true },
    { name: 'kataster_bezeichnungen_1826v3', table: 'kataster_tile_bezeichnungen', columns: ['gemeinde', 'flur', 'name', 'typ'], orderBy: GEMEINDE_ORDER, scope: 'gemeinde', simplify: false, thinFullZoom: BEZEICHNUNGEN_FULL_ZOOM, numberColumns: ['flur', 'typ'] },
    { name: 'kataster_orte_1826v1', table: 'kataster_tile_orte', columns: ['gemeinde', 'flur', 'name', 'typ'], orderBy: GEMEINDE_ORDER, scope: 'gemeinde', simplify: false, thinFullZoom: ORTE_FULL_ZOOM, numberColumns: ['flur', 'typ'] },
    { name: 'kataster_admin_1826v1', table: 'kataster_tile_admin', columns: ['id', 'type', 'name'], orderBy: 'type COLLATE "C", id COLLATE "C"', scope: 'admin', simplify: true }
];

export function tileTolerance(z:number):number {
    if( z >= MAX_ZOOM ) {
        return 0;
    }
    return SIMPLIFY_TILE_UNITS * (WORLD_SIZE_3857 / Math.pow(2, z) / TILE_EXTENT);
}

export function thinThreshold(fullZoom:number, z:number):number {
    if( z >= fullZoom ) {
        return 1000;
    }
    return Math.floor(1000 / Math.pow(2.5, fullZoom - z));
}

export function isValidTile(z:number, x:number, y:number):boolean {
    if( !Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) ) {
        return false;
    }
    if( z < 0 || z > MAX_ZOOM ) {
        return false;
    }
    const size = Math.pow(2, z);
    return x >= 0 && y >= 0 && x < size && y < size;
}

export function buildTilejson(serverUrl:string, bounds:number[], tilePath:string = 'tilesets/kataster1826'):object {
    const vectorLayers = LAYERS.map(layer => {
        const numbers = layer.numberColumns || [];
        const fields:{[name:string]:string} = {};
        const booleans = layer.booleanColumns || [];
        layer.columns.forEach(c => {
            fields[c] = numbers.indexOf(c) >= 0 ? 'Number' : (booleans.indexOf(c) >= 0 ? 'Boolean' : 'String');
        });
        return { description: '', fields, id: layer.name, maxzoom: MAX_ZOOM, minzoom: 0 };
    });
    return {
        attribution: '',
        bounds,
        description: '',
        format: 'pbf',
        maxzoom: MAX_ZOOM,
        minzoom: 0,
        name: 'kataster1826',
        scheme: 'xyz',
        tilejson: '3.0.0',
        tiles: [`${serverUrl}/${tilePath}/{z}/{x}/{y}.pbf`],
        vector_layers: vectorLayers
    };
}
