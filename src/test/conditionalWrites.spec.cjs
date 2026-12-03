var fs = require('fs');
var chai = require('chai');
var expect = chai.expect;
var fx = require('./support/publishFixtures.cjs');

// Story 3.3: the conditional-write paths against an in-memory S3 (no endpoint needed).
describe('conditional writes (fake store)', function () {
    this.timeout(20000);
    var m;
    var consola;
    var level;
    var dirs = [];

    function temp(label) {
        var dir = fx.tempDir(label);
        dirs.push(dir);
        return dir;
    }

    before(async function () {
        m = await fx.loadModules();
        consola = (await import('consola')).consola;
        level = consola.level;
        consola.level = 0;
    });

    after(function () {
        consola.level = level;
    });

    afterEach(function () {
        dirs.forEach(function (dir) { fs.rmSync(dir, { recursive: true, force: true }); });
        dirs = [];
    });

    function puts(s3, key) {
        return s3.calls.filter(function (c) { return c.name === 'PutObjectCommand' && c.key === key; });
    }

    async function rejection(promise) {
        try {
            await promise;
        }
        catch (e) {
            return e;
        }
        throw new Error('expected a rejection');
    }

    describe('tileStore.writePublicTile', function () {
        var tile = '10/1/2';

        it('should create a new tile with IfNoneMatch * and replace an existing one with IfMatch of the ETag read', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var key = m.objectKeys.tileKey(tile);
            expect(await m.tileStore.writePublicTile(store, tile, Buffer.from('a'), 'sha-a', null, 60)).to.equal('written');
            var read = await m.tileStore.readPublicTile(store, tile);
            expect(await m.tileStore.writePublicTile(store, tile, Buffer.from('b'), 'sha-b', read.etag, 60)).to.equal('written');
            var calls = puts(s3, key);
            expect(calls).to.have.length(2);
            expect(calls[0].ifNoneMatch).to.equal('*');
            expect(calls[0].ifMatch).to.equal(undefined);
            expect(calls[1].ifMatch).to.equal(read.etag);
            expect(calls[1].ifNoneMatch).to.equal(undefined);
        });

        it('should report a conflict for an existing tile written as new and for a stale ETag', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            await m.tileStore.writePublicTile(store, tile, Buffer.from('a'), 'sha-a', null, 60);
            var read = await m.tileStore.readPublicTile(store, tile);
            expect(await m.tileStore.writePublicTile(store, tile, Buffer.from('x'), 'sha-x', null, 60)).to.equal('conflict');
            await m.tileStore.writePublicTile(store, tile, Buffer.from('b'), 'sha-b', read.etag, 60);
            expect(await m.tileStore.writePublicTile(store, tile, Buffer.from('c'), 'sha-c', read.etag, 60)).to.equal('conflict');
        });

        it('should report 412 and 409 ConditionalRequestConflict as conflict', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var key = m.objectKeys.tileKey(tile);
            s3.failNext(key, 1, 412);
            expect(await m.tileStore.writePublicTile(store, tile, Buffer.from('a'), 'sha-a', null, 60)).to.equal('conflict');
            s3.failNext(key, 1, 409);
            expect(await m.tileStore.writePublicTile(store, tile, Buffer.from('a'), 'sha-a', null, 60)).to.equal('conflict');
            expect(s3.objects.has(key)).to.equal(false);
        });

        it('should throw a German error naming the key on 403', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var key = m.objectKeys.tileKey(tile);
            s3.failNext(key, 1, 403);
            var e = await rejection(m.tileStore.writePublicTile(store, tile, Buffer.from('a'), 'sha-a', null, 60));
            expect(e.message).to.contain(key).and.to.contain('Berechtigung');
        });
    });

    describe('metadataStore.writeMetadata / writeObject', function () {
        it('should create with IfNoneMatch *, replace with IfMatch and report a stale ETag as conflict', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var key = m.objectKeys.metadataKey('gemeinden.json');
            expect(await m.metadataStore.writeMetadata(store, 'gemeinden.json', Buffer.from('{}'), 'sha-1', null)).to.equal('written');
            var head = await m.metadataStore.headMetadata(store, 'gemeinden.json');
            expect(await m.metadataStore.writeMetadata(store, 'gemeinden.json', Buffer.from('{"a":1}'), 'sha-2', head.etag)).to.equal('written');
            expect(await m.metadataStore.writeMetadata(store, 'gemeinden.json', Buffer.from('{"a":2}'), 'sha-3', head.etag)).to.equal('conflict');
            expect(await m.metadataStore.writeMetadata(store, 'gemeinden.json', Buffer.from('{"a":3}'), 'sha-4', null)).to.equal('conflict');
            var calls = puts(s3, key);
            expect(calls[0].ifNoneMatch).to.equal('*');
            expect(calls[1].ifMatch).to.equal(head.etag);
            expect(calls[2].ifMatch).to.equal(head.etag);
            expect(calls[3].ifNoneMatch).to.equal('*');
            expect(s3.objects.get(key).body.toString()).to.equal('{"a":1}');
        });

        it('should treat 409 as conflict and name the key on 403', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var key = m.objectKeys.TILEJSON_KEY;
            s3.failNext(key, 1, 409);
            expect(await m.metadataStore.writeObject(store, key, Buffer.from('{}'), 'sha', null)).to.equal('conflict');
            s3.failNext(key, 1, 403);
            var e = await rejection(m.metadataStore.writeObject(store, key, Buffer.from('{}'), 'sha', null));
            expect(e.message).to.contain(key);
        });
    });

    describe('publishRun', function () {
        it('should re-read and re-merge a shared tile written by another Kreis in between, keeping both Kreise', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var base = temp('base');
            fx.makeTwoKreise(m, base);
            var key = m.objectKeys.tileKey(fx.SHARED_TILE);
            var bRan = false;
            var result = await fx.publishKreis(m, store, 'kreisa', base, temp('backup-a'), async function () {
                // B publishes completely after A read the public tiles and before A writes
                await fx.publishKreis(m, store, 'kreisb', base, temp('backup-b'));
                bRan = true;
                return true;
            });
            expect(bRan).to.equal(true);
            expect(result.manifests).to.deep.equal(['kreisa']);
            var tilePuts = puts(s3, key);
            // B creates, A's create fails (412), A replaces with the ETag of B's tile
            expect(tilePuts).to.have.length(3);
            expect(tilePuts[0].ifNoneMatch).to.equal('*');
            expect(tilePuts[1].ifNoneMatch).to.equal('*');
            expect(tilePuts[2].ifMatch).to.be.a('string');
            expect(tilePuts[2].ifNoneMatch).to.equal(undefined);
            expect(fx.gemeindenOf(m, s3.objects.get(key).body)).to.deep.equal(['gemeinde-a', 'gemeinde-b']);
            expect(s3.objects.has(m.objectKeys.manifestKey('kreisa'))).to.equal(true);
            expect(s3.objects.has(m.objectKeys.manifestKey('kreisb'))).to.equal(true);
        });

        it('should abort after three conflicts naming the tile key and write no manifest', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var base = temp('base');
            fx.makeTwoKreise(m, base);
            var key = m.objectKeys.tileKey(fx.SHARED_TILE);
            s3.failNext(key, 3, 412);
            var e = await rejection(fx.publishKreis(m, store, 'kreisa', base, temp('backup')));
            expect(e.message).to.contain('tilesets/kataster1826/10/530/340.pbf');
            expect(e.message).to.contain('3 Mal');
            expect(e.message).to.contain('Manifest wurde nicht veröffentlicht');
            expect(puts(s3, key)).to.have.length(3);
            expect(s3.objects.has(m.objectKeys.manifestKey('kreisa'))).to.equal(false);
        });

        it('should accept a tile that another Kreis merged into after our write when our features are intact', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var base = temp('base');
            fx.makeTwoKreise(m, base);
            var key = m.objectKeys.tileKey(fx.SHARED_TILE);
            s3.afterNextPut(key, async function () {
                await fx.publishKreis(m, store, 'kreisb', base, temp('backup-b'));
            });
            var result = await fx.publishKreis(m, store, 'kreisa', base, temp('backup-a'));
            expect(result.manifests).to.deep.equal(['kreisa']);
            expect(fx.gemeindenOf(m, s3.objects.get(key).body)).to.deep.equal(['gemeinde-a', 'gemeinde-b']);
            expect(s3.objects.has(m.objectKeys.manifestKey('kreisb'))).to.equal(true);
        });

        it('should abort without manifest when our features were changed after our write', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var base = temp('base');
            fx.makeTwoKreise(m, base);
            var key = m.objectKeys.tileKey(fx.SHARED_TILE);
            var onlyB = fs.readFileSync(require('path').join(base, 'kreisb', '10', '530', '340.pbf'));
            s3.afterNextPut(key, async function () { s3.put(key, onlyB, {}); });
            var e = await rejection(fx.publishKreis(m, store, 'kreisa', base, temp('backup')));
            expect(e.message).to.contain('Manifest wurde nicht veröffentlicht');
            expect(e.message).to.contain('10/530/340');
            expect(s3.objects.has(m.objectKeys.manifestKey('kreisa'))).to.equal(false);
        });

        it('should succeed when the third attempt goes through', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var base = temp('base');
            fx.makeTwoKreise(m, base);
            var key = m.objectKeys.tileKey(fx.SHARED_TILE);
            s3.failNext(key, 2, 409);
            var result = await fx.publishKreis(m, store, 'kreisa', base, temp('backup'));
            expect(result.manifests).to.deep.equal(['kreisa']);
            expect(puts(s3, key)).to.have.length(3);
            expect(fx.gemeindenOf(m, s3.objects.get(key).body)).to.deep.equal(['gemeinde-a']);
        });
    });

    describe('invalidation with S3_ENDPOINT', function () {
        it('should not send any invalidation when the store uses a test endpoint', async function () {
            var invalidation = await fx.loadDist('services/publish/store/invalidation.js');
            var sent = [];
            var store = fx.makeStore(fx.fakeS3());
            store.config.s3Endpoint = 'http://localhost:9090';
            store.config.distributionId = 'EPRODUCTION';
            store.cloudFront = { send: async function (command) { sent.push(command); return {}; } };
            expect(await invalidation.invalidatePaths(store, ['/tilesets/kataster1826/tilejson.json'])).to.equal(null);
            expect(sent).to.have.length(0);
            store.config.s3Endpoint = null;
            await invalidation.invalidatePaths(store, ['/tilesets/kataster1826/tilejson.json']);
            expect(sent).to.have.length(1);
        });
    });

    describe('tilejsonRun.publishTilejson', function () {
        function putManifest(s3, manifest) {
            s3.put(m.objectKeys.manifestKey(manifest.kreis), m.contributionManifest.manifestText(manifest));
        }

        function storedBounds(s3) {
            return JSON.parse(s3.objects.get(m.objectKeys.TILEJSON_KEY).body.toString('utf-8')).bounds;
        }

        it('should read the tilejson ETag before listing the manifests in every attempt', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var kreise = fx.makeTwoKreise(m, temp('base'));
            putManifest(s3, kreise.a);
            s3.failNext(m.objectKeys.TILEJSON_KEY, 1, 412);
            var result = await m.tilejsonRun.publishTilejson(store, fx.tilejsonOptions());
            expect(result.written).to.equal(true);
            var order = s3.calls.filter(function (c) {
                return (c.name === 'HeadObjectCommand' && c.key === m.objectKeys.TILEJSON_KEY) || (c.name === 'ListObjectsV2Command' && c.prefix === 'manifests/');
            }).map(function (c) { return c.name; });
            // attempt 1: head, list (write 412); attempt 2: head, list (write); then the read-back head
            expect(order).to.deep.equal(['HeadObjectCommand', 'ListObjectsV2Command', 'HeadObjectCommand', 'ListObjectsV2Command', 'HeadObjectCommand']);
            expect(storedBounds(s3)).to.deep.equal(kreise.a.bbox);
        });

        it('should not lose the bounds of a Kreis that published between our listing and our write', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var kreise = fx.makeTwoKreise(m, temp('base'));
            putManifest(s3, kreise.a);
            s3.put(m.objectKeys.TILEJSON_KEY, fx.tilejsonOptions().renderTilejson([-180, -85.0511, 180, 85.0511]), { sha256: 'old' });
            var attempts = [];
            var result = await m.tilejsonRun.publishTilejson(store, fx.tilejsonOptions({
                afterManifests: async function (attempt) {
                    attempts.push(attempt);
                    if (attempt === 1) {
                        putManifest(s3, kreise.b);
                        await m.tilejsonRun.publishTilejson(store, fx.tilejsonOptions());
                    }
                }
            }));
            expect(attempts).to.deep.equal([1, 2]);
            expect(result.state).to.equal('unchanged');
            expect(storedBounds(s3)).to.deep.equal([6.5, 50.5, 7.5, 51.5]);
        });

        it('should accept a tilejson written by someone else after ours when its bounds contain ours', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var kreise = fx.makeTwoKreise(m, temp('base'));
            putManifest(s3, kreise.a);
            s3.afterNextPut(m.objectKeys.TILEJSON_KEY, async function () {
                putManifest(s3, kreise.b);
                await m.tilejsonRun.publishTilejson(store, fx.tilejsonOptions());
            });
            var result = await m.tilejsonRun.publishTilejson(store, fx.tilejsonOptions());
            expect(result.written).to.equal(true);
            expect(JSON.parse(result.text).bounds).to.deep.equal([6.5, 50.5, 7.5, 51.5]);
            expect(storedBounds(s3)).to.deep.equal([6.5, 50.5, 7.5, 51.5]);
        });

        it('should fail the read-back check when a later tilejson does not contain our bounds', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var kreise = fx.makeTwoKreise(m, temp('base'));
            putManifest(s3, kreise.a);
            s3.afterNextPut(m.objectKeys.TILEJSON_KEY, async function () {
                s3.put(m.objectKeys.TILEJSON_KEY, fx.tilejsonOptions().renderTilejson(kreise.b.bbox), { sha256: 'other' });
            });
            var e = await rejection(m.tilejsonRun.publishTilejson(store, fx.tilejsonOptions()));
            expect(e.message).to.contain('tilesets/kataster1826/tilejson.json');
            expect(e.message).to.contain('nach dem Schreiben');
        });

        it('should abort after three conflicts naming the tilejson key', async function () {
            var s3 = fx.fakeS3();
            var store = fx.makeStore(s3);
            var kreise = fx.makeTwoKreise(m, temp('base'));
            putManifest(s3, kreise.a);
            s3.failNext(m.objectKeys.TILEJSON_KEY, 3, 412);
            var e = await rejection(m.tilejsonRun.publishTilejson(store, fx.tilejsonOptions()));
            expect(e.message).to.contain('tilesets/kataster1826/tilejson.json');
            expect(e.message).to.contain('3 Mal');
            expect(s3.objects.has(m.objectKeys.TILEJSON_KEY)).to.equal(false);
        });
    });
});
