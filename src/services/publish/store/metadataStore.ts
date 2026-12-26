import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3'
import * as accessCheck from '#services/publish/store/accessCheck'
import * as objectKeys from '#services/publish/store/objectKeys'
import type { Store } from '#services/publish/store/s3Client'
import type { WriteResult } from '#services/publish/store/tileStore'

export interface RemoteMetadata {
    etag:string
    sha256:string|null
    contentLength:number
}

// Keys under the prefix, relative to it. Listing instead of HEAD: a missing key can answer 403 (publishing-access.md).
export async function listNames(store:Store, prefix:string):Promise<string[]> {
    const names:string[] = []
    let token:string|undefined
    try {
        do {
            const response = await store.s3.send(new ListObjectsV2Command({ Bucket: store.config.publicBucket, Prefix: prefix, ContinuationToken: token }))
            for( const entry of response.Contents || [] ) {
                names.push(entry.Key.substring(prefix.length))
            }
            token = response.IsTruncated ? response.NextContinuationToken : undefined
        } while( token )
    }
    catch( e ) {
        throw new Error(accessCheck.describeReadFailure(prefix, e))
    }
    return names
}

// null if the object does not exist. A 403 is NOT "missing" (S3 answers 403 for a missing key without ListBucket).
export async function headMetadata(store:Store, fileName:string):Promise<RemoteMetadata|null> {
    return headObject(store, objectKeys.metadataKey(fileName))
}

// Same for any key (the tilejson uses it as well).
export async function headObject(store:Store, key:string):Promise<RemoteMetadata|null> {
    try {
        const response = await store.s3.send(new HeadObjectCommand({ Bucket: store.config.publicBucket, Key: key }))
        if( !response.ETag ) {
            throw new Error(accessCheck.missingVersionMessage('die Datei', key, 'Schreiben'))
        }
        const metadata = response.Metadata || {}
        const sha256 = Object.prototype.hasOwnProperty.call(metadata, 'sha256') && metadata['sha256'] ? String(metadata['sha256']).toLowerCase() : null
        return { etag: response.ETag, sha256, contentLength: response.ContentLength }
    }
    catch( e ) {
        if( accessCheck.isNoSuchKey(e) ) {
            return null
        }
        throw new Error(e && e.message && e.message.indexOf(key) >= 0 ? e.message : accessCheck.describeReadFailure(key, e))
    }
}

// The stored bytes of any key, null if it does not exist.
export async function readObject(store:Store, key:string):Promise<Buffer|null> {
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

// etag null: the object must not exist yet (IfNoneMatch '*'), otherwise the ETag that was read (IfMatch).
export async function writeMetadata(store:Store, fileName:string, bytes:Buffer, sha256:string, etag:string|null):Promise<WriteResult> {
    return writeObject(store, objectKeys.metadataKey(fileName), bytes, sha256, etag)
}

export async function writeObject(store:Store, key:string, bytes:Buffer, sha256:string, etag:string|null):Promise<WriteResult> {
    try {
        await store.s3.send(new PutObjectCommand({
            Bucket: store.config.publicBucket,
            Key: key,
            Body: bytes,
            ContentType: 'application/json',
            CacheControl: 'no-cache',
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
