export interface TileGemeinde {
    getId():string;
    isPartsDone():boolean;
}

/** Gemeinden that get tile tables in a full rebuild: only those with finished data, sorted by id. */
export function selectGemeindenForTiles<T extends TileGemeinde>(gemeinden:readonly T[]):T[] {
    return gemeinden
        .filter(g => g.isPartsDone())
        .sort((a, b) => a.getId() < b.getId() ? -1 : (a.getId() > b.getId() ? 1 : 0));
}
