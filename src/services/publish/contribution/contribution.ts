import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import * as database from '#utils/database';
import * as tileExporter from '#kataster/tileExporter';
import { MISSING_TABLE_HINT } from '#kataster/tileRenderer';
import { LAYERS } from '#kataster/tileLayers';
import { kreisPredicate } from '#kataster/tileQuery';
import * as gemeindeType from '#kataster/gemeindeType';
import * as areaFid from '#kataster/areaFid';
import * as manifestModule from '#services/publish/contribution/contributionManifest';
import { consola } from 'consola';

const CONTRIBUTION_FOLDER = manifestModule.CONTRIBUTION_FOLDER;
const MANIFEST_FILE = manifestModule.MANIFEST_FILE;

export interface ContributionResult {
    failures:{ kreis:string, tile:tileExporter.TileSize }[];
}

const GEMEINDE_LAYERS = LAYERS.filter(l => l.scope == 'gemeinde');

function genmapVersion():string {
    let dir = path.dirname(fileURLToPath(import.meta.url));
    for( let i = 0; i < 8; i++ ) {
        const file = path.join(dir, 'package.json');
        if( fs.existsSync(file) ) {
            const version = JSON.parse(fs.readFileSync(file, 'utf8')).version;
            if( typeof version === 'string' && version.length > 0 ) {
                return version;
            }
        }
        dir = path.dirname(dir);
    }
    throw new Error('Die genmap-Version konnte nicht aus der package.json gelesen werden');
}

async function query(text:string, values:any[] = []):Promise<any[]> {
    try {
        return (await database.getClient().query({ text, values })).rows;
    }
    catch( e ) {
        if( e != null && e.code == '42P01' ) {
            throw new Error(MISSING_TABLE_HINT);
        }
        throw e;
    }
}

async function kreiseWithDoneData():Promise<Set<string>> {
    const parts = GEMEINDE_LAYERS.map(l => `SELECT b.kreis FROM ${l.table} t JOIN kataster_metadata_gemeinden g ON g.id = t.gemeinde JOIN kataster_metadata_buergermeistereien b ON b.id = g.buergermeisterei WHERE t.done`);
    const rows = await query(`SELECT DISTINCT kreis FROM (${parts.join(' UNION ALL ')}) q`);
    return new Set<string>(rows.map(r => r.kreis));
}

async function gemeindenOfKreis(kreis:string):Promise<manifestModule.GemeindeEntry[]> {
    const parts = GEMEINDE_LAYERS.map(l => `SELECT t.gemeinde FROM ${l.table} t WHERE t.done AND ${kreisPredicate(l, 't', 1)}`);
    const rows = await query(`SELECT DISTINCT gemeinde FROM (${parts.join(' UNION ALL ')}) q`, [kreis]);
    return rows.map(r => ({ id: r.gemeinde as string, fidPrefix: areaFid.gemeindePrefix(r.gemeinde) }));
}

async function adminOfKreis(kreis:string):Promise<{ id:string, type:string }[]> {
    return (await query('SELECT id, type FROM kataster_tile_admin WHERE kreis = $1 AND done', [kreis])).map(r => ({ id: r.id as string, type: r.type as string }));
}

async function buildKreisManifest(kreis:string, version:string, written:tileExporter.WrittenTile[]):Promise<manifestModule.ContributionManifest> {
    const gemeinden = await gemeindenOfKreis(kreis);
    const clashes = areaFid.findPrefixClashes(gemeinden.map(g => g.id));
    if( clashes.length > 0 ) {
        throw new Error(`Kreis "${kreis}": Gemeinden mit gleichem fid-Präfix: ${clashes.map(c => c.ids.join(' und ')).join('; ')}; die fid wären nicht eindeutig. Bitte den Betreuer informieren.`);
    }

    const admin = await adminOfKreis(kreis);
    const seen = new Set<string>();
    admin.forEach(a => {
        const key = manifestModule.adminKey(a.type, a.id);
        if( seen.has(key) ) {
            throw new Error(`Kreis "${kreis}": die Grenze "${key}" kommt mehrfach vor; die Zuordnung wäre nicht eindeutig. Bitte den Betreuer informieren.`);
        }
        seen.add(key);
    });
    const gemeindeIds = new Set<string>(gemeinden.map(g => g.id));
    const withoutFeatures = admin.filter(a => a.type == 'gemeinde' && !gemeindeIds.has(a.id)).map(a => a.id).sort();
    if( withoutFeatures.length > 0 ) {
        consola.warn(`Kreis ${kreis}: Gemeinden mit Grenze, aber ohne fertige Daten in den Kacheln: ${withoutFeatures.join(', ')}`);
    }

    return manifestModule.buildManifest({
        kreis,
        genmapVersion: version,
        gemeinden,
        adminIds: admin.map(a => manifestModule.adminKey(a.type, a.id)),
        bbox: await tileExporter.tileDataBounds(kreis),
        tiles: written
    });
}

