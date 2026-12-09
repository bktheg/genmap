import { consola } from 'consola'
import * as metadataPlan from '#services/publish/merge/metadataPlan'
import * as tilejsonPlan from '#services/publish/merge/tilejsonPlan'
import * as manifestStore from '#services/publish/store/manifestStore'
import * as metadataStore from '#services/publish/store/metadataStore'
import * as objectKeys from '#services/publish/store/objectKeys'
import * as tileStore from '#services/publish/store/tileStore'
import type { ContributionManifest } from '#services/publish/contribution/contributionManifest'
import type { Store } from '#services/publish/store/s3Client'

const MAX_ATTEMPTS = 3

export interface TilejsonOptions {
    dryRun:boolean
    // Only used in a dry run: replaces the published manifest of the same Kreis (the state after a real run).
    local:ContributionManifest[]
    // Injected by the CLI (merge/ must not import map/kataster, AD-3): the bounds are rounded and rendered there.
    renderTilejson:(bounds:number[]) => string
    worldBounds:number[]
    // Called right after the object was written, before the read-back check, so that the caller can invalidate even if the check throws.
    onWritten?:() => void
    // Test hook only (never set in production): called after the manifests were listed and the bounds computed, before the write.
    afterManifests?:(attempt:number) => Promise<void>
}

export interface TilejsonResult {
    state:tilejsonPlan.TilejsonState
    written:boolean
    bytes:Buffer
    text:string
}

async function computeBounds(store:Store, options:TilejsonOptions):Promise<number[]> {
    const remotes = await manifestStore.listRemoteManifests(store)
    const byKreis:{ [kreis:string]:ContributionManifest } = {}
    remotes.forEach(r => { byKreis[r.kreis] = r.manifest })
    if( options.dryRun ) {
        options.local.forEach(m => { byKreis[m.kreis] = m })
    }
    const boxes = Object.keys(byKreis).sort().map(kreis => tilejsonPlan.parseBbox(byKreis[kreis].bbox, objectKeys.manifestKey(kreis)))
    if( boxes.length === 0 ) {
        consola.warn('Im öffentlichen Speicher liegt kein Manifest, die tilejson-Datei erhält die Weltausdehnung als bounds.')
    }
    return tilejsonPlan.unionBounds(boxes, options.worldBounds)
}

// Computes the tilejson from the published manifests and writes it if it differs from the stored one.
export async function publishTilejson(store:Store, options:TilejsonOptions):Promise<TilejsonResult> {
    for( let attempt = 1; ; attempt++ ) {
        // The ETag must be read BEFORE the manifests are listed: a tilejson written by someone else after our listing
        // then changes the ETag and our write fails (412) instead of overwriting their bounds with ours.
        const remote = await metadataStore.headObject(store, objectKeys.TILEJSON_KEY)
        const bounds = await computeBounds(store, options)
        if( options.afterManifests ) {
            await options.afterManifests(attempt)
        }
        const text = options.renderTilejson(bounds)
        const bytes = Buffer.from(text, 'utf-8')
        const sha256 = tileStore.sha256Of(bytes)
        const state = metadataPlan.classify({ sha256 }, remote)
        if( options.dryRun || state === 'unchanged' ) {
            return { state, written: false, bytes, text }
        }
        const outcome = await metadataStore.writeObject(store, objectKeys.TILEJSON_KEY, bytes, sha256, remote === null ? null : remote.etag)
        if( outcome === 'written' ) {
            if( options.onWritten ) {
                options.onWritten()
            }
            const check = await metadataStore.headObject(store, objectKeys.TILEJSON_KEY)
            if( check !== null && check.sha256 === sha256 && check.contentLength === bytes.length ) {
                return { state, written: true, bytes, text }
            }
            // someone else may have written a tilejson after us (concurrent publication): fine if its bounds contain ours
            const stored = check === null ? null : await metadataStore.readObject(store, objectKeys.TILEJSON_KEY)
            if( stored === null || !tilejsonPlan.boundsContain(stored.toString('utf-8'), text) ) {
                throw new Error('Die Prüfung von ' + objectKeys.TILEJSON_KEY + ' nach dem Schreiben stimmt nicht mit dem Erwarteten überein.')
            }
            consola.info('Die Datei ' + objectKeys.TILEJSON_KEY + ' wurde nach dem Schreiben von jemand anderem neu geschrieben; ihre bounds enthalten die eigenen.')
            return { state, written: true, bytes: stored, text: stored.toString('utf-8') }
        }
        if( attempt >= MAX_ATTEMPTS ) {
            throw new Error('Die Datei ' + objectKeys.TILEJSON_KEY + ' wurde während des Schreibens ' + MAX_ATTEMPTS + ' Mal von jemand anderem verändert. Vermutlich veröffentlicht gerade noch jemand; bitte kurz warten und den Befehl wiederholen.')
        }
        consola.warn('Die Datei ' + objectKeys.TILEJSON_KEY + ' wurde zwischenzeitlich verändert, berechne sie neu (Versuch ' + attempt + ' von ' + MAX_ATTEMPTS + ')')
    }
}
