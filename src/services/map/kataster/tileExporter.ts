import pg from 'pg';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as database from '#utils/database';
import { renderTile, MISSING_TABLE_HINT } from '#kataster/tileRenderer';
import { LAYERS, MAX_ZOOM, buildTilejson } from '#kataster/tileLayers';
import { kreisPredicate } from '#kataster/tileQuery';
import { tileFilePath, childTiles, tilejsonText, roundBounds } from '#kataster/tileExportHelpers';
import { gzipTile, classifyTileSize } from '#utils/tileBytes';
import { consola } from 'consola';

export const WORLD_BOUNDS = [-180, -85.051129, 180, 85.051129];
const MAX_PRINTED_WARNINGS = 50;
const WORKERS = 4;

export interface TileSize {
    z:number;
    x:number;
    y:number;
    bytes:number;
}

export interface WrittenTile {
    z:number;
    x:number;
    y:number;
    sha256:string;
}

export interface TreeResult {
    tiles:number;
    perZoom:number[];
    warnings:TileSize[];
    failures:TileSize[];
    largest:TileSize;
    descendedEmpty:number;
    totalBytes:number;
    written:WrittenTile[];
}

export interface ExportResult {
    tiles:number;
    perZoom:number[];
    warnings:TileSize[];
    failures:TileSize[];
}

