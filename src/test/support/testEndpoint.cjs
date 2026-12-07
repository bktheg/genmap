// Shared helpers for specs that run against an S3-compatible test endpoint (S3_ENDPOINT): concurrentPublish.spec.cjs and
// twoContributors.spec.cjs. No describe here, mocha loading it is harmless. Never reads .env: the endpoint and its keys
// come from the process environment only.
var crypto = require('crypto');

var PREFIXES = ['tilesets/kataster1826/', 'manifests/'];
// the production bucket (memory rule "live website"): a test bucket must never have this name
var PRODUCTION_BUCKET = 'dortmund1826.de';

function statusOf(e) {
    return e && e.$metadata && e.$metadata.httpStatusCode;
}

// Returns the validated endpoint or throws: AWS hosts and invalid addresses are refused, with the same validation as genmap itself.
function checkEndpoint(m, endpoint) {
    var host = '';
    try {
        host = new URL(endpoint).hostname;
    }
    catch (e) {
        host = '';
    }
    if (host === '' || m.publishConfig.isAwsHost(host)) {
        throw new Error('S3_ENDPOINT zeigt auf AWS oder ist keine gültige Adresse (' + endpoint + '). Dieser Test läuft nur gegen einen Test-Speicher, niemals gegen den echten.');
    }
    return m.publishConfig.readS3Endpoint({ S3_ENDPOINT: endpoint });
}

// Refuses test bucket names that equal the production bucket (AWS_PUBLIC_BUCKET of the process, if set, and the known name).
function checkTestBuckets(buckets, variable) {
    var publicBucket = (process.env.AWS_PUBLIC_BUCKET || '').trim().toLowerCase();
    buckets.forEach(function (bucket) {
        var lower = bucket.toLowerCase();
        if (lower === PRODUCTION_BUCKET || (publicBucket !== '' && publicBucket === lower)) {
            throw new Error(variable + ' ergibt den Namen des echten Speichers (' + bucket + '). Dieser Test leert Präfixe des Buckets und läuft nur gegen einen eigenen Test-Bucket.');
        }
        if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
            throw new Error(variable + ' ergibt einen ungültigen Bucket-Namen (' + bucket + '): 3 bis 63 Zeichen, nur Kleinbuchstaben, Ziffern, Punkt und Bindestrich (inklusive Endung wie -a-b).');
        }
    });
}

// The keys of the test endpoint: always fixed test values (any value works for S3Mock), or S3_TEST_ACCESS_KEY_ID / S3_TEST_SECRET_ACCESS_KEY.
// The AWS_* variables of the process (the real keys of genmap) are never read, so they cannot reach the test endpoint.
function testCredentials() {
    return {
        accessKeyId: (process.env.S3_TEST_ACCESS_KEY_ID || 'test').trim(),
        secretAccessKey: (process.env.S3_TEST_SECRET_ACCESS_KEY || 'test').trim(),
        region: 'us-east-1'
    };
}

function createStore(m, s3Endpoint, bucket) {
    var credentials = testCredentials();
    var config = {
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
        region: credentials.region,
        publicBucket: bucket,
        distributionId: '',
        serverUrl: '',
        s3Endpoint: s3Endpoint
    };
    return { config: config, s3: m.s3Client.createS3Client(config), cloudFront: null };
}

// HeadBucket, create only on 404.
async function ensureBucket(sdk, s3, bucket) {
    try {
        await s3.send(new sdk.HeadBucketCommand({ Bucket: bucket }));
    }
    catch (e) {
        if (statusOf(e) !== 404 && !(e && (e.name === 'NotFound' || e.name === 'NoSuchBucket'))) { throw e; }
        await s3.send(new sdk.CreateBucketCommand({ Bucket: bucket }));
    }
}

// All objects under prefix (paginated): [{ Key, ETag, LastModified }].
async function listObjects(sdk, s3, bucket, prefix) {
    var result = [];
    var token;
    do {
        var response = await s3.send(new sdk.ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
        (response.Contents || []).forEach(function (entry) {
            result.push({ Key: entry.Key, ETag: entry.ETag, LastModified: entry.LastModified });
        });
        token = response.IsTruncated ? response.NextContinuationToken : undefined;
    } while (token);
    return result;
}

// Deletes everything under the given prefixes (default: tileset and manifests), nothing else.
async function emptyPrefixes(sdk, s3, bucket, prefixes) {
    for (var prefix of prefixes || PREFIXES) {
        for (var entry of await listObjects(sdk, s3, bucket, prefix)) {
            await s3.send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: entry.Key }));
        }
    }
}

async function readObject(sdk, s3, bucket, key) {
    var response = await s3.send(new sdk.GetObjectCommand({ Bucket: bucket, Key: key }));
    return Buffer.from(await response.Body.transformToByteArray());
}

// key -> { sha256, etag, lastModified } of every object under the prefixes (default: tileset and manifests).
async function snapshot(sdk, s3, bucket, prefixes) {
    var result = new Map();
    for (var prefix of prefixes || PREFIXES) {
        for (var entry of await listObjects(sdk, s3, bucket, prefix)) {
            var bytes = await readObject(sdk, s3, bucket, entry.Key);
            result.set(entry.Key, {
                sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
                etag: entry.ETag,
                lastModified: entry.LastModified ? new Date(entry.LastModified).getTime() : null
            });
        }
    }
    return result;
}

module.exports = {
    PREFIXES: PREFIXES,
    PRODUCTION_BUCKET: PRODUCTION_BUCKET,
    statusOf: statusOf,
    checkEndpoint: checkEndpoint,
    checkTestBuckets: checkTestBuckets,
    testCredentials: testCredentials,
    createStore: createStore,
    ensureBucket: ensureBucket,
    listObjects: listObjects,
    emptyPrefixes: emptyPrefixes,
    readObject: readObject,
    snapshot: snapshot
};
