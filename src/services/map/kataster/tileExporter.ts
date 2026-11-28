import pg from 'pg';
import * as fs from 'fs';
import * as path from 'path';
import * as database from '#utils/database';
import { renderTile, MISSING_TABLE_HINT } from '#kataster/tileRenderer';
import { LAYERS, MAX_ZOOM, buildTilejson } from '#kataster/tileLayers';
import { gzipTile, tileFilePath, childTiles, classifyTileSize, tilejsonText, roundBounds } from '#kataster/tileExportHelpers';
import { consola } from 'consola';

const WORLD_BOUNDS = [-180, -85.051129, 180, 85.051129];
const MAX_PRINTED_WARNINGS = 50;
const WORKERS = 4;

export interface TileSize {
    z:number;
    x:number;
    y:number;
    bytes:number;
}

export interface ExportResult {
    tiles:number;
    perZoom:number[];
    warnings:TileSize[];
    failures:TileSize[];
}

export async function tileDataBounds():Promise<number[]> {
    let rows;
    try {
        const result = await database.getClient().query({
            text: `SELECT ST_XMin(b) AS w, ST_YMin(b) AS s, ST_XMax(b) AS e, ST_YMax(b) AS n
                FROM (SELECT ST_Transform(ST_SetSRID(ST_Extent(geom)::geometry, 3857), 4326) AS b FROM kataster_tile_admin) q`
        });
        rows = result.rows;
    }
    catch( e ) {
        if( e != null && e.code == '42P01' ) {
            throw new Error(MISSING_TABLE_HINT);
        }
        throw e;
    }
    const row = rows[0];
    if( row == null || row.w == null ) {
        consola.warn('Keine Grenzen in den Kachel-Tabellen gefunden, verwende Weltausdehnung für bounds');
        return WORLD_BOUNDS;
    }
    return roundBounds([row.w, row.s, row.e, row.n]);
}

