import { consola } from 'consola'
import { S3Client } from '@aws-sdk/client-s3'
import { CloudFrontClient } from '@aws-sdk/client-cloudfront'
import * as publishConfig from '#services/publish/store/publishConfig'

const MAX_ATTEMPTS = 3
const REQUEST_HANDLER = { connectionTimeout: 10000, requestTimeout: 30000 }

export interface Store {
    config:publishConfig.PublishConfig
    s3:S3Client
    cloudFront:CloudFrontClient
}

export function createS3Client(config:publishConfig.PublishConfig):S3Client {
    return new S3Client({
        region: config.region,
        ...publishConfig.s3EndpointOptions(config),
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
        useFipsEndpoint: false,
        useDualstackEndpoint: false,
        maxAttempts: MAX_ATTEMPTS,
        requestHandler: REQUEST_HANDLER
    })
}

export function createCloudFrontClient(config:publishConfig.PublishConfig):CloudFrontClient {
    return new CloudFrontClient({
        region: 'us-east-1',
        endpoint: 'https://cloudfront.amazonaws.com',
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
        useFipsEndpoint: false,
        useDualstackEndpoint: false,
        maxAttempts: MAX_ATTEMPTS,
        requestHandler: REQUEST_HANDLER
    })
}

let store:Store = null

export function getStore():Store {
    if( !store ) {
        const config = publishConfig.readPublishConfig(process.env)
        if( config.s3Endpoint ) {
            consola.warn('S3_ENDPOINT ist gesetzt: es wird NICHT der echte Speicher verwendet, sondern ' + config.s3Endpoint + ' (nur für Tests).')
        }
        const s3 = createS3Client(config)
        try {
            store = { config, s3, cloudFront: createCloudFrontClient(config) }
        }
        catch( e ) {
            s3.destroy()
            throw e
        }
    }
    return store
}

export function destroyStore():void {
    if( store ) {
        store.s3.destroy()
        store.cloudFront.destroy()
        store = null
    }
}
