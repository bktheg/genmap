export type FileState = 'new' | 'changed' | 'unchanged'

export interface MetadataPlan {
    new:string[]
    changed:string[]
    unchanged:string[]
}

const NAME_PATTERN = /^[A-Za-z0-9_.-]+\.json$/
// The file families `genmap metadata` writes; anything else in the folder is never published (bucket root keys).
const KNOWN_PATTERN = /^(?:(?:admin|allparzellen|bezeichnungen|eigentuemer)|(?:parzellen|mutterrollen|haeuserbuch)_[A-Za-z0-9_-]+)\.json$/
const LIST_LIMIT = 20

export const REMINDER = 'Hinweis: Die globalen Dateien (admin, allparzellen, bezeichnungen, eigentuemer) veröffentlicht vorerst nur eine Person, bis es Fragmente gibt (Epic 4).'

export function byCodeUnit(a:string, b:string):number {
    return a < b ? -1 : a > b ? 1 : 0
}

export function isPublishableName(name:string):boolean {
    return NAME_PATTERN.test(name) && name.indexOf('..') < 0 && name.charAt(0) !== '.' && KNOWN_PATTERN.test(name)
}

// Files directly in the folder with a valid name (sorted by code unit), plus the names of files that were skipped.
export function selectFiles(entries:{ name:string, isFile:boolean }[]):{ files:string[], skipped:string[] } {
    const files:string[] = []
    const skipped:string[] = []
    for( const entry of entries ) {
        if( !entry.isFile || !/\.json$/i.test(entry.name) ) {
            continue
        }
        if( isPublishableName(entry.name) ) {
            files.push(entry.name)
        }
        else {
            skipped.push(entry.name)
        }
    }
    return { files: files.sort(byCodeUnit), skipped: skipped.sort(byCodeUnit) }
}

// remote null: key does not exist. A remote object without sha256 (uploaded by the old script) counts as changed.
export function classify(local:{ sha256:string }, remote:{ sha256:string|null }|null):FileState {
    if( remote === null ) {
        return 'new'
    }
    return remote.sha256 !== null && remote.sha256 === local.sha256 ? 'unchanged' : 'changed'
}

export function changedPaths(plan:MetadataPlan):string[] {
    return plan.new.concat(plan.changed).map(key => '/' + key).sort(byCodeUnit)
}

export function formatPlan(plan:MetadataPlan, verbose:boolean):string[] {
    const lines:string[] = []
    lines.push('Metadaten-Dateien: neu: ' + plan.new.length + ', geändert: ' + plan.changed.length + ', unverändert: ' + plan.unchanged.length)
    const categories:[string, string[], boolean][] = [
        ['neu', plan.new, true],
        ['geändert', plan.changed, true],
        ['unverändert', plan.unchanged, true]
    ]
    categories.forEach(([label, keys, always]) => {
        if( !always && !verbose ) {
            return
        }
        const shown = verbose ? keys : keys.slice(0, LIST_LIMIT)
        shown.forEach(k => lines.push(label + ' ' + k))
        if( shown.length < keys.length ) {
            lines.push('… und ' + (keys.length - shown.length) + ' weitere (alle mit --verbose)')
        }
    })
    return lines
}
