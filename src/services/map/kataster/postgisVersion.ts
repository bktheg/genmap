export const MIN_POSTGIS_VERSION = '3.0';

export function parsePostgisVersion(raw:string):number[] {
    const match = typeof raw === 'string' ? /^\s*(\d+)\.(\d+)(?:\.(\d+))?/.exec(raw) : null;
    if( match == null ) {
        throw new Error(`Ungültige PostGIS-Version "${raw}"`);
    }
    return [parseInt(match[1], 10), parseInt(match[2], 10), match[3] == null ? 0 : parseInt(match[3], 10)];
}

export function assertPostgisVersion(raw:string, min:string = MIN_POSTGIS_VERSION):void {
    const found = parsePostgisVersion(raw);
    const required = parsePostgisVersion(min);
    for( let i = 0; i < 3; i++ ) {
        if( found[i] > required[i] ) {
            return;
        }
        if( found[i] < required[i] ) {
            throw new Error(`PostGIS ${raw} ist zu alt: erforderlich ist PostGIS ${min} oder neuer (ST_TileEnvelope, ST_AsMVT)`);
        }
    }
}
