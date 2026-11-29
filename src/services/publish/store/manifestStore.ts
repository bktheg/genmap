import { GetObjectCommand } from '@aws-sdk/client-s3'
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
