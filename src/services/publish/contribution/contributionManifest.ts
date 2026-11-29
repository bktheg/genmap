import * as crypto from 'crypto';

export const CONTRIBUTION_FOLDER = 'out_kreise';
export const MANIFEST_FILE = 'manifest.json';

export interface GemeindeEntry {
    id:string;
    fidPrefix:number;
}

export interface TileHash {
    z:number;
    x:number;
    y:number;
    sha256:string;
}

export interface ContributionManifest {
    manifestVersion:number;
    kreis:string;
    genmapVersion:string;
    gemeinden:GemeindeEntry[];
    adminIds:string[];
    bbox:number[];
    tiles:{ [tile:string]:string };
}

export interface ManifestInput {
    kreis:string;
    genmapVersion:string;
    gemeinden:GemeindeEntry[];
    adminIds:string[];
    bbox:number[];
    tiles:TileHash[];
}

// An admin feature is identified by its type and its id; the same id may exist for different types.
export function adminKey(type:string, id:string):string {
    return `${type}:${id}`;
}

export function sha256Hex(bytes:Buffer):string {
    return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function checkKreisSelection(requested:string[], known:{ id:string, hasDoneData:boolean }[]):void {
    const problems:string[] = [];
    const knownIds = known.map(k => k.id).sort(compareCodeUnits);
    requested.forEach(id => {
        const entry = known.find(k => k.id === id);
        if( entry == null ) {
            problems.push(`Unbekannter Kreis "${id}". Bekannte Kreise: ${knownIds.join(', ')}`);
        }
        else if( !entry.hasDoneData ) {
            problems.push(`Kreis "${id}" hat keine fertigen Daten (keine Gemeinde mit fertiger Flur in den Tile-Tabellen); bitte "genmap generate" bzw. "genmap metadata" ausführen`);
        }
    });
    if( problems.length > 0 ) {
        throw new Error(problems.join('\n'));
    }
}

function compareCodeUnits(a:string, b:string):number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function compareTiles(a:TileHash, b:TileHash):number {
    return a.z - b.z || a.x - b.x || a.y - b.y;
}

export function buildManifest(input:ManifestInput):ContributionManifest {
    const tiles:{ [tile:string]:string } = {};
    input.tiles.slice().sort(compareTiles).forEach(t => {
        tiles[`${t.z}/${t.x}/${t.y}`] = t.sha256;
    });
    return {
        manifestVersion: 1,
        kreis: input.kreis,
        genmapVersion: input.genmapVersion,
        gemeinden: input.gemeinden.map(g => ({ id: g.id, fidPrefix: g.fidPrefix })).sort((a, b) => compareCodeUnits(a.id, b.id)),
        adminIds: input.adminIds.slice().sort(compareCodeUnits),
        bbox: input.bbox.slice(),
        tiles
    };
}

export function manifestText(m:ContributionManifest):string {
    return JSON.stringify(m, null, 4) + '\n';
}
