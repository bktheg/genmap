import * as database from '#utils/database';
import * as gemeindeType from '#kataster/gemeindeType';
import { assertPostgisVersion } from '#kataster/postgisVersion';
import { assignOwnerColors } from '#kataster/ownerColors';
import { selectGemeindenForTiles } from '#kataster/tileGemeinden';
import { consola } from 'consola';

const TILE_TABLES = ['areas', 'merged', 'buildings', 'strassen', 'bezeichnungen', 'orte', 'admin'].map(n => `kataster_tile_${n}`);
const GEMEINDE_TABLES = TILE_TABLES.filter(t => t != 'kataster_tile_admin');

function doneFlur(alias:string):string {
    return `EXISTS (SELECT 1 FROM kataster_metadata_fluren f WHERE f.gemeinde=${alias}.gemeinde AND f.id=${alias}.flur AND f.done=true)`;
}

function doneStrasse(alias:string):string {
    return `((${alias}.flur IS NOT NULL AND ${doneFlur(alias)}) OR (${alias}.flur IS NULL AND EXISTS (SELECT 1 FROM kataster_metadata_fluren f WHERE f.gemeinde=${alias}.gemeinde AND f.done=true)))`;
}

function orderGeom(alias:string):string {
    return `md5(ST_AsBinary(${alias}.the_geom)) COLLATE "C"`;
}

const DONE_COLUMN = 'done BOOLEAN NOT NULL DEFAULT true';
const GEMEINDE_KEY = `${DONE_COLUMN}, PRIMARY KEY (gemeinde, rid)`;

const BEZEICHNUNG_COLUMNS = `gemeinde VARCHAR(64) NOT NULL, rid INTEGER NOT NULL, flur SMALLINT, name VARCHAR(255), typ SMALLINT, geom geometry(Point,3857), ${GEMEINDE_KEY}`;

const TABLE_DEFINITIONS:{[table:string]:string} = {
    kataster_tile_areas: `fid BIGINT NOT NULL, gemeinde VARCHAR(64) NOT NULL, flur SMALLINT, flurstueck VARCHAR(30), flaeche VARCHAR(128), eigentuemer VARCHAR(128), artikel VARCHAR(8), typplain VARCHAR(64), typ SMALLINT, "ownerColor" VARCHAR(7), geom geometry(Polygon,3857), ${DONE_COLUMN}, PRIMARY KEY (fid)`,
    kataster_tile_merged: `gemeinde VARCHAR(64) NOT NULL, rid INTEGER NOT NULL, flur SMALLINT, typ SMALLINT, geom geometry(Geometry,3857), ${GEMEINDE_KEY}`,
    kataster_tile_buildings: `gemeinde VARCHAR(64) NOT NULL, rid INTEGER NOT NULL, flur SMALLINT, flurstueck VARCHAR(30), bezeichnung VARCHAR(64), typ VARCHAR(64), hnr VARCHAR(16), important BOOLEAN NOT NULL DEFAULT false, geom geometry(Polygon,3857), ${GEMEINDE_KEY}`,
    kataster_tile_strassen: `gemeinde VARCHAR(64) NOT NULL, rid INTEGER NOT NULL, name VARCHAR(255), geom geometry(LineString,3857), ${GEMEINDE_KEY}`,
    kataster_tile_bezeichnungen: BEZEICHNUNG_COLUMNS,
    kataster_tile_orte: BEZEICHNUNG_COLUMNS,
    kataster_tile_admin: `kreis VARCHAR(32) NOT NULL, id VARCHAR(32) NOT NULL, type VARCHAR(32) NOT NULL, name VARCHAR(32), geom geometry(Geometry,3857), ${DONE_COLUMN}, PRIMARY KEY (type, id)`
};

const ADDED_COLUMNS:{[table:string]:string[]} = {
    kataster_tile_areas: ['"ownerColor" VARCHAR(7)'],
    kataster_tile_buildings: ['important BOOLEAN NOT NULL DEFAULT false']
};

export async function ensureTileTables():Promise<void> {
    const client = database.getClient();
    const version = await client.query({ text: 'SELECT postgis_lib_version() AS v' });
    assertPostgisVersion(version.rows[0].v);

    for( const table of TILE_TABLES ) {
        await client.query({ text: `CREATE TABLE IF NOT EXISTS ${table} (${TABLE_DEFINITIONS[table]})` });
        await client.query({ text: `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${DONE_COLUMN}` });
        for( const column of ADDED_COLUMNS[table] || [] ) {
            await client.query({ text: `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column}` });
        }
        await client.query({ text: `CREATE INDEX IF NOT EXISTS ${table}_geo_idx ON ${table} USING GIST (geom)` });
    }
    await client.query({ text: `CREATE INDEX IF NOT EXISTS kataster_tile_admin_kreis_idx ON kataster_tile_admin (kreis)` });
}

