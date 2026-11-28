import pg from 'pg';
import * as database from '#utils/database';
import { assertPostgisVersion } from '#kataster/postgisVersion';
import { DEFAULT_AREAS_MIN_ZOOM, DEFAULT_MERGED_MAX_ZOOM } from '#kataster/zoomRange';
import { LAYERS, TileLayer, TILE_EXTENT, TILE_BUFFER, tileTolerance, thinThreshold, isValidTile } from '#kataster/tileLayers';
import { consola } from 'consola';

export const MISSING_TABLE_HINT = 'Tile-Tabellen fehlen; bitte "genmap generate" oder "genmap metadata" ausführen';

let versionChecked = false;

interface LayerQuery {
    text:string;
    zoomDependentValue:(z:number)=>number|null;
}

const queryCache:{[key:string]:LayerQuery} = {};

function buildQuery(layer:TileLayer, withKreis:boolean):LayerQuery {
    let next = layer.simplify ? 5 : 4;
    let join = '';
    const where = ['t.geom && e.g'];
    let zoomDependentValue:(z:number)=>number|null = () => null;
    let extraParam = -1;

    if( layer.zoomRule != null ) {
        extraParam = next++;
        join = ' LEFT JOIN kataster_metadata_gemeinden mg ON mg.id = t.gemeinde';
        if( layer.zoomRule == 'areasMinZoom' ) {
            where.push(`$1::int >= COALESCE(mg.areasminzoom, $${extraParam}::int)`);
            zoomDependentValue = () => DEFAULT_AREAS_MIN_ZOOM;
        }
        else {
            where.push(`$1::int <= COALESCE(mg.mergedmaxzoom, $${extraParam}::int)`);
            zoomDependentValue = () => DEFAULT_MERGED_MAX_ZOOM;
        }
    }
    if( layer.thinFullZoom != null ) {
        extraParam = next++;
        where.push(`mod(abs(hashtextextended(coalesce(t.name,'')||'/'||coalesce(t.flur::text,'')||'/'||ST_AsText(t.geom), 0)), 1000) < $${extraParam}::int`);
        const fullZoom = layer.thinFullZoom;
        zoomDependentValue = (z) => thinThreshold(fullZoom, z);
    }
    if( withKreis ) {
        const kreisParam = next++;
        if( layer.scope == 'admin' ) {
            where.push(`t.kreis = $${kreisParam}`);
        }
        else {
            where.push(`t.gemeinde IN (SELECT g2.id FROM kataster_metadata_gemeinden g2 JOIN kataster_metadata_buergermeistereien b ON b.id = g2.buergermeisterei WHERE b.kreis = $${kreisParam})`);
        }
    }

    const geom = layer.simplify ? 'CASE WHEN $4::float8 > 0 THEN ST_SimplifyPreserveTopology(t.geom, $4::float8) ELSE t.geom END' : 't.geom';
    const columns = (layer.idColumn != null ? [layer.idColumn] : []).concat(layer.columns).map(c => `t.${c}`).join(', ');
    const idArg = layer.idColumn != null ? `, '${layer.idColumn}'` : '';

    const text = `SELECT ST_AsMVT(q, '${layer.name}', ${TILE_EXTENT}, 'geom'${idArg}) AS m FROM (
        SELECT ${columns}, ST_AsMVTGeom(${geom}, e.b, ${TILE_EXTENT}, ${TILE_BUFFER}, true) AS geom
        FROM ${layer.table} t
        CROSS JOIN (SELECT ST_TileEnvelope($1::int,$2::int,$3::int) AS g, ST_TileEnvelope($1::int,$2::int,$3::int)::box2d AS b) e${join}
        WHERE ${where.join(' AND ')}
        ORDER BY ${layer.orderBy}) q`;
    return { text, zoomDependentValue: extraParam > 0 ? zoomDependentValue : () => null };
}

function getQuery(layer:TileLayer, withKreis:boolean):LayerQuery {
    const key = layer.name + (withKreis ? '/kreis' : '');
    if( queryCache[key] == null ) {
        queryCache[key] = buildQuery(layer, withKreis);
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

function getCombinedQuery(withKreis:boolean):CombinedQuery {
    const key = withKreis ? 'kreis' : 'all';
    if( combinedCache[key] == null ) {
        let nextParam = 5;
        const layers = [];
        const selects:string[] = [];
        LAYERS.forEach((layer, i) => {
            const query = getQuery(layer, withKreis);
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

export async function renderTile(z:number, x:number, y:number, kreis?:string|null, client?:pg.Client):Promise<Buffer> {
    if( !isValidTile(z, x, y) ) {
        throw new Error(`Ungültige Kachel ${z}/${x}/${y}`);
    }
    const withKreis = kreis != null;
    const parts:Buffer[] = [];

    try {
        await ensurePostgisVersion();
        const combined = getCombinedQuery(withKreis);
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
