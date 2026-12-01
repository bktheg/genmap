// Pure functions, no imports: the .cjs specs cannot load '#' aliases.

export interface RunTile {
    before:string|null
    after:string|null
}

export interface RunInfo {
    run:string
    kreise:string[]
    tiles:{ [tile:string]:RunTile }
}

// restore: write the backup back; delete: the tile did not exist before the run; already: the public tile is in the pre-run state;
// skip-changed: the public tile no longer equals what the run wrote; error-no-backup: before is set but no backup file exists.
export type RestoreAction = 'restore' | 'delete' | 'already' | 'skip-changed' | 'error-no-backup'

export interface RestoreItem {
    tile:string
    action:RestoreAction
    // true if the tile was changed since the run and is overwritten only because of --force
    forced:boolean
}

const RUN_NAME = /^[0-9]{8}-[0-9]{6}(-[0-9]+)?$/
const HASH = /^[0-9a-f]{64}$/
const TILE_NAME = /^\d+\/\d+\/\d+$/

// The run argument is a folder name below out_backup, never a path.
export function validRunName(name:string):boolean {
    return typeof name === 'string' && RUN_NAME.test(name)
}

function has(obj:object, key:string):boolean {
    return Object.prototype.hasOwnProperty.call(obj, key)
}

// Validates the run.json written by publishRun. source names the file in error messages.
export function parseRunInfo(text:string, source:string):RunInfo {
    let data:any
    try {
        data = JSON.parse(text)
    }
    catch( e ) {
        throw new Error('Die Datei ' + source + ' ist kein gültiges JSON.')
    }
    if( data === null || typeof data !== 'object' || Array.isArray(data) ) {
        throw new Error('Die Datei ' + source + ' hat kein gültiges Format (Objekt erwartet).')
    }
    if( typeof data.run !== 'string' ) {
        throw new Error('Die Datei ' + source + ' ist fehlerhaft: "run" fehlt oder ist kein Text.')
    }
    if( !Array.isArray(data.kreise) || !data.kreise.every((k:any) => typeof k === 'string') ) {
        throw new Error('Die Datei ' + source + ' ist fehlerhaft: "kreise" fehlt oder ist keine Liste von Texten.')
    }
    if( data.tiles === null || typeof data.tiles !== 'object' || Array.isArray(data.tiles) ) {
        throw new Error('Die Datei ' + source + ' ist fehlerhaft: "tiles" fehlt oder ist kein Objekt.')
    }
    for( const tile of Object.keys(data.tiles) ) {
        if( !TILE_NAME.test(tile) ) {
            throw new Error('Die Datei ' + source + ' ist fehlerhaft: ungültiger Kachelname "' + tile + '".')
        }
        const entry = data.tiles[tile]
        if( entry === null || typeof entry !== 'object' || !has(entry, 'before') || !has(entry, 'after') ) {
            throw new Error('Die Datei ' + source + ' ist fehlerhaft: Kachel "' + tile + '" braucht "before" und "after".')
        }
        for( const field of ['before', 'after'] ) {
            if( entry[field] !== null && (typeof entry[field] !== 'string' || !HASH.test(entry[field])) ) {
                throw new Error('Die Datei ' + source + ' ist fehlerhaft: ungültiger Hash "' + field + '" für Kachel "' + tile + '".')
            }
        }
        if( entry.before === null && entry.after === null ) {
            throw new Error('Die Datei ' + source + ' ist fehlerhaft: Kachel "' + tile + '" hat weder "before" noch "after".')
        }
    }
    return data as RunInfo
}

// current: sha256 of the stored bytes of the public tile now, null if the tile does not exist (a tile without entry counts as missing).
// backups: tile -> true if a backup file exists (only needed for tiles with before != null).
export function planRestore(info:RunInfo, current:{ [tile:string]:string|null }, backups:{ [tile:string]:boolean }, force:boolean, byTile:(a:string, b:string) => number):RestoreItem[] {
    return Object.keys(info.tiles).sort(byTile).map(tile => {
        const entry = info.tiles[tile]
        const now = has(current, tile) ? current[tile] : null
        if( entry.before !== null && !(has(backups, tile) && backups[tile]) ) {
            return { tile, action: 'error-no-backup' as RestoreAction, forced: false }
        }
        const alreadyRestored = entry.before === null ? now === null : now === entry.before
        if( alreadyRestored ) {
            return { tile, action: 'already' as RestoreAction, forced: false }
        }
        const unchangedSinceRun = now === entry.after
        if( !unchangedSinceRun && !force ) {
            return { tile, action: 'skip-changed' as RestoreAction, forced: false }
        }
        const action:RestoreAction = entry.before === null ? 'delete' : 'restore'
        return { tile, action, forced: !unchangedSinceRun }
    })
}

