import { createHash } from 'crypto'
import { GetObjectCommand, GetObjectCommandOutput, PutObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import * as accessCheck from '#services/publish/store/accessCheck'
import * as objectKeys from '#services/publish/store/objectKeys'
import type { Store } from '#services/publish/store/s3Client'

export const TILE_CONTENT_TYPE = 'application/vnd.mapbox-vector-tile'

export interface PublicTile {
    bytes:Buffer
    etag:string
    sha256:string
}

export type WriteResult = 'written' | 'conflict'

export function sha256Of(bytes:Buffer):string {
    return createHash('sha256').update(bytes).digest('hex')
}

// The stored (gzip) bytes of a public tile, or null if it does not exist.
export async function readPublicTile(store:Store, tile:string):Promise<PublicTile|null> {
    const key = objectKeys.tileKey(tile)
    let response:GetObjectCommandOutput
    try {
        response = await store.s3.send(new GetObjectCommand({ Bucket: store.config.publicBucket, Key: key }))
    }
    catch( e ) {
        if( accessCheck.isNoSuchKey(e) ) {
            return null
        }
        throw new Error(accessCheck.describeReadFailure(key, e))
    }
    if( !response.Body ) {
        throw new Error('Der Speicher hat beim Lesen von ' + key + ' nichts geliefert. Bitte den Befehl wiederholen; tritt es erneut auf, den Betreuer informieren.')
    }
    let bytes:Buffer
    try {
        bytes = Buffer.from(await response.Body.transformToByteArray())
    }
    catch( e ) {
        throw new Error(accessCheck.describeReadFailure(key, e))
    }
    const etag = response.ETag
    if( !etag ) {
        throw new Error(accessCheck.missingVersionMessage('die Kachel', key, 'Schreiben'))
    }
    return { bytes, etag, sha256: sha256Of(bytes) }
}

// etag is null for a tile that does not exist yet (IfNoneMatch '*'), otherwise the ETag that was read (IfMatch).
export async function writePublicTile(store:Store, tile:string, bytes:Buffer, sha256:string, etag:string|null, cacheSeconds:number):Promise<WriteResult> {
    const key = objectKeys.tileKey(tile)
    if( etag !== null && !etag ) {
        throw new Error(accessCheck.missingVersionMessage('die Kachel', key, 'Schreiben'))
    }
    try {
        await store.s3.send(new PutObjectCommand({
            Bucket: store.config.publicBucket,
            Key: key,
            Body: bytes,
            ContentType: TILE_CONTENT_TYPE,
            ContentEncoding: 'gzip',
            CacheControl: 'public, max-age=' + cacheSeconds,
            Metadata: { sha256 },
            ...(etag === null ? { IfNoneMatch: '*' } : { IfMatch: etag })
        }))
        return 'written'
    }
    catch( e ) {
        if( accessCheck.isConflict(e) ) {
            return 'conflict'
        }
        throw new Error(accessCheck.describeWriteFailure(key, e))
    }
}

export async function deletePublicTile(store:Store, tile:string, etag:string):Promise<WriteResult> {
    const key = objectKeys.tileKey(tile)
    if( !etag ) {
        throw new Error(accessCheck.missingVersionMessage('die Kachel', key, 'Löschen'))
    }
    try {
        await store.s3.send(new DeleteObjectCommand({ Bucket: store.config.publicBucket, Key: key, IfMatch: etag }))
        return 'written'
    }
    catch( e ) {
        if( accessCheck.isConflict(e) ) {
            return 'conflict'
        }
        throw new Error(accessCheck.describeWriteFailure(key, e))
    }
}

// The manifest is written byte-identical to the local file; only the owning Kreis writes this key.
export async function writeManifest(store:Store, kreis:string, bytes:Buffer):Promise<void> {
    const key = objectKeys.manifestKey(kreis)
    try {
        await store.s3.send(new PutObjectCommand({
            Bucket: store.config.publicBucket,
            Key: key,
            Body: bytes,
            ContentType: 'application/json',
            CacheControl: 'no-cache',
            Metadata: { sha256: sha256Of(bytes) }
        }))
    }
    catch( e ) {
        throw new Error(accessCheck.describeWriteFailure(key, e))
    }
}

// The stored manifest bytes of a Kreis, or null if there is none.
export async function readManifestBytes(store:Store, kreis:string):Promise<Buffer|null> {
    const key = objectKeys.manifestKey(kreis)
    try {
        const response = await store.s3.send(new GetObjectCommand({ Bucket: store.config.publicBucket, Key: key }))
        if( !response.Body ) {
            throw new Error('Der Speicher hat beim Lesen von ' + key + ' nichts geliefert. Bitte den Befehl wiederholen; tritt es erneut auf, den Betreuer informieren.')
        }
        return Buffer.from(await response.Body.transformToByteArray())
    }
    catch( e ) {
        if( accessCheck.isNoSuchKey(e) ) {
            return null
        }
        throw new Error(e && e.message && e.message.indexOf(key) >= 0 ? e.message : accessCheck.describeReadFailure(key, e))
    }
}

// Downloads the manifest again and compares it with the bytes that were written. Returns a German problem text or null.
export async function verifyManifest(store:Store, kreis:string, expected:Buffer):Promise<string|null> {
    const key = objectKeys.manifestKey(kreis)
    let stored:Buffer|null
    try {
        stored = await readManifestBytes(store, kreis)
    }
    catch( e ) {
        return e.message
    }
    if( stored === null ) {
        return key + ' fehlt nach dem Schreiben'
    }
    return sha256Of(stored) === sha256Of(expected) ? null : key + ' hat nach dem Schreiben eine andere Prüfsumme als erwartet'
}

// Downloads the object again and compares its hash. expected null means "must not exist".
// Returns a German problem text or null if fine.
export async function verifyWritten(store:Store, tile:string, expectedSha256:string|null):Promise<string|null> {
    const key = objectKeys.tileKey(tile)
    let current:PublicTile|null
    try {
        current = await readPublicTile(store, tile)
    }
    catch( e ) {
        return e.message
    }
    if( expectedSha256 === null ) {
        return current === null ? null : key + ' existiert noch, sollte aber gelöscht sein'
    }
    if( current === null ) {
        return key + ' fehlt nach dem Schreiben'
    }
    if( current.sha256 !== expectedSha256 ) {
        return key + ' hat nach dem Schreiben eine andere Prüfsumme als erwartet'
    }
    return null
}

export interface PublicTileListing {
    // tile names "z/x/y", in code unit order of the keys (the caller sorts by tile order)
    tiles:string[]
    // keys below the tileset prefix that are no tiles (tilejson.json is expected and not listed)
    unexpected:string[]
}

// Read-only: lists all tile objects below the tileset prefix.
export async function listPublicTiles(store:Store):Promise<PublicTileListing> {
    const tiles:string[] = []
    const unexpected:string[] = []
    let token:string|undefined
    try {
        do {
            const response = await store.s3.send(new ListObjectsV2Command({
                Bucket: store.config.publicBucket,
                Prefix: objectKeys.TILESET_PREFIX,
                ContinuationToken: token
            }))
            for( const entry of response.Contents || [] ) {
                if( !entry.Key || entry.Key === objectKeys.TILEJSON_KEY ) {
                    continue
                }
                const tile = objectKeys.tileNameFromKey(entry.Key)
                if( tile === null ) {
                    unexpected.push(entry.Key)
                }
                else {
                    tiles.push(tile)
                }
            }
            token = response.IsTruncated ? response.NextContinuationToken : undefined
        } while( token )
    }
    catch( e ) {
        throw new Error(accessCheck.describeReadFailure(objectKeys.TILESET_PREFIX, e))
    }
    unexpected.sort()
    return { tiles, unexpected }
}
