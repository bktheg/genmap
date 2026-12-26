import * as metadataPlan from '#services/publish/merge/metadataPlan'

// Pure planning of the files in the old format (bucket root, read by the live website). No file system, no AWS.

export const ADMIN_FILE = 'admin.json'
// The order in which they are written: admin.json last, it is what the website reads first
export const GLOBAL_FILES = ['allparzellen.json', 'eigentuemer.json', 'bezeichnungen.json', ADMIN_FILE]
export const FAMILIES = ['parzellen_', 'mutterrollen_', 'haeuserbuch_']

const LIST_LIMIT = 20

export function isGlobalFile(name:string):boolean {
    return GLOBAL_FILES.indexOf(name) >= 0
}

export function isPerGemeindeFile(name:string):boolean {
    return FAMILIES.some(family => name.indexOf(family) === 0) && metadataPlan.isPublishableName(name)
}

export interface LostContent {
    // Gemeinde ids, with the name of the published admin.json
    gemeinden:{ id:string, name:string }[]
    // (Gemeinde, Flur) of Gemeinden that stay
    fluren:{ gemeinde:string, flur:number }[]
}

// The parsed admin object, null if the text is none
export function parseAdmin(text:string):any {
    try {
        const admin = JSON.parse(text)
        const ok = !!admin && Array.isArray(admin.g) && Array.isArray(admin.f)
            && admin.g.every((e:any) => !!e && typeof e.i === 'string') && admin.f.every((e:any) => !!e && typeof e.g === 'string')
        return ok ? admin : null
    }
    catch( e ) {
        return null
    }
}

// What the published admin.json holds and the new one lacks
export function lostContent(live:any, next:any):LostContent {
    const gemeinden = new Set<string>(next.g.map((e:any) => e.i))
    const fluren = new Set<string>(next.f.map((e:any) => e.g + '#' + e.n))
    const lostGemeinden = live.g.filter((e:any) => !gemeinden.has(e.i)).map((e:any) => ({ id: e.i, name: e.n }))
    const gone = new Set<string>(lostGemeinden.map((e:any) => e.id))
    return {
        gemeinden: lostGemeinden.sort((a:any, b:any) => metadataPlan.byCodeUnit(a.id, b.id)),
        fluren: live.f.filter((e:any) => !gone.has(e.g) && !fluren.has(e.g + '#' + e.n)).map((e:any) => ({ gemeinde: e.g, flur: e.n }))
            .sort((a:any, b:any) => metadataPlan.byCodeUnit(a.gemeinde, b.gemeinde) || a.flur - b.flur)
    }
}

// One entry per lost item, to recognise items the user has already agreed to
export function lostItems(lost:LostContent):string[] {
    return lost.gemeinden.map(g => g.id).concat(lost.fluren.map(f => f.gemeinde + '#' + f.flur))
}

export function lostLines(lost:LostContent):string[] {
    const items = lost.gemeinden.map(g => 'Gemeinde ' + (g.name ? g.name + ' (' + g.id + ')' : g.id))
        .concat(lost.fluren.map(f => 'Flur ' + f.flur + ' der Gemeinde ' + f.gemeinde))
    if( items.length === 0 ) {
        return []
    }
    return ['Diese Inhalte stehen auf der Webseite, fehlen aber in den neuen Dateien und würden verschwinden:']
        .concat(items, 'Wahrscheinliche Ursache: die Metadaten-Fragmente des betreffenden Kreises sind noch nicht veröffentlicht.')
}

// Result of the comparison with the published admin.json
export type LiveCheck =
    { state:'ok' } | { state:'absent' } | { state:'unreadable', reason:string } | { state:'lost', lost:LostContent }

export function liveCheckLines(check:LiveCheck):string[] {
    switch( check.state ) {
        case 'ok': return ['Prüfung gegen die veröffentlichte admin.json: nichts verschwindet']
        case 'absent': return ['Prüfung gegen die veröffentlichte admin.json: noch nicht vorhanden, nichts zu schützen']
        case 'unreadable': return ['Prüfung gegen die veröffentlichte admin.json nicht möglich, es werden keine Dateien im alten Format geschrieben. ' + check.reason]
        case 'lost': return lostLines(check.lost)
    }
}

export function globalStateLines(states:{ [name:string]:metadataPlan.FileState }):string[] {
    const label = { new: 'neu', changed: 'geändert', unchanged: 'unverändert' }
    return GLOBAL_FILES.filter(name => states[name] !== undefined).map(name => 'Altes Format ' + name + ': ' + label[states[name]])
}

export function perGemeindeLines(plan:metadataPlan.MetadataPlan, verbose:boolean):string[] {
    const lines:string[] = []
    for( const family of FAMILIES ) {
        const of = (names:string[]) => names.filter(name => name.indexOf(family) === 0).sort(metadataPlan.byCodeUnit)
        const groups:[string, string[]][] = [['neu', of(plan.new)], ['geändert', of(plan.changed)], ['unverändert', of(plan.unchanged)]]
        lines.push('Altes Format ' + family + '*: ' + groups.map(([label, names]) => label + ': ' + names.length).join(', '))
        groups.forEach(([label, names]) => {
            const shown = verbose ? names : names.slice(0, LIST_LIMIT)
            shown.forEach(name => lines.push(label + ' ' + name))
            if( shown.length < names.length ) {
                lines.push('… und ' + (names.length - shown.length) + ' weitere (alle mit --verbose)')
            }
        })
    }
    return lines
}

// Website check of admin.json: an old content means the refresh is still running, not an error.
export function evaluateAdmin(response:{ status:number, text:string }, expected:string):{ problems:string[], stale:boolean } {
    if( response.status !== 200 ) {
        return { problems: ['admin.json antwortet mit Status ' + response.status + ' statt 200.'], stale: false }
    }
    let admin:any = null
    try {
        admin = JSON.parse(response.text)
    }
    catch( e ) {
    }
    if( !admin || !['k', 'b', 'g', 'f'].every(key => Array.isArray(admin[key])) ) {
        return {
            problems: [/^\s*</.test(response.text)
                ? 'Statt admin.json wird eine HTML-Seite ausgeliefert. Vermutlich leitet eine Regel der Webseite den Pfad um; bitte den Betreuer informieren.'
                : 'admin.json ist kein gültiges JSON mit den Listen k, b, g und f.'],
            stale: false
        }
    }
    return { problems: [], stale: response.text !== expected }
}
