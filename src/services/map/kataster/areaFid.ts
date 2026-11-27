import * as crypto from 'crypto';

export const AREA_FID_SEQUENCE_BITS = 20;
export const SEQUENCE_RANGE = 1048576; // 2^20
export const MAX_AREAS_PER_GEMEINDE = SEQUENCE_RANGE - 1;

/**
 * Präfix einer Gemeinde: die ersten 33 Bit von SHA-256 über die UTF-8-Bytes der Gemeinde-ID.
 * Ohne BigInt gerechnet (Ziel es2017): 40 Bit passen exakt in ein double, 7 Bit werden abgeschnitten.
 */
export function gemeindePrefix(gemeindeId:string):number {
    const digest = crypto.createHash('sha256').update(gemeindeId, 'utf8').digest();
    const v = digest[0] * 4294967296 + digest[1] * 16777216 + digest[2] * 65536 + digest[3] * 256 + digest[4];
    return Math.floor(v / 128);
}

export function areaFid(prefix:number, n:number):number {
    if( !Number.isInteger(n) || n < 1 || n > MAX_AREAS_PER_GEMEINDE ) {
        throw new Error(`Laufende Nummer ${n} außerhalb des gültigen Bereichs 1..${MAX_AREAS_PER_GEMEINDE}`);
    }
    return prefix * SEQUENCE_RANGE + n;
}

export function findPrefixClashes(ids:string[], prefixFn:(id:string)=>number = gemeindePrefix):{prefix:number, ids:string[]}[] {
    const byPrefix = new Map<number,string[]>();
    for( const id of new Set(ids) ) {
        const p = prefixFn(id);
        const list = byPrefix.get(p);
        if( list ) {
            list.push(id);
        }
        else {
            byPrefix.set(p, [id]);
        }
    }
    const result:{prefix:number, ids:string[]}[] = [];
    for( const [prefix, list] of byPrefix ) {
        if( list.length >= 2 ) {
            result.push({prefix, ids: list});
        }
    }
    return result;
}
