import { consola } from 'consola'
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3'
import { CreateInvalidationCommand } from '@aws-sdk/client-cloudfront'
import * as accessCheck from '#services/publish/store/accessCheck'
import { METADATA_PREFIX, TILESET_PREFIX } from '#services/publish/store/objectKeys'
import type { Store } from '#services/publish/store/s3Client'

export const PROBE_FILE = '.publish-check'
export const NO_SUCH_DISTRIBUTION = 'Die Auslieferung existiert nicht, bitte AWS_CLOUDFRONT_DISTRIBUTION_ID prüfen.'

export interface AccessCheckResult {
    name:string
    ok:boolean
    message:string
}

export interface AccessReport {
    checks:AccessCheckResult[]
    stoppedEarly:boolean
}

type Probe = () => Promise<AccessCheckResult>

function errorName(error:any):string {
    return (error && (error.name || error.Code || error.code)) || ''
}

function failure(name:string, what:string, error:any):AccessCheckResult {
    const problem = accessCheck.classifyAwsError(error)
    consola.debug('Fehler bei "' + name + '":', error)
    return { name, ok: false, message: accessCheck.problemMessage(problem, what, accessCheck.describeError(error)) }
}

async function checkRead(store:Store):Promise<AccessCheckResult> {
    const name = 'Lesen im öffentlichen Kachelset'
    await store.s3.send(new ListObjectsV2Command({
        Bucket: store.config.publicBucket,
        Prefix: TILESET_PREFIX,
        MaxKeys: 1
    }))
    return { name, ok: true, message: 'ok' }
}

// Reading a key that does not exist: 404 NoSuchKey means GetObject is allowed, 403 means it is missing.
async function checkReadObject(store:Store, key:string):Promise<AccessCheckResult> {
    const name = 'Lesen von Dateien im öffentlichen Kachelset'
    try {
        await store.s3.send(new GetObjectCommand({ Bucket: store.config.publicBucket, Key: key }))
    }
    catch( e ) {
        if( accessCheck.isNoSuchKey(e) ) {
            return { name, ok: true, message: 'ok' }
        }
        throw e
    }
    return { name, ok: true, message: 'ok' }
}

// A conditional write against an ETag that never exists: S3 authorises before it checks the
// precondition, so success of the authorisation shows up as 412/404 and nothing is written.
async function checkWrite(store:Store, name:string, key:string, what:string):Promise<AccessCheckResult> {
    try {
        await store.s3.send(new PutObjectCommand({
            Bucket: store.config.publicBucket,
            Key: key,
            Body: Buffer.alloc(0),
            IfMatch: '"publish-check"'
        }))
    }
    catch( e ) {
        const code = errorName(e)
        const status = e && e.$metadata && e.$metadata.httpStatusCode
        if( code === 'PreconditionFailed' || code === 'NoSuchKey' || status === 412 ) {
            return { name, ok: true, message: 'ok' }
        }
        throw e
    }
    return {
        name,
        ok: false,
        message: 'Unerwartet wurde die Testdatei ' + key + ' geschrieben. Bitte dem Betreuer melden.'
    }
}

// The files in the old format at the bucket root: listing each of them (nothing is read or changed)
const LEGACY_PREFIXES = ['admin.json', 'allparzellen.json', 'eigentuemer.json', 'bezeichnungen.json', 'parzellen_', 'mutterrollen_', 'haeuserbuch_']

async function checkLegacyList(store:Store, name:string):Promise<AccessCheckResult> {
    for( const prefix of LEGACY_PREFIXES ) {
        await store.s3.send(new ListObjectsV2Command({ Bucket: store.config.publicBucket, Prefix: prefix, MaxKeys: 1 }))
    }
    return { name, ok: true, message: 'ok' }
}

async function checkInvalidation(store:Store):Promise<AccessCheckResult> {
    const name = 'Auffrischen der Auslieferung (CloudFront)'
    try {
        await store.cloudFront.send(new CreateInvalidationCommand({
            DistributionId: store.config.distributionId,
            InvalidationBatch: {
                CallerReference: 'publish-check-' + Date.now(),
                Paths: { Quantity: 1, Items: ['publish-check-ohne-schraegstrich'] }
            }
        }))
    }
    catch( e ) {
        const code = errorName(e)
        if( code === 'InvalidArgument' || code === 'MalformedXML' || code === 'InvalidParameter' ) {
            return { name, ok: true, message: 'ok' }
        }
        if( code === 'NoSuchDistribution' ) {
            return { name, ok: false, message: NO_SUCH_DISTRIBUTION }
        }
        throw e
    }
    return {
        name,
        ok: false,
        message: 'Unerwartet wurde eine Auffrischung ausgelöst. Bitte dem Betreuer melden.'
    }
}

export async function checkAccess(store:Store, kreise:string[]):Promise<AccessReport> {
    const probes:{ name:string, what:string, run:Probe }[] = [
        { name: 'Lesen im öffentlichen Kachelset', what: 'Lesen unter ' + TILESET_PREFIX, run: () => checkRead(store) },
        {
            name: 'Lesen von Dateien im öffentlichen Kachelset',
            what: 'Lesen von Dateien unter ' + TILESET_PREFIX,
            run: () => checkReadObject(store, TILESET_PREFIX + PROBE_FILE)
        },
        {
            name: 'Schreiben im öffentlichen Kachelset',
            what: 'Schreiben unter ' + TILESET_PREFIX,
            run: () => checkWrite(store, 'Schreiben im öffentlichen Kachelset', TILESET_PREFIX + PROBE_FILE, 'Schreiben unter ' + TILESET_PREFIX)
        }
    ]
    kreise.forEach(kreis => {
        const name = 'Schreiben der Kreis-Übersicht ' + kreis
        const prefix = 'manifests/' + kreis + '/'
        probes.push({ name, what: 'Schreiben unter ' + prefix, run: () => checkWrite(store, name, prefix + PROBE_FILE, 'Schreiben unter ' + prefix) })
        // metadata/index.json itself is never probed: a store that ignores the condition would empty it
        const fragmentName = 'Schreiben der Metadaten-Fragmente ' + kreis
        const fragmentPrefix = METADATA_PREFIX + kreis + '/'
        probes.push({ name: fragmentName, what: 'Schreiben unter ' + fragmentPrefix, run: () => checkWrite(store, fragmentName, fragmentPrefix + PROBE_FILE, 'Schreiben unter ' + fragmentPrefix) })
    })
    if( kreise.length > 0 ) {
        const listName = 'Auflisten der Dateien im alten Format'
        probes.push({ name: listName, what: 'Auflisten der Dateien im alten Format', run: () => checkLegacyList(store, listName) })
        // never probe a real file name
        const writeName = 'Schreiben der Dateien im alten Format'
        const probeKey = 'parzellen_' + PROBE_FILE
        probes.push({ name: writeName, what: 'Schreiben unter parzellen_', run: () => checkWrite(store, writeName, probeKey, 'Schreiben unter parzellen_') })
    }
    probes.push({
        name: 'Auffrischen der Auslieferung (CloudFront)',
        what: 'Auffrischen der Auslieferung (CloudFront)',
        run: () => checkInvalidation(store)
    })

    const report:AccessReport = { checks: [], stoppedEarly: false }
    for( const probe of probes ) {
        try {
            report.checks.push(await probe.run())
        }
        catch( e ) {
            const problem = accessCheck.classifyAwsError(e)
            report.checks.push(failure(probe.name, probe.what, e))
            if( accessCheck.isGlobalProblem(problem) ) {
                report.stoppedEarly = true
                break
            }
        }
    }
    return report
}
