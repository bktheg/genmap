import * as metadataPlan from '#services/publish/merge/metadataPlan'

// Pure planning of the fragment upload of one Kreis and of the website check of the index. No file system, no AWS.

const LIST_LIMIT = 20
const ADMIN_FILE = 'admin.json'
const MANIFEST_FILE = 'manifest.json'

export interface KreisPlan extends metadataPlan.MetadataPlan {
    kreis:string
    // objects under metadata/<kreis>/ that are not part of the local fragments any more (never deleted)
    orphans:string[]
}

export interface IndexEntry {
    k:string
    h:string
}

// All other files first, then admin.json, then manifest.json: the manifest never names a file that is not there yet.
export function uploadOrder(names:string[]):string[] {
    const rank = (name:string) => name === MANIFEST_FILE ? 2 : name === ADMIN_FILE ? 1 : 0
    return names.slice().sort((a, b) => rank(a) - rank(b) || metadataPlan.byCodeUnit(a, b))
}

// local: name -> sha256 of the upload list. remote: name -> head result, only for the names that exist.
export function planKreis(kreis:string, local:{ [name:string]:string }, remote:{ [name:string]:{ sha256:string|null } }, listed:string[]):KreisPlan {
    const plan:KreisPlan = { kreis, new: [], changed: [], unchanged: [], orphans: [] }
    const has = (object:{}, name:string) => Object.prototype.hasOwnProperty.call(object, name)
    Object.keys(local).sort(metadataPlan.byCodeUnit).forEach(name => {
        plan[metadataPlan.classify({ sha256: local[name] }, has(remote, name) ? remote[name] : null)].push(name)
    })
    plan.orphans = listed.filter(name => !has(local, name)).sort(metadataPlan.byCodeUnit)
    return plan
}

export function filesToWrite(plan:KreisPlan):string[] {
    return uploadOrder(plan.new.concat(plan.changed))
}

export function changedPaths(plan:KreisPlan):string[] {
    return plan.new.concat(plan.changed).map(name => '/metadata/' + plan.kreis + '/' + name).sort(metadataPlan.byCodeUnit)
}

export function formatKreisPlan(plan:KreisPlan, verbose:boolean):string[] {
    const lines = ['Metadaten-Fragmente Kreis ' + plan.kreis + ': neu: ' + plan.new.length + ', geändert: ' + plan.changed.length
        + ', unverändert: ' + plan.unchanged.length + ', nicht mehr erzeugt: ' + plan.orphans.length]
    const groups:[string, string[]][] = [['neu', plan.new], ['geändert', plan.changed], ['unverändert', plan.unchanged], ['nicht mehr erzeugt', plan.orphans]]
    groups.forEach(([label, names]) => {
        const shown = verbose ? names : names.slice(0, LIST_LIMIT)
        shown.forEach(name => lines.push(label + ' metadata/' + plan.kreis + '/' + name))
        if( shown.length < names.length ) {
            lines.push('… und ' + (names.length - shown.length) + ' weitere (alle mit --verbose)')
        }
    })
    return lines
}

// Success line of a real run, null if there is nothing to claim (the problem is reported on its own).
// Keys outside metadata/ are files in the old format.
export function publishedLine(written:string[], hasProblem:boolean):string|null {
    if( written.length === 0 ) {
        return hasProblem ? null : 'Metadaten: nichts zu veröffentlichen, alles ist aktuell'
    }
    const legacy = written.filter(key => key.indexOf('metadata/') !== 0).length
    const notes:string[] = []
    if( legacy > 0 ) {
        notes.push('davon ' + legacy + ' im alten Format, die die Webseite liest')
    }
    if( written.indexOf('metadata/index.json') >= 0 ) {
        notes.push('einschließlich Index')
    }
    return (legacy > 0 ? 'Metadaten: ' : 'Metadaten-Fragmente: ') + written.length + (written.length === 1 ? ' Datei' : ' Dateien') + ' veröffentlicht'
        + (notes.length > 0 ? ' (' + notes.join('; ') + ')' : '')
}

export function formatIndexState(state:metadataPlan.FileState|null):string {
    const label = state === null ? 'nicht berechenbar' : state === 'new' ? 'neu' : state === 'changed' ? 'geändert' : 'unverändert'
    return 'Metadaten-Index (metadata/index.json): ' + label
}

// The s list of an index text, null if the text is no index
export function indexEntries(text:string):IndexEntry[]|null {
    try {
        const s = JSON.parse(text).s
        return Array.isArray(s) && s.every(e => !!e && typeof e.k === 'string' && typeof e.h === 'string') ? s.map(e => ({ k: e.k, h: e.h })) : null
    }
    catch( e ) {
        return null
    }
}

// true if every expected Kreis is listed with its expected hash
export function containsEntries(actual:IndexEntry[], expected:IndexEntry[]):boolean {
    return expected.every(e => actual.some(a => a.k === e.k && a.h === e.h))
}

// Website check: a missing Kreis or an old hash means the refresh is still running, not an error.
export function evaluateIndex(response:{ status:number, text:string }, expected:IndexEntry[]):{ problems:string[], stale:boolean } {
    if( response.status !== 200 ) {
        return { problems: ['Der Metadaten-Index antwortet mit Status ' + response.status + ' statt 200.'], stale: false }
    }
    const actual = indexEntries(response.text)
    if( actual === null ) {
        const html = /^\s*</.test(response.text)
        return {
            problems: [html
                ? 'Statt des Metadaten-Index wird eine HTML-Seite ausgeliefert. Vermutlich leitet eine Regel der Webseite den Pfad um; bitte den Betreuer informieren.'
                : 'Der Metadaten-Index ist kein gültiges JSON mit der Liste der Kreise.'],
            stale: false
        }
    }
    return { problems: [], stale: !containsEntries(actual, expected) }
}
