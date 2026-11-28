import pg from 'pg';
import * as database from '#utils/database';
import { assertPostgisVersion } from '#kataster/postgisVersion';
import { DEFAULT_AREAS_MIN_ZOOM, DEFAULT_MERGED_MAX_ZOOM } from '#kataster/zoomRange';
import { buildLayerSql } from '#kataster/tileQuery';
import { LAYERS, TileLayer, TILE_EXTENT, TILE_BUFFER, tileTolerance, thinThreshold, isValidTile } from '#kataster/tileLayers';
import { consola } from 'consola';

export const MISSING_TABLE_HINT = 'Tile-Tabellen fehlen; bitte "genmap generate" oder "genmap metadata" ausführen';

let versionChecked = false;

interface LayerQuery {
    text:string;
    zoomDependentValue:(z:number)=>number|null;
}

const queryCache:{[key:string]:LayerQuery} = {};

function buildQuery(layer:TileLayer, withKreis:boolean, doneOnly:boolean):LayerQuery {
    const sql = buildLayerSql(layer, withKreis, doneOnly, TILE_EXTENT, TILE_BUFFER);
    let zoomDependentValue:(z:number)=>number|null = () => null;
    if( layer.zoomRule == 'areasMinZoom' ) {
        zoomDependentValue = () => DEFAULT_AREAS_MIN_ZOOM;
    }
    else if( layer.zoomRule != null ) {
        zoomDependentValue = () => DEFAULT_MERGED_MAX_ZOOM;
    }
    if( layer.thinFullZoom != null ) {
        const fullZoom = layer.thinFullZoom;
        zoomDependentValue = (z) => thinThreshold(fullZoom, z);
    }
    return { text: sql.text, zoomDependentValue: sql.extraParam > 0 ? zoomDependentValue : () => null };
}

function getQuery(layer:TileLayer, withKreis:boolean, doneOnly:boolean):LayerQuery {
    const key = layer.name + (withKreis ? '/kreis' : '') + (doneOnly ? '/done' : '');
    if( queryCache[key] == null ) {
        queryCache[key] = buildQuery(layer, withKreis, doneOnly);
    }
    return queryCache[key];
}

async function ensurePostgisVersion():Promise<void> {
    if( versionChecked ) {
        return;
    }
    const version = await database.getClient().query({ text: 'SELECT postgis_lib_version() AS v' });
    assertPostgisVersion(version.rows[0].v);
    versionChecked = true;
}

interface CombinedQuery {
    text:string;
    layers:{ layer:TileLayer, query:LayerQuery }[];
}

const combinedCache:{[key:string]:CombinedQuery} = {};

function getCombinedQuery(withKreis:boolean, doneOnly:boolean):CombinedQuery {
    const key = (withKreis ? 'kreis' : 'all') + (doneOnly ? '/done' : '');
    if( combinedCache[key] == null ) {
        let nextParam = 5;
        const layers = [];
        const selects:string[] = [];
        LAYERS.forEach((layer, i) => {
            const query = getQuery(layer, withKreis, doneOnly);
            const firstExtra = layer.simplify ? 5 : 4;
            const shift = nextParam - firstExtra;
            let maxParam = 4;
            const text = query.text.replace(/\$(\d+)/g, (m, d) => {
                const n = parseInt(d);
                if( n < firstExtra ) {
                    return m;
                }
                maxParam = Math.max(maxParam, n + shift);
                return '$' + (n + shift);
            });
            nextParam = maxParam >= nextParam ? maxParam + 1 : nextParam;
            layers.push({ layer, query });
            selects.push(`(${text}) AS m${i}`);
        });
        combinedCache[key] = { text: 'SELECT ' + selects.join(', '), layers };
    }
    return combinedCache[key];
}

// doneOnly=false renders everything generated (preview); true renders only finished Fluren (export, publishing).
export async function renderTile(z:number, x:number, y:number, kreis?:string|null, client?:pg.Client, doneOnly:boolean = false):Promise<Buffer> {
    if( !isValidTile(z, x, y) ) {
        throw new Error(`Ungültige Kachel ${z}/${x}/${y}`);
    }
    const withKreis = kreis != null;
    const parts:Buffer[] = [];

    try {
        await ensurePostgisVersion();
        const combined = getCombinedQuery(withKreis, doneOnly);
        const values:any[] = [z, x, y, tileTolerance(z)];
        combined.layers.forEach(l => {
            const extra = l.query.zoomDependentValue(z);
            if( extra != null ) {
                values.push(extra);
            }
            if( withKreis ) {
                values.push(kreis);
            }
        });
        const result = await (client || database.getClient()).query({ text: combined.text, values });
        const row = result.rows[0];
        for( let i = 0; i < LAYERS.length; i++ ) {
            const mvt = row == null ? null : row['m' + i];
            if( mvt != null && mvt.length > 0 ) {
                parts.push(Buffer.from(mvt));
            }
        }
    }
    catch( e ) {
        if( e != null && e.code == '42P01' ) {
            throw new Error(MISSING_TABLE_HINT);
        }
        consola.error(`Kachel ${z}/${x}/${y} konnte nicht erzeugt werden: ${e.message}`);
        throw e;
    }
    return Buffer.concat(parts);
}