export async function dropTileTables():Promise<void> {
    for( const table of TILE_TABLES ) {
        await database.getClient().query({ text: `DROP TABLE IF EXISTS ${table}` });
    }
}

async function countAreasWithoutFid(gemeinde:string):Promise<number> {
    const result = await database.getClient().query({
        text: `SELECT count(*) AS n FROM kataster_gen_areas WHERE gemeinde=$1 AND fid IS NULL`,
        values: [gemeinde]
    });
    return parseInt(result.rows[0].n, 10);
}

async function colorOwners(gemeinde:string):Promise<void> {
    const client = database.getClient();
    const owners = await client.query({
        text: `SELECT eigentuemer AS name, count(*) AS n FROM kataster_tile_areas WHERE gemeinde=$1 AND btrim(eigentuemer) <> '' GROUP BY eigentuemer`,
        values: [gemeinde]
    });
    const colors = assignOwnerColors(owners.rows.map(r => ({ name: r.name, count: parseInt(r.n, 10) })));
    const names = Array.from(colors.keys());
    await client.query({
        text: `UPDATE kataster_tile_areas a SET "ownerColor"=c.color
            FROM unnest($2::text[], $3::text[]) AS c(name, color)
            WHERE a.gemeinde=$1 AND a.eigentuemer=c.name`,
        values: [gemeinde, names, names.map(n => colors.get(n))]
    });
}

async function rebuildGemeinde(gemeinde:string):Promise<void> {
    const client = database.getClient();
    const values = [gemeinde];

    for( const table of GEMEINDE_TABLES ) {
        await client.query({ text: `DELETE FROM ${table} WHERE gemeinde=$1`, values });
    }

    await client.query({
        text: `INSERT INTO kataster_tile_areas (fid, gemeinde, flur, flurstueck, flaeche, eigentuemer, artikel, typplain, typ, geom, done)
            SELECT a.fid, a.gemeinde, a.flur, a.nr, a.flaeche, a.eigentuemer, a.mutterrolle, a.typplain, a.typ, ST_Transform(a.the_geom,3857), ${doneFlur('a')}
            FROM kataster_areas_1826 a WHERE a.gemeinde=$1`,
        values
    });

    await colorOwners(gemeinde);

    await client.query({
        text: `INSERT INTO kataster_tile_merged (gemeinde, rid, flur, typ, geom, done)
            SELECT gemeinde, (row_number() OVER (ORDER BY flur, typ))::integer, flur, typ, geom, done
            FROM (SELECT gemeinde, flur, typ, bool_and(done) AS done, ST_Normalize(ST_Union(geom ORDER BY fid)) AS geom
                FROM kataster_tile_areas WHERE gemeinde=$1 GROUP BY gemeinde, flur, typ) m`,
        values
    });

    await client.query({
        text: `INSERT INTO kataster_tile_buildings (gemeinde, rid, flur, flurstueck, bezeichnung, typ, hnr, important, geom, done)
            SELECT b.gemeinde,
                (row_number() OVER (ORDER BY b.flur, b.nr COLLATE "C", b.typ COLLATE "C", b.bezeichnung COLLATE "C", b.hnr COLLATE "C", ${orderGeom('b')}))::integer,
                b.flur, b.nr, CASE WHEN btrim(b.bezeichnung) <> '' THEN b.bezeichnung ELSE NULLIF(btrim(b.typ), '') END, b.typ, b.hnr, COALESCE(btrim(b.bezeichnung) <> '', false), ST_Transform(b.the_geom,3857), ${doneFlur('b')}
            FROM kataster_gen_buildings b
            WHERE b.gemeinde=$1 AND b.yearfrom<=1825 AND b.yeartill>=1825`,
        values
    });

    await client.query({
        text: `INSERT INTO kataster_tile_strassen (gemeinde, rid, name, geom, done)
            SELECT s.gemeinde, (row_number() OVER (ORDER BY s.name COLLATE "C", ${orderGeom('s')}))::integer, s.name, ST_Transform(s.the_geom,3857), ${doneStrasse('s')}
            FROM kataster_gen_strassen s WHERE s.gemeinde=$1`,
        values
    });

    const bezeichnungSelect = (filter:string) => `SELECT b.gemeinde, (row_number() OVER (ORDER BY b.flur, b.name COLLATE "C", ${orderGeom('b')}))::integer, b.flur, b.name, b.typ, ST_Transform(b.the_geom,3857), ${doneFlur('b')}
            FROM kataster_gen_bezeichnungen b WHERE b.gemeinde=$1 AND ${filter}`;
    await client.query({
        text: `INSERT INTO kataster_tile_bezeichnungen (gemeinde, rid, flur, name, typ, geom, done) ${bezeichnungSelect('(b.typ IS NULL OR b.typ=0)')}`,
        values
    });
    await client.query({
        text: `INSERT INTO kataster_tile_orte (gemeinde, rid, flur, name, typ, geom, done) ${bezeichnungSelect('b.typ=1')}`,
        values
    });
}

