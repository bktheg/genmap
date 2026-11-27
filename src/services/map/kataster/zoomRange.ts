export const DEFAULT_AREAS_MIN_ZOOM = 13;
export const DEFAULT_MERGED_MAX_ZOOM = 14;
export const MIN_ZOOM = 0;
export const MAX_ZOOM = 16;

export function parseZoom(raw:string|null|undefined, defaultValue:number, gemeindeId:string, column:string):number {
    if( raw == null ) {
        return defaultValue;
    }
    const trimmed = raw.trim();
    if( trimmed == '' ) {
        return defaultValue;
    }
    if( /^\d+$/.test(trimmed) ) {
        const value = parseInt(trimmed, 10);
        if( value >= MIN_ZOOM && value <= MAX_ZOOM ) {
            return value;
        }
    }
    throw new Error(`Ungültiger Wert "${raw}" in Spalte ${column} der Gemeinde ${gemeindeId}: erwartet wird eine ganze Zahl von ${MIN_ZOOM} bis ${MAX_ZOOM}`);
}
