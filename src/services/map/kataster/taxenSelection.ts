export interface TaxenEntryLike<K> {
    kulturart:K|null;
    flurbuchKulturart:string|null;
    fluren:{ matches(value:string):boolean }|null;
}

export interface TaxenSelection<E> {
    entry:E|null;
    skip:boolean;
}

export interface ParsedTaxenKulturart<K> {
    kulturart:K|null;
    flurbuchKulturart:string|null;
}

// The whole cell is tried first, since some Taxen-Kulturart aliases contain commas themselves.
export function parseTaxenKulturarten<K>(raw:string|null|undefined, mapTaxenKulturart:(value:string) => K|null):ParsedTaxenKulturart<K>[] {
    const trimmed = (raw ?? '').trim();
    if( !trimmed ) {
        return [];
    }
    const whole = mapTaxenKulturart(trimmed);
    if( whole != null ) {
        return [{ kulturart: whole, flurbuchKulturart: null }];
    }
    return trimmed.split(',')
        .map(p => p.trim())
        .filter(p => p.length > 0)
        .map(p => {
            const kulturart = mapTaxenKulturart(p);
            return kulturart != null ? { kulturart, flurbuchKulturart: null } : { kulturart: null, flurbuchKulturart: p };
        });
}

export function normalizeFlurbuchKulturart(kulturart:string|null|undefined):string {
    return (kulturart ?? '').trim().toLowerCase();
}

export function matchesFlur(entry:TaxenEntryLike<unknown>, flur:number):boolean {
    return !entry.fluren || entry.fluren.matches(`${flur}`);
}

export function findSpecificEntry<K, E extends TaxenEntryLike<K>>(entries:E[], flurbuchKulturart:string|null|undefined, flur:number):E|null {
    const normalized = normalizeFlurbuchKulturart(flurbuchKulturart);
    if( !normalized ) {
        return null;
    }
    return entries.find(e => e.flurbuchKulturart != null
        && normalizeFlurbuchKulturart(e.flurbuchKulturart) == normalized
        && matchesFlur(e, flur)) ?? null;
}

export function findGenericEntry<K, E extends TaxenEntryLike<K>>(entries:E[], kulturart:K, flur:number):E|null {
    return entries.find(e => e.flurbuchKulturart == null && e.kulturart == kulturart && matchesFlur(e, flur)) ?? null;
}

// A row restricted to the exact Flurbuch Kulturart wins; the mapping is only resolved (and may throw) when none matches.
export function selectEntry<K, E extends TaxenEntryLike<K>>(entries:E[], flurbuchKulturart:string|null|undefined, flur:number, resolveMapped:() => K|null):TaxenSelection<E> {
    const specific = findSpecificEntry<K, E>(entries, flurbuchKulturart, flur);
    if( specific ) {
        return { entry: specific, skip: false };
    }
    const mapped = resolveMapped();
    if( mapped == null ) {
        return { entry: null, skip: true };
    }
    return { entry: findGenericEntry<K, E>(entries, mapped, flur), skip: false };
}

export function findUnusedSpecificEntries<K, E extends TaxenEntryLike<K>>(entries:E[], used:Set<E>, checkedFluren:number[]):E[] {
    return entries.filter(e => e.flurbuchKulturart != null
        && !used.has(e)
        && checkedFluren.some(flur => matchesFlur(e, flur)));
}