export async function prepareContributions(kreise:string[], baseDir:string = null):Promise<ContributionResult> {
    if( !process.env.KATASTER_PATH ) {
        throw new Error('KATASTER_PATH ist nicht gesetzt');
    }
    baseDir = path.resolve(baseDir ?? path.join(process.env.KATASTER_PATH, CONTRIBUTION_FOLDER));
    const requested = kreise.filter((k, i) => kreise.indexOf(k) === i);

    const version = genmapVersion();
    const done = await kreiseWithDoneData();
    manifestModule.checkKreisSelection(requested, gemeindeType.KREISE.map(k => ({ id: k.getId(), hasDoneData: done.has(k.getId()) })));

    const targets = requested.map(kreis => {
        const dir = path.resolve(baseDir, kreis);
        if( !tileExporter.isInside(baseDir, dir) ) {
            throw new Error(`Der Ordner für den Kreis "${kreis}" liegt nicht in ${baseDir}`);
        }
        tileExporter.checkOutDir(dir, MANIFEST_FILE);
        return { kreis, dir };
    });
    // Fail before the expensive rendering if a Kreis has no (done) admin boundaries, i.e. no bounding box.
    for( const target of targets ) {
        await tileExporter.tileDataBounds(target.kreis);
    }

    const results:{ kreis:string, tree:tileExporter.TreeResult, manifest:manifestModule.ContributionManifest, seconds:number }[] = [];
    let error:any = null;
    for( const target of targets ) {
        const started = Date.now();
        const newDir = target.dir + '.new';
        try {
            tileExporter.removeFolder(newDir);
            fs.mkdirSync(newDir, { recursive: true });
            let tree:tileExporter.TreeResult;
            let manifest:manifestModule.ContributionManifest;
            try {
                consola.start(`Kreis ${target.kreis}: erzeuge Kacheln`);
                tree = await tileExporter.renderTileTree(newDir, target.kreis, `Kreis ${target.kreis}: `);
                manifest = await buildKreisManifest(target.kreis, version, tree.written);
                fs.writeFileSync(path.join(newDir, MANIFEST_FILE), manifestModule.manifestText(manifest));
            }
            catch( e ) {
                tileExporter.removeFolderQuietly(newDir);
                throw e;
            }
            tileExporter.swapFolder(newDir, target.dir, 'Beitrag');
            results.push({ kreis: target.kreis, tree, manifest, seconds: Math.round((Date.now() - started) / 1000) });
        }
        catch( e ) {
            error = e;
            consola.error(`Kreis ${target.kreis}: abgebrochen: ${e.message}`);
            break;
        }
    }

    const failures:{ kreis:string, tile:tileExporter.TileSize }[] = [];
    results.forEach(r => {
        const t = r.tree;
        tileExporter.reportSizes(t.warnings, [], `Kreis ${r.kreis}: `);
        t.perZoom.forEach((n, z) => consola.info(`Kreis ${r.kreis}: z${z}: ${n} Kacheln`));
        consola.info(`Kreis ${r.kreis}: Kacheln gesamt: ${t.tiles}, ${(t.totalBytes / 1024 / 1024).toFixed(1)} MB gzip, ${r.manifest.gemeinden.length} Gemeinden, ${r.seconds} s`);
        if( t.largest != null ) {
            consola.info(`Kreis ${r.kreis}: Größte Kachel: ${t.largest.z}/${t.largest.x}/${t.largest.y} mit ${tileExporter.kb(t.largest.bytes)} KB`);
        }
        consola.info(`Kreis ${r.kreis}: Warnungen: ${t.warnings.length}, Fehler: ${t.failures.length}`);
        t.failures.forEach(f => failures.push({ kreis: r.kreis, tile: f }));
    });
    results.forEach(r => tileExporter.reportSizes([], r.tree.failures, `Kreis ${r.kreis}: `));
    if( error != null ) {
        const done = results.map(r => r.kreis);
        const open = targets.map(t => t.kreis).filter(k => !done.includes(k));
        consola.error(`Lauf abgebrochen. Bereits geschrieben: ${done.length > 0 ? done.join(', ') : 'keiner'}; nicht geschrieben (alter Stand bleibt): ${open.join(', ')}`);
        throw error;
    }
    if( failures.length == 0 ) {
        consola.success(`Beitrag nach ${baseDir} geschrieben`);
    }
    else {
        consola.warn(`Beitrag nach ${baseDir} trotz ${failures.length} Kacheln über dem Maximum geschrieben (Exit-Code 1); bitte prüfen, bevor er veröffentlicht wird`);
    }
    return { failures };
}