export async function tileDataBounds(kreis?:string|null):Promise<number[]> {
    let rows;
    try {
        const filtered = kreis != null;
        const result = await database.getClient().query({
            text: `SELECT ST_XMin(b) AS w, ST_YMin(b) AS s, ST_XMax(b) AS e, ST_YMax(b) AS n
                FROM (SELECT ST_Transform(ST_SetSRID(ST_Extent(geom)::geometry, 3857), 4326) AS b FROM kataster_tile_admin${filtered ? ' WHERE kreis = $1 AND done' : ''}) q`,
            values: filtered ? [kreis] : []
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
        if( kreis != null ) {
            throw new Error(`Keine Grenzen für den Kreis "${kreis}" in den Kachel-Tabellen gefunden; seine Ausdehnung ist unbekannt`);
        }
        consola.warn('Keine Grenzen in den Kachel-Tabellen gefunden, verwende Weltausdehnung für bounds');
        return WORLD_BOUNDS;
    }
    return roundBounds([row.w, row.s, row.e, row.n]);
}

export function isInside(parent:string, child:string):boolean {
    const rel = path.relative(parent, child);
    return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

export function checkOutDir(outDir:string, markerFile:string = 'tilejson.json'):void {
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
        if( fs.readdirSync(outDir).length > 0 && !fs.existsSync(path.join(outDir, markerFile)) ) {
            throw new Error(`Der Zielordner ${outDir} ist nicht leer und enthält keinen früheren Export (${markerFile} fehlt)`);
        }
    }
}

async function hasGeometry(client:pg.Client, z:number, x:number, y:number, kreis:string|null):Promise<boolean> {
    const parts = LAYERS.map(l => `SELECT 1 FROM ${l.table} t WHERE t.done AND t.geom && ST_TileEnvelope($1::int,$2::int,$3::int)${kreis != null ? ' AND ' + kreisPredicate(l, 't', 4) : ''}`);
    const result = await client.query({
        text: `SELECT EXISTS(${parts.join(' UNION ALL ')}) AS e`,
        values: kreis != null ? [z, x, y, kreis] : [z, x, y]
    });
    return result.rows[0].e === true;
}

const RETRYABLE = ['EPERM', 'EBUSY', 'EACCES'];

function sleepSync(ms:number):void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Sync clients (Dropbox, virus scanners) hold freshly written folders for a while on Windows.
export function removeFolder(dir:string):void {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}

function renameWithRetry(from:string, to:string):void {
    for( let attempt = 0; ; attempt++ ) {
        try {
            fs.renameSync(from, to);
            return;
        }
        catch( e ) {
            if( attempt >= 10 || RETRYABLE.indexOf(e.code) < 0 ) {
                throw e;
            }
            sleepSync(1000 * (attempt + 1));
        }
    }
}

export function removeFolderQuietly(dir:string):void {
    try {
        removeFolder(dir);
    }
    catch( e ) {
        consola.warn(`Der Ordner ${dir} konnte nicht gelöscht werden: ${e.message}`);
    }
}

export function kb(bytes:number):string {
    return (bytes / 1024).toFixed(1);
}

function sortBySize(list:TileSize[]):TileSize[] {
    return list.slice().sort((a, b) => b.bytes - a.bytes || a.z - b.z || a.x - b.x || a.y - b.y);
}

// Walks the quadtree from z0, writes every non-empty tile (gzip) below targetDir and returns what was written.
// With a Kreis only the features of that Kreis are rendered; results are evaluated in tile order, not completion order.
export async function renderTileTree(targetDir:string, kreis:string|null, logPrefix:string = ''):Promise<TreeResult> {
    const perZoom:number[] = [];
    const warnings:TileSize[] = [];
    const failures:TileSize[] = [];
    const written:WrittenTile[] = [];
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
                    const raw = await renderTile(t[0], t[1], t[2], kreis, client, true);
                    if( raw.length > 0 ) {
                        const gz = gzipTile(raw);
                        const file = path.join(targetDir, tileFilePath(t[0], t[1], t[2]));
                        fs.mkdirSync(path.dirname(file), { recursive: true });
                        fs.writeFileSync(file, gz);
                        results[i] = { gz, descend: true, emptyDescend: false };
                    }
                    else if( t[0] < MAX_ZOOM && await hasGeometry(client, t[0], t[1], t[2], kreis) ) {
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
                    written.push({ z: t[0], x: t[1], y: t[2], sha256: crypto.createHash('sha256').update(r.gz).digest('hex') });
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
            consola.info(`${logPrefix}z${z}: ${count} Kacheln`);
            level = next;
        }
    }
    finally {
        await database.closeWorkerClients();
    }
    return { tiles, perZoom, warnings, failures, largest, descendedEmpty, totalBytes, written };
}

export function swapFolder(newDir:string, outDir:string, what:string = 'Export'):void {
    const oldDir = outDir + '.old';
    let movedAside = false;
    try {
        if( !fs.existsSync(outDir) && fs.existsSync(oldDir) ) {
            // A previous swap failed after moving the last good folder aside: restore it before anything is deleted.
            renameWithRetry(oldDir, outDir);
            consola.warn(`Der vorherige ${what} wurde aus ${oldDir} wiederhergestellt`);
        }
        removeFolder(oldDir);
        if( fs.existsSync(outDir) ) {
            renameWithRetry(outDir, oldDir);
            movedAside = true;
        }
        renameWithRetry(newDir, outDir);
    }
    catch( e ) {
        if( movedAside && !fs.existsSync(outDir) ) {
            try {
                renameWithRetry(oldDir, outDir);
            }
            catch( restoreError ) {
                consola.error(`Der vorherige ${what} liegt noch in ${oldDir}`);
            }
        }
        throw new Error(`Der ${what} liegt vollständig in ${newDir}, konnte aber nicht nach ${outDir} verschoben werden (${e.message}); vermutlich hält ein Programm eine Datei offen`);
    }
    try {
        removeFolder(oldDir);
    }
    catch( e ) {
        consola.warn(`Der vorherige ${what} in ${oldDir} konnte nicht gelöscht werden: ${e.message}`);
    }
}

export async function exportTiles(outDir:string):Promise<ExportResult> {
    outDir = path.resolve(outDir);
    checkOutDir(outDir);
    const newDir = outDir + '.new';
    removeFolder(newDir);
    fs.mkdirSync(newDir, { recursive: true });

    const started = Date.now();
    let tree:TreeResult;
    try {
        tree = await renderTileTree(newDir, null);
        const bounds = await tileDataBounds();
        fs.writeFileSync(path.join(newDir, 'tilejson.json'), tilejsonText(buildTilejson('{{SERVER_URL}}', bounds)));
    }
    catch( e ) {
        removeFolderQuietly(newDir);
        throw e;
    }

    swapFolder(newDir, outDir);

    const { tiles, perZoom, warnings, failures, largest, descendedEmpty, totalBytes } = tree;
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

export function reportSizes(warnings:TileSize[], failures:TileSize[], prefix:string = ''):void {
    const sortedWarnings = sortBySize(warnings);
    sortedWarnings.slice(0, MAX_PRINTED_WARNINGS).forEach(w => {
        consola.warn(`${prefix}Kachel ${w.z}/${w.x}/${w.y}: ${kb(w.bytes)} KB gzip (Budget 200 KB)`);
    });
    if( sortedWarnings.length > MAX_PRINTED_WARNINGS ) {
        consola.warn(`${prefix}… und ${sortedWarnings.length - MAX_PRINTED_WARNINGS} weitere`);
    }
    sortBySize(failures).forEach(f => {
        consola.error(`${prefix}Kachel ${f.z}/${f.x}/${f.y}: ${kb(f.bytes)} KB gzip überschreitet das Maximum von 500 KB`);
    });
}