const MAX_LISTED = 20

function capped(items:string[]):string[] {
    const lines = items.slice(0, MAX_LISTED).map(s => '    ' + s)
    if( items.length > MAX_LISTED ) {
        lines.push('    … und ' + (items.length - MAX_LISTED) + ' weitere')
    }
    return lines
}

// The plan that is shown before anything is written (and by --dry-run).
export function formatPlan(info:RunInfo, items:RestoreItem[]):string[] {
    const of = (action:RestoreAction) => items.filter(i => i.action === action)
    const restore = of('restore')
    const del = of('delete')
    const already = of('already')
    const skipped = of('skip-changed')
    const lines:string[] = []
    lines.push('Lauf ' + info.run + ' (Kreise: ' + (info.kreise.length > 0 ? info.kreise.join(', ') : 'keine') + '): ' + items.length + ' Kacheln')
    lines.push('  ' + restore.length + ' Kacheln werden aus der Sicherung zurückgeschrieben')
    if( restore.length > 0 ) {
        capped(restore.map(i => i.tile + (i.forced ? ' (überschrieben, obwohl seit dem Lauf verändert)' : ''))).forEach(l => lines.push(l))
    }
    lines.push('  ' + del.length + ' Kacheln werden gelöscht (sie gab es vor dem Lauf nicht)')
    if( del.length > 0 ) {
        capped(del.map(i => i.tile + (i.forced ? ' (überschrieben, obwohl seit dem Lauf verändert)' : ''))).forEach(l => lines.push(l))
    }
    lines.push('  ' + already.length + ' Kacheln sind bereits im Zustand vor dem Lauf')
    lines.push('  ' + skipped.length + ' Kacheln werden übersprungen, weil sie seit dem Lauf verändert wurden (mit --force überschreiben)')
    if( skipped.length > 0 ) {
        capped(skipped.map(i => i.tile)).forEach(l => lines.push(l))
    }
    return lines
}

export interface RestoreOutcome {
    restored:string[]
    deleted:string[]
    already:string[]
    skipped:{ tile:string, reason:string }[]
    failed:{ tile:string, reason:string }[]
}

// What was done, ending with the hint that restore does not repair the manifests.
export function formatOutcome(info:RunInfo, outcome:RestoreOutcome, cacheSeconds:number):string[] {
    const lines:string[] = []
    lines.push('Zurückgeschrieben: ' + outcome.restored.length + ', gelöscht: ' + outcome.deleted.length + ', bereits im Zustand vor dem Lauf: ' + outcome.already.length + ', übersprungen: ' + outcome.skipped.length + ', fehlgeschlagen: ' + outcome.failed.length)
    if( outcome.skipped.length > 0 ) {
        lines.push('Übersprungen:')
        capped(outcome.skipped.map(s => s.tile + ': ' + s.reason)).forEach(l => lines.push(l))
    }
    if( outcome.failed.length > 0 ) {
        lines.push('Fehlgeschlagen:')
        capped(outcome.failed.map(s => s.tile + ': ' + s.reason)).forEach(l => lines.push(l))
    }
    const kreise = info.kreise.length > 0 ? info.kreise.join(', ') : 'des Laufs'
    lines.push('Die Manifeste der Kreise ' + kreise + ' wurden nicht verändert und enthalten noch die Prüfsummen des zurückgenommenen Laufs. Ein einfaches "genmap publish" meldet diese Kacheln deshalb als unverändert. Nach der Behebung der Ursache bitte "genmap publish-prepare" und danach "genmap publish" für diese Kreise erneut ausführen.')
    lines.push('Die Auslieferung kann die alten Kacheln noch bis zu ' + cacheSeconds + ' Sekunden aus dem Zwischenspeicher liefern, Kacheln werden nicht aufgefrischt.')
    return lines
}