function isInside(parent:string, child:string):boolean {
    const rel = path.relative(parent, child);
    return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function checkOutDir(outDir:string):void {
    if( !process.env.KATASTER_PATH ) {
        throw new Error('KATASTER_PATH ist nicht gesetzt');
    }
    const tilesets = path.resolve(process.env.KATASTER_PATH, 'tilesets');
    if( isInside(tilesets, outDir) ) {
        throw new Error(`Der Zielordner ${outDir} liegt in ${tilesets}; dieser Ordner wird vom Upload-Skript mit --delete synchronisiert und darf nicht beschrieben werden`);
    }
    if( isInside(outDir, tilesets) ) {
        throw new Error(`Der Zielordner ${outDir} enthält ${tilesets}; dieser Ordner würde beim Ersetzen des Exports gelöscht`);
    }
    if( fs.existsSync(outDir) ) {
        if( !fs.statSync(outDir).isDirectory() ) {
            throw new Error(`Der Zielordner ${outDir} ist kein Verzeichnis`);
        }
        if( fs.readdirSync(outDir).length > 0 && !fs.existsSync(path.join(outDir, 'tilejson.json')) ) {
            throw new Error(`Der Zielordner ${outDir} ist nicht leer und enthält keinen früheren Export (tilejson.json fehlt)`);
        }
    }
}

async function hasGeometry(client:pg.Client, z:number, x:number, y:number):Promise<boolean> {
    const parts = LAYERS.map(l => `SELECT 1 FROM ${l.table} WHERE done AND geom && ST_TileEnvelope($1::int,$2::int,$3::int)`);
    const result = await client.query({
        text: `SELECT EXISTS(${parts.join(' UNION ALL ')}) AS e`,
        values: [z, x, y]
    });
    return result.rows[0].e === true;
}

function kb(bytes:number):string {
    return (bytes / 1024).toFixed(1);
}

function sortBySize(list:TileSize[]):TileSize[] {
    return list.slice().sort((a, b) => b.bytes - a.bytes || a.z - b.z || a.x - b.x || a.y - b.y);
}

export async function exportTiles(outDir:string):Promise<ExportResult> {
    outDir = path.resolve(outDir);
    checkOutDir(outDir);
    const newDir = outDir + '.new';
    fs.rmSync(newDir, { recursive: true, force: true });
    fs.mkdirSync(newDir, { recursive: true });

    const started = Date.now();
    const perZoom:number[] = [];
    const warnings:TileSize[] = [];
    const failures:TileSize[] = [];
    let tiles = 0;
    let totalBytes = 0;
    let largest:TileSize = null;
    let descendedEmpty = 0;

    try {
        const clients = await database.getWorkerClients(WORKERS);
        let level:number[][] = [[0, 0, 0]];
        for( let z = 0; z <= MAX_ZOOM; z++ ) {
            const results:{ gz:Buffer, descend:boolean, emptyDescend:boolean }[] = new Array(level.length);
            let cursor = 0;
            let aborted = false;
            const settled = await Promise.allSettled(clients.map(async client => {
              try {
                while( cursor < level.length && !aborted ) {
                    const i = cursor++;
                    const t = level[i];
                    const raw = await renderTile(t[0], t[1], t[2], null, client, true);
                    if( raw.length > 0 ) {
                        const gz = gzipTile(raw);
                        const file = path.join(newDir, tileFilePath(t[0], t[1], t[2]));
                        fs.mkdirSync(path.dirname(file), { recursive: true });
                        fs.writeFileSync(file, gz);
                        results[i] = { gz, descend: true, emptyDescend: false };
                    }
                    else if( t[0] < MAX_ZOOM && await hasGeometry(client, t[0], t[1], t[2]) ) {
                        results[i] = { gz: null, descend: true, emptyDescend: true };
                    }
                    else {
                        results[i] = { gz: null, descend: false, emptyDescend: false };
                    }
                }
              }
              catch( e ) {
                aborted = true;
                throw e;
              }
            }));
            const rejected = settled.find(s => s.status == 'rejected') as PromiseRejectedResult;
            if( rejected != null ) {
                throw rejected.reason;
            }
            const next:number[][] = [];
            let count = 0;
            results.forEach((r, i) => {
                const t = level[i];
                if( r.gz != null ) {
                    count++;
                    totalBytes += r.gz.length;
                    const size:TileSize = { z: t[0], x: t[1], y: t[2], bytes: r.gz.length };
                    if( largest == null || size.bytes > largest.bytes ) {
                        largest = size;
                    }
                    const cls = classifyTileSize(r.gz.length);
                    if( cls == 'warn' ) {
                        warnings.push(size);
                    }
                    else if( cls == 'fail' ) {
                        failures.push(size);
                    }
                }
                if( r.emptyDescend ) {
                    descendedEmpty++;
                }
                if( r.descend ) {
                    childTiles(t[0], t[1], t[2], MAX_ZOOM).forEach(c => next.push(c));
                }
            });
            perZoom.push(count);
            tiles += count;
            consola.info(`z${z}: ${count} Kacheln`);
            level = next;
        }
        const bounds = await tileDataBounds();
        fs.writeFileSync(path.join(newDir, 'tilejson.json'), tilejsonText(buildTilejson('{{SERVER_URL}}', bounds)));
    }
    catch( e ) {
        fs.rmSync(newDir, { recursive: true, force: true });
        throw e;
    }
    finally {
        await database.closeWorkerClients();
    }

    const oldDir = outDir + '.old';
    let movedAside = false;
    try {
        fs.rmSync(oldDir, { recursive: true, force: true });
        if( fs.existsSync(outDir) ) {
            fs.renameSync(outDir, oldDir);
            movedAside = true;
        }
        fs.renameSync(newDir, outDir);
    }
    catch( e ) {
        if( movedAside && !fs.existsSync(outDir) ) {
            try {
                fs.renameSync(oldDir, outDir);
            }
            catch( restoreError ) {
                consola.error(`Der vorherige Export liegt noch in ${oldDir}`);
            }
        }
        throw new Error(`Der Export liegt vollständig in ${newDir}, konnte aber nicht nach ${outDir} verschoben werden (${e.message}); vermutlich hält ein Programm eine Datei offen`);
    }
    try {
        fs.rmSync(oldDir, { recursive: true, force: true });
    }
    catch( e ) {
        consola.warn(`Der vorherige Export in ${oldDir} konnte nicht gelöscht werden: ${e.message}`);
    }

    reportSizes(warnings, failures);
    const seconds = Math.round((Date.now() - started) / 1000);
    perZoom.forEach((n, z) => consola.info(`z${z}: ${n} Kacheln`));
    consola.info(`Kacheln gesamt: ${tiles}, ${(totalBytes / 1024 / 1024).toFixed(1)} MB gzip, ${descendedEmpty} leere Kacheln mit tieferen Daten, ${seconds} s`);
    if( largest != null ) {
        consola.info(`Größte Kachel: ${largest.z}/${largest.x}/${largest.y} mit ${kb(largest.bytes)} KB`);
    }
    consola.info(`Warnungen: ${warnings.length}, Fehler: ${failures.length}`);
    if( failures.length == 0 ) {
        consola.success(`Export nach ${outDir} geschrieben`);
    }
    return { tiles, perZoom, warnings, failures };
}

function reportSizes(warnings:TileSize[], failures:TileSize[]):void {
    const sortedWarnings = sortBySize(warnings);
    sortedWarnings.slice(0, MAX_PRINTED_WARNINGS).forEach(w => {
        consola.warn(`Kachel ${w.z}/${w.x}/${w.y}: ${kb(w.bytes)} KB gzip (Budget 200 KB)`);
    });
    if( sortedWarnings.length > MAX_PRINTED_WARNINGS ) {
        consola.warn(`… und ${sortedWarnings.length - MAX_PRINTED_WARNINGS} weitere`);
    }
    sortBySize(failures).forEach(f => {
        consola.error(`Kachel ${f.z}/${f.x}/${f.y}: ${kb(f.bytes)} KB gzip überschreitet das Maximum von 500 KB`);
    });
}
