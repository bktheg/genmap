export interface AreaKeyRow {
    gemeinde:string;
    flur:number;
    nr:string|null;
    typ:number;
    yearFrom:number;
    yearTill:number;
    fortschreibung:string|null;
    geometryHash:string;
}

export interface DuplicateAreaGroup {
    gemeinde:string;
    flur:number;
    nr:string;
    typ:number;
    yearFrom:number;
    yearTill:number;
    fortschreibung:string;
    copies:number;
}

interface InternalGroup extends DuplicateAreaGroup {
    geometryHash:string;
}

const SEP = '\u0000';

function cmp<T extends string|number>(a:T, b:T):number {
    return a < b ? -1 : (a > b ? 1 : 0);
}

/**
 * Findet Flächen mit identischem Schlüssel (gemeinde, flur, nr, typ, Jahre, fortschreibung) UND identischer Geometrie.
 * Die Reihenfolge der Ausgabe ist unabhängig von der Eingabe (Code-Unit-Vergleich, keine Locale).
 */
export function findDuplicateAreas(rows:AreaKeyRow[]):DuplicateAreaGroup[] {
    const groups = new Map<string, InternalGroup>();
    for( const r of rows ) {
        const nr = r.nr == null ? '' : r.nr;
        const fortschreibung = r.fortschreibung == null ? '' : r.fortschreibung;
        const key = [r.gemeinde, r.flur, nr, r.typ, r.yearFrom, r.yearTill, fortschreibung, r.geometryHash].join(SEP);
        const g = groups.get(key);
        if( g ) {
            g.copies++;
        }
        else {
            groups.set(key, {gemeinde: r.gemeinde, flur: r.flur, nr, typ: r.typ, yearFrom: r.yearFrom, yearTill: r.yearTill, fortschreibung, copies: 1, geometryHash: r.geometryHash});
        }
    }

    const duplicates:InternalGroup[] = [];
    for( const g of groups.values() ) {
        if( g.copies >= 2 ) {
            duplicates.push(g);
        }
    }
    duplicates.sort((a, b) => cmp(a.gemeinde, b.gemeinde) || cmp(a.flur, b.flur) || cmp(a.nr, b.nr) || cmp(a.typ, b.typ)
        || cmp(a.yearFrom, b.yearFrom) || cmp(a.yearTill, b.yearTill) || cmp(a.fortschreibung, b.fortschreibung)
        || cmp(a.geometryHash, b.geometryHash));

    return duplicates.map(g => ({gemeinde: g.gemeinde, flur: g.flur, nr: g.nr, typ: g.typ, yearFrom: g.yearFrom, yearTill: g.yearTill, fortschreibung: g.fortschreibung, copies: g.copies}));
}
