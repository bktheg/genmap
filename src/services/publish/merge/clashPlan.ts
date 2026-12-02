import type { ContributionManifest } from '#services/publish/contribution/contributionManifest'

// Pure functions, no project imports besides types: the .cjs specs cannot load '#' aliases.
// Compares the ids of the Kreise that are about to be published with the ids of all other Kreise.

export type ClashKind = 'gemeinde' | 'admin' | 'fidPrefix'

export interface Clash {
    kind:ClashKind
    // Gemeinde id, admin key ("type:id") or, for fidPrefix, the prefix as text
    id:string
    // the requested Kreis whose manifest holds the id
    kreis:string
    // the other Kreis that holds it too
    other:string
    // true if the other Kreis is requested in the same call (its local manifest was compared)
    otherLocal:boolean
    // fidPrefix only: the Gemeinde id in kreis and the Gemeinde id in other that share the prefix
    mine?:string
    theirs?:string
}

export interface OtherManifest {
    kreis:string
    manifest:ContributionManifest
}

const MAX_LISTED = 20
const KIND_ORDER:ClashKind[] = ['gemeinde', 'admin', 'fidPrefix']

function compareCodeUnits(a:string, b:string):number {
    return a < b ? -1 : a > b ? 1 : 0
}

function compareClashes(a:Clash, b:Clash):number {
    return KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
        || compareCodeUnits(a.id, b.id)
        || compareCodeUnits(a.kreis, b.kreis)
        || compareCodeUnits(a.other, b.other)
        || compareCodeUnits(a.mine || '', b.mine || '')
        || compareCodeUnits(a.theirs || '', b.theirs || '')
}

function comparePair(x:ContributionManifest, y:ContributionManifest, otherLocal:boolean, clashes:Clash[]):void {
    const yGemeinden = new Set(y.gemeinden.map(g => g.id))
    const yAdmin = new Set(y.adminIds)
    const gemeindeClashes = new Set<string>()
    const reportedAdmin = new Set<string>()
    for( const g of x.gemeinden ) {
        if( yGemeinden.has(g.id) && !gemeindeClashes.has(g.id) ) {
            gemeindeClashes.add(g.id)
            clashes.push({ kind: 'gemeinde', id: g.id, kreis: x.kreis, other: y.kreis, otherLocal })
        }
    }
    for( const key of x.adminIds ) {
        if( !yAdmin.has(key) || reportedAdmin.has(key) ) {
            continue
        }
        if( key.startsWith('gemeinde:') && gemeindeClashes.has(key.substring('gemeinde:'.length)) ) {
            continue
        }
        reportedAdmin.add(key)
        clashes.push({ kind: 'admin', id: key, kreis: x.kreis, other: y.kreis, otherLocal })
    }
    const kreisKey = 'kreis:' + x.kreis
    if( yAdmin.has(kreisKey) && !reportedAdmin.has(kreisKey) ) {
        clashes.push({ kind: 'admin', id: kreisKey, kreis: x.kreis, other: y.kreis, otherLocal })
    }
    const yPrefixes = new Map<number, string[]>()
    for( const h of y.gemeinden ) {
        const ids = yPrefixes.get(h.fidPrefix)
        if( ids ) {
            ids.push(h.id)
        }
        else {
            yPrefixes.set(h.fidPrefix, [h.id])
        }
    }
    const reportedPrefix = new Set<string>()
    for( const g of x.gemeinden ) {
        for( const otherId of yPrefixes.get(g.fidPrefix) || [] ) {
            const reportKey = JSON.stringify([g.id, otherId])
            if( otherId !== g.id && !reportedPrefix.has(reportKey) ) {
                reportedPrefix.add(reportKey)
                clashes.push({ kind: 'fidPrefix', id: String(g.fidPrefix), kreis: x.kreis, other: y.kreis, otherLocal, mine: g.id, theirs: otherId })
            }
        }
    }
}

// local: the manifests of the Kreise to publish. others: the published manifests; entries of a requested Kreis are ignored
// (its own previous manifest is the comparison base of the diff, not a clash).
export function findClashes(local:ContributionManifest[], others:OtherManifest[]):Clash[] {
    const clashes:Clash[] = []
    const requested = new Set(local.map(m => m.kreis))
    for( let i = 0; i < local.length; i++ ) {
        for( const o of others ) {
            if( !requested.has(o.kreis) ) {
                comparePair(local[i], { ...o.manifest, kreis: o.kreis }, false, clashes)
            }
        }
        for( let j = i + 1; j < local.length; j++ ) {
            if( local[j].kreis !== local[i].kreis ) {
                comparePair(local[i], local[j], true, clashes)
            }
        }
    }
    return clashes.sort(compareClashes)
}

