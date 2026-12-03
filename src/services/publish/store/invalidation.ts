import { consola } from 'consola'
import { randomBytes } from 'crypto'
import { CreateInvalidationCommand } from '@aws-sdk/client-cloudfront'
import * as accessCheck from '#services/publish/store/accessCheck'
import * as accessProbe from '#services/publish/store/accessProbe'
import type { Store } from '#services/publish/store/s3Client'

function checkPath(path:string):void {
    const star = path.indexOf('*')
    if( path.charAt(0) !== '/' || path === '/*' || (star >= 0 && star !== path.length - 1) ) {
        throw new Error('Ungültiger Pfad für die Auffrischung: ' + path)
    }
}

// One request for all paths. Returns the invalidation id, null if there is nothing to do.
export async function invalidatePaths(store:Store, paths:string[]):Promise<string|null> {
    if( paths.length === 0 ) {
        return null
    }
    paths.forEach(checkPath)
    if( store.config.s3Endpoint ) {
        // a test store is not behind the real CloudFront distribution: never invalidate production from a test run
        consola.info('S3_ENDPOINT ist gesetzt: die Auslieferung (CloudFront) wird nicht aufgefrischt (' + paths.length + (paths.length === 1 ? ' Pfad' : ' Pfade') + ').')
        return null
    }
    try {
        const response = await store.cloudFront.send(new CreateInvalidationCommand({
            DistributionId: store.config.distributionId,
            InvalidationBatch: {
                CallerReference: 'genmap-' + Date.now() + '-' + randomBytes(6).toString('hex'),
                Paths: { Quantity: paths.length, Items: paths.map(p => encodeURI(p)) }
            }
        }))
        const id = response && response.Invalidation ? response.Invalidation.Id : null
        consola.info('Auffrischung der Auslieferung ausgelöst (' + paths.length + (paths.length === 1 ? ' Pfad' : ' Pfade') + (id ? ', Nummer ' + id : '') + ')')
        return id || ''
    }
    catch( e ) {
        const name = (e && (e.name || e.Code || e.code)) || ''
        if( name === 'NoSuchDistribution' ) {
            throw new Error(accessProbe.NO_SUCH_DISTRIBUTION)
        }
        const problem = accessCheck.classifyAwsError(e)
        throw new Error(accessCheck.problemMessage(problem, 'cloudfront:CreateInvalidation (Auffrischen der Auslieferung)', accessCheck.describeError(e)))
    }
}
