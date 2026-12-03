var fs = require('fs');
var chai = require('chai');
var expect = chai.expect;
var fx = require('./support/publishFixtures.cjs');

// Story 3.3 (AC 4, 5): two publications against a real S3-compatible test endpoint.
// Runs only if S3_ENDPOINT is set in the process environment (mocha never reads .env).
describe('concurrent publications (test endpoint S3_ENDPOINT)', function () {
    this.timeout(120000);
    var endpoint = (process.env.S3_ENDPOINT || '').trim();
    var bucket = (process.env.S3_TEST_BUCKET || 'genmap-concurrency-test').trim();
    var PREFIXES = ['tilesets/kataster1826/', 'manifests/'];
    var m;
    var sdk;
    var store;
    var consola;
    var level;
    var dirs = [];

    function temp(label) {
        var dir = fx.tempDir(label);
        dirs.push(dir);
        return dir;
    }

    function skipWith(context, reason) {
        console.log('      ' + reason);
        context.skip();
    }

    function statusOf(e) {
        return e && e.$metadata && e.$metadata.httpStatusCode;
    }

    function isConditionalFailure(e) {
        var status = statusOf(e);
        return status === 412 || status === 409;
    }

    // A store that rejects the conditional headers themselves (400, 501) does not support them: skip, not fail.
    function isUnsupported(e) {
        var status = statusOf(e);
        return status === 400 || status === 501 || (e && e.name === 'NotImplemented');
    }

    function unsupportedReason(header, e) {
        return header + ' wird abgelehnt (' + ((e && e.name) || 'Fehler') + ', HTTP ' + statusOf(e) + ')';
    }

    async function send(command) {
        return store.s3.send(command);
    }

    // Returns null if conditional writes work, otherwise the reason.
    async function probe() {
        var key = 'genmap-probe/conditional-write-probe.txt';
        await send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: key }));
        try {
            var first;
            try {
                first = await send(new sdk.PutObjectCommand({ Bucket: bucket, Key: key, Body: 'probe', IfNoneMatch: '*' }));
            }
            catch (e) {
                if (isUnsupported(e)) { return unsupportedReason('If-None-Match', e); }
                throw e;
            }
            try {
                await send(new sdk.PutObjectCommand({ Bucket: bucket, Key: key, Body: 'probe 2', IfNoneMatch: '*' }));
                return 'If-None-Match: * auf ein vorhandenes Objekt wurde angenommen';
            }
            catch (e) {
                if (isUnsupported(e)) { return unsupportedReason('If-None-Match', e); }
                if (!isConditionalFailure(e)) { throw e; }
            }
            try {
                await send(new sdk.PutObjectCommand({ Bucket: bucket, Key: key, Body: 'probe 3', IfMatch: '"0000-not-the-etag"' }));
                return 'If-Match mit falschem ETag wurde angenommen';
            }
            catch (e) {
                if (isUnsupported(e)) { return unsupportedReason('If-Match', e); }
                if (!isConditionalFailure(e)) { throw e; }
            }
            return first.ETag ? null : 'PutObject liefert keinen ETag';
        }
        finally {
            await send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: key }));
        }
    }

    async function clean() {
        for (var prefix of PREFIXES) {
            var token;
            do {
                var response = await send(new sdk.ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
                for (var entry of response.Contents || []) {
                    await send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: entry.Key }));
                }
                token = response.IsTruncated ? response.NextContinuationToken : undefined;
            } while (token);
        }
    }

    async function readObject(key) {
        var response = await send(new sdk.GetObjectCommand({ Bucket: bucket, Key: key }));
        return Buffer.from(await response.Body.transformToByteArray());
    }

    before(async function () {
        if (endpoint === '') {
            return skipWith(this, 'S3_ENDPOINT ist nicht gesetzt, der Test mit einem Test-Speicher wird übersprungen.');
        }
        m = await fx.loadModules();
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
        // the same validation as genmap itself (http(s), host and port only, no AWS host)
        var s3Endpoint = m.publishConfig.readS3Endpoint({ S3_ENDPOINT: endpoint });
        var publicBucket = (process.env.AWS_PUBLIC_BUCKET || '').trim();
        if (publicBucket !== '' && publicBucket === bucket) {
            throw new Error('S3_TEST_BUCKET ist gleich AWS_PUBLIC_BUCKET (' + bucket + '). Dieser Test leert Präfixe des Buckets und läuft nur gegen einen eigenen Test-Bucket.');
        }
        sdk = await import('@aws-sdk/client-s3');
        consola = (await import('consola')).consola;
        level = consola.level;
        consola.level = 0;
        var config = {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
            region: (process.env.AWS_REGION || 'us-east-1').trim(),
            publicBucket: bucket,
            distributionId: '',
            serverUrl: '',
            s3Endpoint: s3Endpoint
        };
        store = { config: config, s3: m.s3Client.createS3Client(config), cloudFront: null };
        try {
            await send(new sdk.HeadBucketCommand({ Bucket: bucket }));
        }
        catch (e) {
            if (statusOf(e) !== 404 && e.name !== 'NotFound' && e.name !== 'NoSuchBucket') { throw e; }
            await send(new sdk.CreateBucketCommand({ Bucket: bucket }));
        }
        var reason = await probe();
        if (reason !== null) {
            return skipWith(this, 'Der Test-Speicher unterstützt kein bedingtes Schreiben (If-Match/If-None-Match), Test übersprungen. (' + reason + ')');
        }
    });

    after(function () {
        if (consola) { consola.level = level; }
        if (store) { store.s3.destroy(); }
    });

    beforeEach(async function () {
        await clean();
    });

    afterEach(function () {
        dirs.forEach(function (dir) { fs.rmSync(dir, { recursive: true, force: true }); });
        dirs = [];
    });

    it('(a) should re-merge a shared tile that another Kreis wrote between our read and our write', async function () {
        var base = temp('base');
        fx.makeTwoKreise(m, base);
        var result = await fx.publishKreis(m, store, 'kreisa', base, temp('backup-a'), async function () {
            await fx.publishKreis(m, store, 'kreisb', base, temp('backup-b'));
            return true;
        });
        expect(result.manifests).to.deep.equal(['kreisa']);
        var tile = await readObject(m.objectKeys.tileKey(fx.SHARED_TILE));
        expect(fx.gemeindenOf(m, tile)).to.deep.equal(['gemeinde-a', 'gemeinde-b']);
    });

    it('(b) should keep the data of both Kreise when they publish truly concurrently', async function () {
        var base = temp('base');
        var kreise = fx.makeTwoKreise(m, base);
        async function publishAll(kreis) {
            await fx.publishKreis(m, store, kreis, base, temp('backup-' + kreis));
            await m.tilejsonRun.publishTilejson(store, fx.tilejsonOptions());
        }
        await Promise.all([publishAll('kreisa'), publishAll('kreisb')]);
        var tile = await readObject(m.objectKeys.tileKey(fx.SHARED_TILE));
        expect(fx.gemeindenOf(m, tile)).to.deep.equal(['gemeinde-a', 'gemeinde-b']);
        expect(fx.gemeindenOf(m, await readObject(m.objectKeys.tileKey('10/531/340')))).to.deep.equal(['gemeinde-a']);
        expect(fx.gemeindenOf(m, await readObject(m.objectKeys.tileKey('10/529/340')))).to.deep.equal(['gemeinde-b']);
        var tilejson = JSON.parse((await readObject(m.objectKeys.TILEJSON_KEY)).toString('utf-8'));
        var a = kreise.a.bbox;
        var b = kreise.b.bbox;
        expect(tilejson.bounds).to.deep.equal([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
    });
});
