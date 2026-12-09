import { consola } from 'consola'
import * as tileCodec from '#services/publish/merge/tileCodec'
import * as tileMerge from '#services/publish/merge/tileMerge'
import * as manifestDiff from '#services/publish/merge/manifestDiff'
import * as verifyPlan from '#services/publish/merge/verifyPlan'
import * as tileStore from '#services/publish/store/tileStore'
import * as manifestStore from '#services/publish/store/manifestStore'
import * as objectKeys from '#services/publish/store/objectKeys'
import * as concurrency from '#utils/concurrency'
import * as tileBytes from '#utils/tileBytes'
import type { Store } from '#services/publish/store/s3Client'

// Read-only: only list and get functions of store/ are used, nothing is written.

const CONCURRENCY = 8
const PROGRESS_EVERY = 500

export interface VerifyResult {
    problems:verifyPlan.Problem[]
    // size warnings, sorted by tile order and capped like the problem groups
    warnings:string[]
    // objects below the tileset prefix that are no tiles: a note, not a problem
    notes:string[]
    tiles:number
    kreise:number
    ownersIncomplete:boolean
}

export const RULES:verifyPlan.VerifyRules = {
    knownLayers: tileMerge.KNOWN_LAYERS,
    areasLayer: tileMerge.AREAS_LAYER,
    ownerOf: tileMerge.ownerOf,
    byTile: manifestDiff.byTile
}

export async function verifyPublic(store:Store):Promise<VerifyResult> {
    consola.start('Lese die Manifeste')
    const tolerant = await manifestStore.listRemoteManifestsTolerant(store)
    if( tolerant.manifests.length === 0 && tolerant.broken.length === 0 ) {
        throw new Error('Im öffentlichen Speicher liegt kein Manifest unter ' + objectKeys.MANIFEST_PREFIX + ', es gibt nichts zu prüfen.')
    }
    consola.start('Liste die öffentlichen Kacheln')
    const listing = await tileStore.listPublicTiles(store)

    const problems:verifyPlan.Problem[] = []
    const warnings:{ tile:string, text:string }[] = []
    tolerant.broken.forEach(b => problems.push({ kind: 'manifest', tile: null, text: b.message }))
    const notes = capLines(listing.unexpected.map(key => 'Unerwartetes Objekt ' + key + ' unter ' + objectKeys.TILESET_PREFIX + ' (kein Problem, nur ein Hinweis)'))
    if( listing.tiles.length === 0 ) {
        problems.push({ kind: 'missingTile', tile: null, text: 'Unter ' + objectKeys.TILESET_PREFIX + ' liegt keine einzige Kachel, es gibt nichts zu prüfen.' })
    }

    const manifests = tolerant.manifests
    const index = verifyPlan.ownerIndex(manifests)
    const listedBy = verifyPlan.listedByTile(manifests)
    verifyPlan.ownerConflicts(index).forEach(p => problems.push(p))
    verifyPlan.verifyTileSet(listing.tiles, manifests).forEach(p => problems.push(p))

    const tileNames = listing.tiles.slice().sort(manifestDiff.byTile)
    consola.start('Prüfe ' + tileNames.length + ' Kacheln')
    let done = 0
    await concurrency.forEachLimit(tileNames, CONCURRENCY, async (tile) => {
        // a read error aborts the verify (never "tile missing")
        const current = await tileStore.readPublicTile(store, tile)
        if( current === null ) {
            throw new Error('Die Kachel ' + objectKeys.tileKey(tile) + ' wurde aufgelistet, ist aber beim Lesen nicht mehr vorhanden. Vermutlich wurde gerade veröffentlicht, bitte die Prüfung wiederholen.')
        }
        let decoded:tileCodec.DecodedTile
        try {
            decoded = tileCodec.decodeTile(tileCodec.gunzipTile(current.bytes))
        }
        catch( e ) {
            problems.push({ kind: 'decode', tile, text: 'Kachel ' + tile + ': nicht lesbar (' + (e.code || e.message) + ')' })
            decoded = null
        }
        if( decoded ) {
            verifyPlan.verifyTile(tile, decoded, index, listedBy.get(tile) || [], RULES).forEach(p => problems.push(p))
        }
        else if( !listedBy.has(tile) ) {
            problems.push({ kind: 'unlistedTile', tile, text: 'Kachel ' + tile + ': wird von keinem Manifest aufgeführt' })
        }
        const size = tileBytes.classifyTileSize(current.bytes.length)
        if( size === 'fail' ) {
            problems.push({ kind: 'size', tile, text: 'Kachel ' + tile + ': ' + Math.round(current.bytes.length / 1024) + ' KB (gzip) sind mehr als erlaubt (' + Math.round(tileBytes.TILE_MAX_BYTES / 1024) + ' KB)' })
        }
        else if( size === 'warn' ) {
            warnings.push({ tile, text: 'Kachel ' + tile + ' ist mit ' + Math.round(current.bytes.length / 1024) + ' KB (gzip) größer als ' + Math.round(tileBytes.TILE_WARN_BYTES / 1024) + ' KB' })
        }
        done++
        if( tileNames.length >= PROGRESS_EVERY && done % PROGRESS_EVERY === 0 && done < tileNames.length ) {
            consola.info('Kacheln geprüft: ' + done + ' von ' + tileNames.length)
        }
    })
    warnings.sort((a, b) => manifestDiff.byTile(a.tile, b.tile))
    const incomplete = tolerant.broken.length > 0
    // An unreadable manifest hides its tiles and ids: the findings derived from that (unlisted tile, unknown owner) would be false alarms.
    const reported = incomplete ? problems.filter(p => p.kind !== 'unlistedTile' && p.kind !== 'unknownOwner') : problems
    return { problems: reported, warnings: capLines(warnings.map(w => w.text)), notes, tiles: tileNames.length, kreise: manifests.length + tolerant.broken.length, ownersIncomplete: incomplete }
}

function capLines(lines:string[]):string[] {
    if( lines.length <= verifyPlan.MAX_PER_GROUP ) {
        return lines
    }
    return lines.slice(0, verifyPlan.MAX_PER_GROUP).concat('… und ' + (lines.length - verifyPlan.MAX_PER_GROUP) + ' weitere')
}
