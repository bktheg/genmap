import { consola } from 'consola'
import { GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import * as concurrency from '#utils/concurrency'
import * as accessCheck from '#services/publish/store/accessCheck'
import * as objectKeys from '#services/publish/store/objectKeys'
import * as manifestDiff from '#services/publish/merge/manifestDiff'
import type { ContributionManifest } from '#services/publish/contribution/contributionManifest'
import type { Store } from '#services/publish/store/s3Client'

export async function readRemoteManifest(store:Store, kreis:string):Promise<ContributionManifest|null> {
    const key = objectKeys.manifestKey(kreis)
    let text:string|undefined
    try {
        const response = await store.s3.send(new GetObjectCommand({ Bucket: store.config.publicBucket, Key: key }))
        text = response.Body ? await response.Body.transformToString('utf-8') : undefined
    }
    catch( e ) {
        if( accessCheck.isNoSuchKey(e) ) {
            return null
        }
        throw new Error(accessCheck.describeReadFailure(key, e))
    }
    if( text === undefined ) {
        throw new Error('Leere Antwort beim Lesen von ' + key + '.')
    }
    return manifestDiff.parseManifest(text, key)
}

export interface RemoteManifest {
    kreis:string
    manifest:ContributionManifest
}

// All manifests/<kreis>/manifest.json of the public bucket, sorted by Kreis id. A folder without manifest is skipped with a warning.
export async function listRemoteManifests(store:Store):Promise<RemoteManifest[]>{
    const kreise:string[] = []
    let token:string|undefined
    try {
        do {
            const response = await store.s3.send(new ListObjectsV2Command({
                Bucket: store.config.publicBucket,
                Prefix: objectKeys.MANIFEST_PREFIX,
                Delimiter: '/',
                ContinuationToken: token
            }))
            for( const entry of response.CommonPrefixes || [] ) {
                if( !entry.Prefix ) {
                    continue
                }
                const kreis = entry.Prefix.substring(objectKeys.MANIFEST_PREFIX.length).replace(/\/$/, '')
                if( /^[a-z0-9_-]+$/.test(kreis) ) {
                    kreise.push(kreis)
                }
                else {
                    consola.warn('Der Ordner ' + entry.Prefix + ' hat keinen gültigen Kreis-Namen und wird ignoriert.')
                }
            }
            token = response.IsTruncated ? response.NextContinuationToken : undefined
        } while( token )
    }
    catch( e ) {
        throw new Error(accessCheck.describeReadFailure(objectKeys.MANIFEST_PREFIX, e))
    }
    kreise.sort()
    const result:RemoteManifest[] = new Array(kreise.length)
    await concurrency.forEachLimit(kreise, 4, async (kreis, index) => {
        const manifest = await readRemoteManifest(store, kreis)
        if( manifest === null ) {
            consola.warn('Im Ordner ' + objectKeys.MANIFEST_PREFIX + kreis + '/ liegt keine manifest.json, der Kreis wird ignoriert.')
        }
        else {
            result[index] = { kreis, manifest }
        }
    })
    return result.filter(r => !!r)
}
