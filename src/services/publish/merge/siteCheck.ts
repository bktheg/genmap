import * as tilejsonPlan from '#services/publish/merge/tilejsonPlan'
import * as tileCodec from '#services/publish/merge/tileCodec'
import * as fragmentPlan from '#services/publish/merge/fragmentPlan'
import * as legacyPlan from '#services/publish/merge/legacyPlan'
import * as objectKeys from '#services/publish/store/objectKeys'

// Node 24 has a global fetch; the project's lib setting does not know it.
declare function fetch(url:string, init?:any):Promise<{ status:number, headers:{ get(name:string):string|null }, arrayBuffer():Promise<ArrayBuffer> }>

export interface SiteCheckOptions {
    serverUrl:string
    expectedTilejsonText:string
    layers:string[]
    // manifest key "z/x/y", null if there is none to check
    tile:string|null
    timeoutMs?:number
}

export interface SiteCheckResult {
    ok:boolean
    // the tilejson is reachable but still has the old content (probably the invalidation is running)
    stale:boolean
    lines:string[]
}

interface Fetched {
    status:number
    contentEncoding:string|null
    body:Buffer
}

async function get(url:string, timeoutMs:number):Promise<Fetched> {
    const response = await fetch(url, { headers: { 'Accept-Encoding': 'gzip' }, signal: (AbortSignal as any).timeout(timeoutMs) })
    return {
        status: response.status,
        contentEncoding: response.headers.get('content-encoding'),
        body: Buffer.from(await response.arrayBuffer())
    }
}

function networkProblem(url:string, e:any):string {
    const reason = e && (e.name === 'TimeoutError' ? 'Zeitüberschreitung' : (e.cause && e.cause.code) || e.message) || 'unbekannt'
    return 'Die Adresse ' + url + ' ist nicht erreichbar (' + reason + ').'
}

// Read-only check through the public address; never throws.
export async function checkSite(options:SiteCheckOptions):Promise<SiteCheckResult> {
    const timeout = options.timeoutMs || 15000
    const problems:string[] = []
    let stale = false
    const tilejsonUrl = options.serverUrl + '/' + objectKeys.TILEJSON_KEY
    try {
        const response = await get(tilejsonUrl, timeout)
        if( response.status !== 200 ) {
            problems.push('Die tilejson-Datei ' + tilejsonUrl + ' antwortet mit Status ' + response.status + ' statt 200.')
        }
        else {
            const evaluation = tilejsonPlan.evaluateTilejson(response.body.toString('utf-8'), { serverUrl: options.serverUrl, layers: options.layers, text: options.expectedTilejsonText })
            evaluation.problems.forEach(p => problems.push(p))
            stale = evaluation.stale
        }
    }
    catch( e ) {
        problems.push(networkProblem(tilejsonUrl, e))
    }

    let tileLine = ''
    if( options.tile === null ) {
        tileLine = 'Es gibt keine Kachel zum Prüfen, die Kachelprüfung entfällt.'
    }
    else {
        const tileUrl = options.serverUrl + '/' + objectKeys.tileKey(options.tile)
        try {
            const response = await get(tileUrl, timeout)
            let layerNames:string[]|null = null
            let decodeProblem:string|null = null
            if( response.status === 200 ) {
                try {
                    layerNames = Object.keys(tileCodec.decodeTile(response.body))
                }
                catch( e ) {
                    decodeProblem = 'Die Kachel ' + options.tile + ' ist nicht lesbar.'
                }
            }
            tilejsonPlan.evaluateTile({ status: response.status, contentEncoding: response.contentEncoding, layerNames }, options.tile, options.layers).forEach(p => {
                if( decodeProblem === null || p.indexOf('keine Ebene') < 0 ) {
                    problems.push(p)
                }
            })
            if( decodeProblem !== null ) {
                problems.push(decodeProblem)
            }
            tileLine = layerNames ? layerNames.join(', ') : ''
        }
        catch( e ) {
            problems.push(networkProblem(tileUrl, e))
        }
    }

    if( problems.length > 0 ) {
        return { ok: false, stale: false, lines: ['Die Webseite sieht das Kachelset möglicherweise nicht:'].concat(problems) }
    }
    if( stale ) {
        return {
            ok: true,
            stale: true,
            lines: ['Die tilejson-Datei ist erreichbar, zeigt aber noch den alten Inhalt. Die Auffrischung der Auslieferung läuft möglicherweise noch, bitte in einigen Minuten erneut prüfen.']
        }
    }
    if( options.tile === null ) {
        return { ok: true, stale: false, lines: ['Die Webseite sieht die tilejson-Datei über ' + options.serverUrl + '.', tileLine] }
    }
    return { ok: true, stale: false, lines: ['Die Webseite sieht das Kachelset: tilejson und Kachel ' + options.tile + ' sind über ' + options.serverUrl + ' erreichbar (gzip, Ebenen: ' + tileLine + ').'] }
}

// Read-only check of metadata/index.json through the public address; never throws.
export async function checkIndex(options:{ serverUrl:string, expected:fragmentPlan.IndexEntry[], timeoutMs?:number }):Promise<SiteCheckResult> {
    const url = options.serverUrl + '/' + objectKeys.METADATA_INDEX_KEY
    let evaluation:{ problems:string[], stale:boolean }
    try {
        const response = await get(url, options.timeoutMs || 15000)
        evaluation = fragmentPlan.evaluateIndex({ status: response.status, text: response.body.toString('utf-8') }, options.expected)
    }
    catch( e ) {
        evaluation = { problems: [networkProblem(url, e)], stale: false }
    }
    if( evaluation.problems.length > 0 ) {
        return { ok: false, stale: false, lines: ['Die Webseite sieht den Metadaten-Index möglicherweise nicht (' + url + '):'].concat(evaluation.problems) }
    }
    if( evaluation.stale ) {
        return { ok: true, stale: true, lines: ['Der Metadaten-Index ist erreichbar, zeigt aber noch den alten Stand. Die Auffrischung der Auslieferung läuft möglicherweise noch, bitte in einigen Minuten erneut prüfen.'] }
    }
    return { ok: true, stale: false, lines: ['Die Webseite sieht den Metadaten-Index: ' + url + ' nennt alle veröffentlichten Kreise mit aktuellem Stand.'] }
}

// Read-only check of the root admin.json through the public address; never throws.
export async function checkAdmin(options:{ serverUrl:string, expected:string, timeoutMs?:number }):Promise<SiteCheckResult> {
    const url = options.serverUrl + '/' + legacyPlan.ADMIN_FILE
    let evaluation:{ problems:string[], stale:boolean }
    try {
        const response = await get(url, options.timeoutMs || 15000)
        evaluation = legacyPlan.evaluateAdmin({ status: response.status, text: response.body.toString('utf-8') }, options.expected)
    }
    catch( e ) {
        evaluation = { problems: [networkProblem(url, e)], stale: false }
    }
    if( evaluation.problems.length > 0 ) {
        return { ok: false, stale: false, lines: ['Die Webseite sieht admin.json möglicherweise nicht (' + url + '):'].concat(evaluation.problems) }
    }
    if( evaluation.stale ) {
        return { ok: true, stale: true, lines: ['admin.json ist erreichbar, zeigt aber noch den alten Stand. Die Auffrischung der Auslieferung läuft möglicherweise noch, bitte in einigen Minuten erneut prüfen.'] }
    }
    return { ok: true, stale: false, lines: ['Die Webseite sieht die neue admin.json: ' + url] }
}
