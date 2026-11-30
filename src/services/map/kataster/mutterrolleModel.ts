import * as gemeindeType from '#kataster/gemeindeType'
import type * as parzellenReader from '#kataster/parzellenReader'

export class MutterrolleParzelle {
    constructor(
        public flurNr:number,
        public parzelle:string,
        public lage:string,
        public kulturart:string,
        public flaeche:string,
        public klasse:string,
        public reinertrag:string,
        public location:number[]) {}
}

export class MutterrolleSubArea {
    constructor(
        public flurNr:number,
        public parzelle:string,
        public lage:string,
        public kulturart:string,
        public flaeche:string,
        public klasse:string,
        public reinertrag:string,
        public location:number[]) {}
}

export class Mutterrolle {
    public rows:MutterrolleParzelle[] = []
    public subareas:MutterrolleSubArea[] = []

    constructor(public artikelNr:string, public name:string, public gemeinde:gemeindeType.GemeindeId) {}
}

/**
 * Hängt die Unterflächen (z.B. Häuser mit abweichendem Eigentümer) an die Mutterrollen ihrer Eigentümer.
 * Eigentümer, die nur Unterflächen besitzen, werden als Mutterrolle ohne Parzellen angelegt.
 */
export function addSubareas(
        mutterrollen:Map<string,Mutterrolle>,
        gemeinde:gemeindeType.GemeindeId,
        parzellen:Iterable<{flur:number, nr:string, subareas:parzellenReader.SubArea[]}>,
        lageOf:(flur:number, nr:string)=>string,
        locationOf:(flur:number, nr:string)=>number[],
        masterName?:(mutterrolle:string)=>string):void {
    for( const p of parzellen ) {
        for( const sa of p.subareas ) {
            if( !sa.mutterrolle ) {
                continue;
            }
            if( !mutterrollen.has(sa.mutterrolle) ) {
                mutterrollen.set(sa.mutterrolle, new Mutterrolle(sa.mutterrolle, masterName?.(sa.mutterrolle) || sa.eigentuemer, gemeinde));
            }
            mutterrollen.get(sa.mutterrolle).subareas.push(
                new MutterrolleSubArea(p.flur, p.nr, lageOf(p.flur, p.nr), sa.typPlain, sa.flaeche, sa.klasse, sa.reinertrag, locationOf(p.flur, p.nr))
            );
        }
    }
}

/**
 * Ergänzt die Eigentümerliste um Mutterrollen, die nur über Unterflächen bekannt sind.
 */
export function mergeEigentuemer(eigentuemer:Mutterrolle[], mutterrollen:Mutterrolle[]):Mutterrolle[] {
    const known = new Set(eigentuemer.map(e => e.gemeinde.getId()+"-"+e.artikelNr));
    const result = [...eigentuemer];
    for( const m of mutterrollen ) {
        const key = m.gemeinde.getId()+"-"+m.artikelNr;
        if( !known.has(key) ) {
            known.add(key);
            result.push(new Mutterrolle(m.artikelNr, m.name, m.gemeinde));
        }
    }
    return result.sort((a,b) => a.gemeinde.getId().localeCompare(b.gemeinde.getId()) || (a.name||'').localeCompare(b.name||'') || a.artikelNr.localeCompare(b.artikelNr));
}