async function rebuildKreis(kreis:string):Promise<void> {
    const client = database.getClient();
    await client.query({ text: `DELETE FROM kataster_tile_admin WHERE kreis=$1`, values: [kreis] });
    await client.query({
        text: `INSERT INTO kataster_tile_admin (kreis, id, type, name, geom)
            SELECT $1, a.id, a.type, a.name, ST_Normalize(ST_Transform(a.the_geom,3857))
            FROM kataster_gen_admin a
            JOIN kataster_metadata_gemeinden g ON g.id=a.id
            JOIN kataster_metadata_buergermeistereien b ON b.id=g.buergermeisterei
            WHERE a.type='gemeinde' AND b.kreis=$1
            UNION ALL
            SELECT $1, a.id, a.type, a.name, ST_Normalize(ST_Transform(a.the_geom,3857))
            FROM kataster_gen_admin a
            JOIN kataster_metadata_buergermeistereien b ON b.id=a.id
            WHERE a.type='buergermeisterei' AND b.kreis=$1
            UNION ALL
            SELECT $1, a.id, a.type, a.name, ST_Normalize(ST_Transform(a.the_geom,3857))
            FROM kataster_gen_admin a
            WHERE a.type='kreis' AND a.id=$1`,
        values: [kreis]
    });
}

export async function rebuildTileTables(gemeinde:gemeindeType.GemeindeId|null):Promise<void> {
    await ensureTileTables();
    const client = database.getClient();

    const gemeinden = gemeinde != null
        ? [gemeinde]
        : selectGemeindenForTiles(gemeindeType.GEMEINDEN);

    if( gemeinde == null ) {
        const ids = gemeinden.map(g => g.getId());
        for( const table of GEMEINDE_TABLES ) {
            await client.query({ text: `DELETE FROM ${table} WHERE gemeinde <> ALL($1::text[])`, values: [ids] });
        }
    }

    const skipped:string[] = [];
    for( const g of gemeinden ) {
        const id = g.getId();
        consola.start(`Erzeuge Tile-Tabellen für Gemeinde ${id}`);
        const missing = await countAreasWithoutFid(id);
        if( missing > 0 ) {
            const message = `Gemeinde ${id} hat ${missing} Parzellen ohne fid; bitte "genmap generate ${id}" ausführen`;
            if( gemeinde != null ) {
                throw new Error(message);
            }
            consola.warn(message);
            skipped.push(id);
            continue;
        }
        try {
            await rebuildGemeinde(id);
        }
        catch( e ) {
            consola.error(`Tile-Tabellen für Gemeinde ${id} unvollständig, bitte erneut ausführen`);
            throw e;
        }
    }

    const kreise = new Set<string>();
    if( gemeinde != null ) {
        kreise.add(gemeinde.getParent().getKreis().getId());
    }
    else {
        for( const k of gemeindeType.KREISE ) {
            if( k.isPartsDone() ) {
                kreise.add(k.getId());
            }
        }
        const existing = await client.query({ text: `SELECT DISTINCT kreis FROM kataster_tile_admin` });
        for( const row of existing.rows ) {
            kreise.add(row.kreis);
        }
    }
    for( const k of Array.from(kreise).sort() ) {
        await rebuildKreis(k);
    }

    for( const table of TILE_TABLES ) {
        await client.query({ text: `ANALYZE ${table}` });
    }
    if( skipped.length > 0 ) {
        consola.warn(`Tile-Tabellen unvollständig, ${skipped.length} Gemeinde(n) übersprungen (fid fehlt): ${skipped.join(', ')}`);
    }
    else {
        consola.success('Tile-Tabellen erzeugt');
    }
}