function adminLabel(key:string):{ type:string, id:string } {
    const pos = key.indexOf(':')
    return pos < 0 ? { type: '', id: key } : { type: key.substring(0, pos), id: key.substring(pos + 1) }
}

// noun: what can have been moved between Kreise (null: the id can only be used twice)
function resolveHint(clash:Clash, noun:string|null):string {
    if( clash.otherLocal ) {
        return ' Beide Kreise werden gerade zusammen veröffentlicht: die Id muss in einem der beiden geändert werden.'
    }
    if( noun === null ) {
        return ' Die Id wird zweimal verwendet und muss in einem der Kreise umbenannt werden.'
    }
    return ` Wurde die ${noun} von "${clash.other}" nach "${clash.kreis}" verschoben, muss "${clash.other}" zuerst ohne diese ${noun} veröffentlicht werden: `
        + `Wer "${clash.other}" betreut, führt "genmap publish-prepare ${clash.other}" und "genmap publish ${clash.other}" aus; `
        + 'danach sind ihre Kacheln entfernt und das Manifest führt sie nicht mehr auf. '
        + `Oder beide Kreise werden in einem Aufruf veröffentlicht ("genmap publish ${clash.other} ${clash.kreis}"), das ist auch der Weg, wenn Gemeinden zwischen den Kreisen getauscht wurden. `
        + 'Sonst wird die Id zweimal verwendet und muss in einem der Kreise umbenannt werden.'
}

function where(clash:Clash):string {
    return clash.otherLocal
        ? `in Kreis "${clash.kreis}" und in Kreis "${clash.other}"`
        : `in Kreis "${clash.kreis}" und im veröffentlichten Manifest von Kreis "${clash.other}"`
}

export function formatClash(clash:Clash):string {
    if( clash.kind === 'gemeinde' ) {
        return `Gemeinde "${clash.id}" steht ${where(clash)}.` + resolveHint(clash, 'Gemeinde')
    }
    if( clash.kind === 'fidPrefix' ) {
        return `Die fid-Präfix-Zahl ${clash.id} gehört zu Gemeinde "${clash.mine}" in Kreis "${clash.kreis}" und zu Gemeinde "${clash.theirs}" `
            + (clash.otherLocal ? `in Kreis "${clash.other}"` : `im veröffentlichten Manifest von Kreis "${clash.other}"`)
            + '. Der Präfix wird aus der Gemeinde-Id berechnet (erste 33 Bit von SHA-256); eine der beiden Gemeinde-Ids muss geändert werden, '
            + 'oder bitte den Betreuer des Projekts fragen (es gibt noch keinen Mechanismus, den Präfix zu überschreiben).'
    }
    const { type, id } = adminLabel(clash.id)
    if( type === 'buergermeisterei' ) {
        return `Bürgermeisterei "${id}" steht ${where(clash)}.` + resolveHint(clash, 'Bürgermeisterei')
    }
    if( type === 'kreis' ) {
        return `Kreis-Id "${id}" steht ${where(clash)}.` + resolveHint(clash, null)
    }
    return `Verwaltungseinheit "${clash.id}" steht ${where(clash)}.` + resolveHint(clash, null)
}

export function formatClashes(clashes:Clash[]):string[] {
    return clashes.map(formatClash)
}

export function summaryError(clashes:Clash[]):string {
    const lines = formatClashes(clashes)
    const listed = lines.slice(0, MAX_LISTED)
    if( lines.length > MAX_LISTED ) {
        listed.push('… und ' + (lines.length - MAX_LISTED) + ' weitere')
    }
    const onlyLocal = clashes.every(c => c.otherLocal)
    const closing = onlyLocal
        ? 'Bitte die Ids in einem der Kreise ändern, danach "genmap publish-prepare" und "genmap publish" erneut ausführen.'
        : 'Bitte zuerst klären (liegt die Lösung beim anderen Kreis, muss dieser zuerst veröffentlichen); danach "genmap publish-prepare" (falls ein eigener Kreis geändert wurde) und "genmap publish" erneut ausführen.'
    return 'Es wurde nichts veröffentlicht: ' + clashes.length + ' Id-Konflikt(e) mit anderen Kreisen.\n' + listed.join('\n') + '\n' + closing
}
