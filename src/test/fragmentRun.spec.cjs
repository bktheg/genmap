var expect = require('chai').expect;
var fx = require('./support/publishFixtures.cjs');
var fs = require('fs');
var os = require('os');
var path = require('path');
var crypto = require('crypto');
var mf;
var w;
var fsrc;
var run;
var plan;
var keys;
var consola;

var ring = function (x0, y0, x1, y1) { return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]; };
var GEMEINDEN = { k1: ['zeta'], k2: ['xx'], k3: ['yy'] };

function legacy() {
    return {
        admin: {
            k: ['k1', 'k2', 'k3'].map(function (k) { return { i: k, n: k, a: [] }; }),
            b: [{ i: 'bz', k: 'k1', n: 'Z' }, { i: 'bx', k: 'k2', n: 'X' }, { i: 'by', k: 'k3', n: 'Y' }],
            g: [
                { i: 'zeta', b: 'bz', n: 'Zeta', bb: ring(7.1, 51.1, 7.3, 51.3), hb: false },
                { i: 'xx', b: 'bx', n: 'XX', bb: ring(8, 52, 9, 53), hb: false },
                { i: 'yy', b: 'by', n: 'YY', bb: ring(6, 50, 6.5, 50.5), hb: false }
            ],
            f: [{ g: 'zeta', n: 1, name: 'a', box: ring(7.1, 51.1, 7.2, 51.2) }, { g: 'xx', n: 1, name: 'c', box: ring(8, 52, 9, 53) }]
        },
        allparzellen: { zeta: { 1: [{ n: '2', a: 'b', p: [7, 51] }] } },
        eigentuemer: { zeta: [{ id: 'a', n: 'A' }] },
        bezeichnungen: [{ g: 'zeta', f: 1, n: 'a', t: 1, l: [1, 1] }]
    };
}

var NO_PER_GEMEINDE = { parzellen: [], mutterrollen: new Map(), haeuserbuch: new Map() };

function sha(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }

function writeKreis(base, kreis, change) {
    var data = legacy();
    if( change ) { change(data); }
    var files = mf.buildKreisFiles(kreis, data, NO_PER_GEMEINDE);
    files.set('parzellen_' + GEMEINDEN[kreis][0] + '_1.json', '[]');
    w.writeKreisFragments(base, kreis, JSON.parse(files.get('admin.json')), files);
}

function dirOf(base, kreis) { return path.join(base, 'out_metadata_kreise', kreis); }

// Puts the fragment folder of a Kreis into the store, as if its contributor had published it
function publishFolder(s3, base, kreis) {
    fs.readdirSync(dirOf(base, kreis)).forEach(function (name) {
        var bytes = fs.readFileSync(path.join(dirOf(base, kreis), name));
        s3.put(keys.fragmentKey(kreis, name), bytes, { sha256: sha(bytes) });
    });
}

describe('fragmentRun', function () {
    var base;
    var other;
    var s3;
    var store;
    var warnings;
    var level;

    before(async function () {
        mf = await fx.loadDist('services/map/kataster/metadataFragments.js');
        w = await fx.loadDist('services/map/kataster/kreisFragmentWriter.js');
        fsrc = await fx.loadDist('services/publish/merge/fragmentSource.js');
        run = await fx.loadDist('services/publish/merge/fragmentRun.js');
        plan = await fx.loadDist('services/publish/merge/fragmentPlan.js');
        keys = await fx.loadDist('services/publish/store/objectKeys.js');
        consola = require('consola').consola;
        level = consola.level;
        consola.level = -999;
    });
    after(function () { consola.level = level; });

    beforeEach(function () {
        base = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-fragment-run-'));
        other = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-fragment-other-'));
        writeKreis(base, 'k1');
        writeKreis(other, 'k2');
        s3 = fx.fakeS3();
        store = fx.makeStore(s3, 'b');
    });
    afterEach(function () {
        fs.rmSync(base, { recursive: true, force: true });
        fs.rmSync(other, { recursive: true, force: true });
    });

    function options(kreise) {
        return { kreise: kreise || ['k1'], dir: path.join(base, 'out_metadata_kreise'), gemeinden: GEMEINDEN, format: 'v2' };
    }
    function puts() { return s3.calls.filter(function (c) { return c.name === 'PutObjectCommand'; }); }
    async function publishOnce(extra) {
        var prepared = await run.prepare(store, options());
        var written = [];
        var result = await run.publish(store, prepared, Object.assign({ writtenPaths: written }, extra));
        return { prepared: prepared, result: result, paths: written };
    }
    function indexOfStore() { return JSON.parse(s3.objects.get(keys.METADATA_INDEX_KEY).body.toString('utf8')); }
    async function failure(promise) {
        try { await promise; }
        catch( e ) { return e; }
        throw new Error('expected an error');
    }

    it('should upload all files in the required order, the manifest last and the index after it', async function () {
        var first = await publishOnce();
        expect(puts().map(function (c) { return c.key; }).slice(-3)).to.deep.equal(
            ['metadata/k1/admin.json', 'metadata/k1/manifest.json', 'metadata/index.json']);
        expect(puts()).to.have.length(7);
        expect(puts().every(function (c) { return c.ifNoneMatch === '*'; })).to.equal(true);
        expect(first.paths).to.deep.equal(puts().map(function (c) { return '/' + c.key; }));
        expect(first.result.problems).to.deep.equal([]);
        expect(indexOfStore().s).to.deep.equal([{ k: 'k1', p: 'metadata/k1/', h: sha(fs.readFileSync(path.join(dirOf(base, 'k1'), 'admin.json'))) }]);
        expect(run.changedPaths(first.prepared).slice().sort()).to.deep.equal(first.paths.slice().sort());
    });

    async function collectProgress(action) {
        var esm = (await import('consola')).consola;
        var original = { start: esm.start, info: esm.info };
        var lines = [];
        esm.start = esm.info = function (text) { lines.push(String(text)); };
        try { await action(); }
        finally { esm.start = original.start; esm.info = original.info; }
        return lines;
    }

    function addFiles(count) {
        var files = mf.buildKreisFiles('k1', legacy(), NO_PER_GEMEINDE);
        for( var i = 1; i <= count; i++ ) { files.set('parzellen_zeta_' + i + '.json', '[]'); }
        w.writeKreisFragments(base, 'k1', JSON.parse(files.get('admin.json')), files);
    }

    it('should report the progress of a larger upload in a few lines', async function () {
        addFiles(40);
        var lines = await collectProgress(function () { return publishOnce(); });
        var total = puts().length - 1;
        expect(lines).to.deep.equal([
            'Kreis k1: schreibe die Metadaten-Fragmente (' + total + ' Dateien)',
            'Kreis k1: ' + Math.ceil(total / 2) + ' von ' + total + ' Dateien geschrieben',
            'Kreis k1: prüfe die geschriebenen Dateien',
            'Berechne den Metadaten-Index'
        ]);
    });

    it('should not report a halfway line for a small upload', async function () {
        var lines = await collectProgress(function () { return publishOnce(); });
        expect(lines.filter(function (l) { return l.indexOf(' von ') >= 0; })).to.deep.equal([]);
        expect(lines).to.have.length(3);
    });

    it('should report no progress if there is nothing to write', async function () {
        await publishOnce();
        var lines = await collectProgress(function () { return publishOnce(); });
        expect(lines).to.deep.equal([]);
    });

    it('should write nothing in a second run', async function () {
        await publishOnce();
        s3.calls.length = 0;
        var second = await publishOnce();
        expect(puts()).to.deep.equal([]);
        expect(second.paths).to.deep.equal([]);
        expect(run.hasChanges(second.prepared)).to.equal(false);
        expect(second.result.indexText).to.equal(s3.objects.get(keys.METADATA_INDEX_KEY).body.toString('utf8'));
    });

    it('should write only the changed file and the manifest', async function () {
        await publishOnce();
        writeKreis(base, 'k1', function (data) { data.eigentuemer.zeta[0].n = 'B'; });
        s3.calls.length = 0;
        await publishOnce();
        expect(puts().map(function (c) { return c.key; })).to.deep.equal(['metadata/k1/eigentuemer.json', 'metadata/k1/manifest.json']);
        expect(puts().every(function (c) { return !!c.ifMatch; })).to.equal(true);
    });

    it('should build the index from the local own Kreis and the published others', async function () {
        publishFolder(s3, other, 'k2');
        await publishOnce();
        expect(indexOfStore().s.map(function (e) { return e.k; })).to.deep.equal(['k1', 'k2']);
        expect(indexOfStore().g.map(function (g) { return g.i; })).to.deep.equal(['xx', 'zeta']);
    });

    it('should not publish a local Kreis that was not requested', async function () {
        writeKreis(base, 'k3');
        await publishOnce();
        expect(puts().filter(function (c) { return c.key.indexOf('metadata/k3/') === 0; })).to.deep.equal([]);
        expect(indexOfStore().s.map(function (e) { return e.k; })).to.deep.equal(['k1']);
    });

    it('should only read in prepare and report orphans without deleting them', async function () {
        s3.put('metadata/k1/parzellen_old_9.json', Buffer.from('[]'), {});
        var prepared = await run.prepare(store, options());
        expect(puts()).to.deep.equal([]);
        var lines = run.planLines(prepared, false);
        expect(lines[0]).to.equal('Metadaten-Fragmente Kreis k1: neu: 6, geändert: 0, unverändert: 0, nicht mehr erzeugt: 1');
        expect(lines).to.include('nicht mehr erzeugt metadata/k1/parzellen_old_9.json');
        expect(lines[lines.length - 1]).to.equal('Metadaten-Index (metadata/index.json): neu');
        await run.publish(store, prepared);
        expect(s3.objects.has('metadata/k1/parzellen_old_9.json')).to.equal(true);
        expect(s3.calls.filter(function (c) { return c.name === 'DeleteObjectCommand'; })).to.deep.equal([]);
    });

    it('should not ask the store about objects that are not listed', async function () {
        await run.prepare(store, options());
        expect(s3.calls.filter(function (c) { return c.name === 'HeadObjectCommand'; })).to.deep.equal([]);
    });

    it('should never write a key outside metadata/', async function () {
        publishFolder(s3, other, 'k2');
        await publishOnce();
        expect(puts().every(function (c) { return c.key.indexOf('metadata/') === 0; })).to.equal(true);
    });

    var damages = {
        'a changed file': function () { fs.appendFileSync(path.join(dirOf(base, 'k1'), 'parzellen_zeta_1.json'), ' '); },
        'a missing file': function () { fs.rmSync(path.join(dirOf(base, 'k1'), 'eigentuemer.json')); },
        'a foreign file name': function () {
            var file = path.join(dirOf(base, 'k1'), 'manifest.json');
            var manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
            manifest.files['notes.json'] = 'a';
            fs.writeFileSync(file, JSON.stringify(manifest));
        },
        'an unreadable manifest': function () { fs.writeFileSync(path.join(dirOf(base, 'k1'), 'manifest.json'), 'kaputt'); },
        'an inconsistent fragment': function () {
            var admin = JSON.parse(fs.readFileSync(path.join(dirOf(base, 'k1'), 'admin.json'), 'utf8'));
            admin.g[0].b = 'nirgends';
            var text = JSON.stringify(admin);
            var file = path.join(dirOf(base, 'k1'), 'manifest.json');
            var manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
            manifest.files['admin.json'] = sha(text);
            fs.writeFileSync(path.join(dirOf(base, 'k1'), 'admin.json'), text);
            fs.writeFileSync(file, JSON.stringify(manifest));
        }
    };
    Object.keys(damages).forEach(function (what) {
        it('should abort before any write for ' + what + ' of the own Kreis', async function () {
            damages[what]();
            var error = await failure(run.prepare(store, options()));
            expect(error.message).to.contain('"k1"').and.to.contain('genmap metadata').and.to.contain('nichts veröffentlicht');
            expect(puts()).to.deep.equal([]);
        });
    });

    it('should abort before any write if an own id is used by a published Kreis', async function () {
        writeKreis(other, 'k2', function (data) { data.admin.b[1].i = 'bz'; data.admin.g[1].b = 'bz'; });
        publishFolder(s3, other, 'k2');
        var error = await failure(run.prepare(store, options()));
        expect(error.message).to.contain('nichts veröffentlicht').and.to.contain('Bürgermeisterei "bz"');
        expect(puts()).to.deep.equal([]);
    });

    it('should return null and touch nothing if the Kreis has no local manifest', async function () {
        fs.rmSync(path.join(dirOf(base, 'k1'), 'manifest.json'));
        expect(await run.prepare(store, options())).to.equal(null);
        expect(await run.prepare(store, { kreise: ['k1'], dir: path.join(base, 'fehlt'), gemeinden: GEMEINDEN })).to.equal(null);
        expect(s3.calls).to.deep.equal([]);
    });

    it('should keep the published fragments of a requested Kreis without local manifest in the index', async function () {
        publishFolder(s3, other, 'k2');
        var prepared = await run.prepare(store, options(['k1', 'k2']));
        await run.publish(store, prepared);
        expect(puts().filter(function (c) { return c.key.indexOf('metadata/k2/') === 0; })).to.deep.equal([]);
        expect(indexOfStore().s.map(function (e) { return e.k; })).to.deep.equal(['k1', 'k2']);
    });

    it('should publish the own fragments but not the index if another Kreis cannot be verified', async function () {
        publishFolder(s3, other, 'k2');
        s3.put('metadata/k2/admin.json', Buffer.from('{}'), {});
        var out = await publishOnce();
        expect(out.prepared.indexState).to.equal(null);
        expect(out.result.indexText).to.equal(null);
        expect(out.result.problems.join()).to.contain('"k2"').and.to.contain('später wiederholen');
        expect(s3.objects.has('metadata/k1/manifest.json')).to.equal(true);
        expect(s3.objects.has(keys.METADATA_INDEX_KEY)).to.equal(false);
    });

    it('should skip a published Kreis without manifest', async function () {
        publishFolder(s3, other, 'k2');
        s3.objects.delete('metadata/k2/manifest.json');
        var out = await publishOnce();
        expect(out.result.problems).to.deep.equal([]);
        expect(indexOfStore().s.map(function (e) { return e.k; })).to.deep.equal(['k1']);
    });

    it('should recompute the index with the other Kreise after a conflict', async function () {
        writeKreis(other, 'k3');
        var out = await publishOnce({ beforeIndexWrite: async function (attempt) {
            if( attempt === 1 ) {
                publishFolder(s3, other, 'k3');
                s3.put(keys.METADATA_INDEX_KEY, Buffer.from('{"s":[]}'), {});
            }
        } });
        expect(out.result.problems).to.deep.equal([]);
        expect(indexOfStore().s.map(function (e) { return e.k; })).to.deep.equal(['k1', 'k3']);
    });

    it('should give up after 3 conflicts and keep the paths that were already written', async function () {
        var prepared = await run.prepare(store, options());
        var paths = [];
        s3.failNext(keys.METADATA_INDEX_KEY, 3, 412);
        var error = await failure(run.publish(store, prepared, { writtenPaths: paths }));
        expect(error.message).to.contain('3 Mal');
        expect(paths).to.have.length(6);
    });

    it('should abort without retry if a fragment was changed by someone else', async function () {
        var prepared = await run.prepare(store, options());
        s3.failNext('metadata/k1/admin.json', 1, 412);
        var error = await failure(run.publish(store, prepared));
        expect(error.message).to.contain('metadata/k1/admin.json');
        expect(s3.objects.has('metadata/k1/manifest.json')).to.equal(false);
        expect(puts().filter(function (c) { return c.key === 'metadata/k1/admin.json'; })).to.have.length(1);
        await publishOnce();
        expect(s3.objects.has('metadata/k1/manifest.json')).to.equal(true);
    });

    async function collectWarnings(action) {
        // the built modules import consola as ESM, another instance than the one of require
        var esm = (await import('consola')).consola;
        var original = esm.warn;
        var lines = [];
        esm.warn = function (text) { lines.push(String(text)); };
        try { await action(); }
        finally { esm.warn = original; }
        return lines.join('\n');
    }

    it('should warn if a requested Kreis has no local manifest', async function () {
        fs.rmSync(path.join(dirOf(base, 'k1'), 'manifest.json'));
        var text = await collectWarnings(function () { return run.prepare(store, options()); });
        expect(text).to.contain('"k1"').and.to.contain('genmap metadata');
    });

    it('should warn if fragments and tiles name different Gemeinden', async function () {
        var text = await collectWarnings(function () {
            return run.prepare(store, Object.assign(options(), { gemeinden: { k1: ['anders'] } }));
        });
        expect(text).to.contain('unterscheiden sich').and.to.contain('anders');
    });

    it('should say that ids of a broken Kreis were not checked', async function () {
        publishFolder(s3, other, 'k2');
        s3.put('metadata/k2/admin.json', Buffer.from('{}'), {});
        var prepared = await run.prepare(store, options());
        expect(prepared.problem).to.contain('lässt sich derzeit nicht berechnen').and.to.contain('nicht geprüft');
    });

    it('should say that the index was not written if other Kreise clash with each other', async function () {
        writeKreis(other, 'k2');
        writeKreis(other, 'k3', function (data) { data.admin.b[2].i = 'bx'; data.admin.g[2].b = 'bx'; });
        publishFolder(s3, other, 'k2');
        publishFolder(s3, other, 'k3');
        var out = await publishOnce();
        expect(out.result.problems.join()).to.contain('Der Metadaten-Index wurde nicht geschrieben').and.to.contain('"bx"');
    });

    it('should ask before writing the index and leave it alone on no', async function () {
        var asked = 0;
        var out = await publishOnce({ confirmAssembled: async function () { asked++; return false; } });
        expect(asked).to.equal(1);
        expect(out.result.problems.join()).to.contain('abgebrochen');
        expect(s3.objects.has(keys.METADATA_INDEX_KEY)).to.equal(false);
    });

    it('should not ask if the index is unchanged', async function () {
        await publishOnce();
        var asked = 0;
        await publishOnce({ confirmAssembled: async function () { asked++; return true; } });
        expect(asked).to.equal(0);
    });

    ['admin.json', 'manifest.json'].forEach(function (name) {
        it('should not write the index if the own ' + name + ' changed after prepare', async function () {
            await publishOnce();
            s3.objects.delete(keys.METADATA_INDEX_KEY);
            var prepared = await run.prepare(store, options());
            fs.appendFileSync(path.join(dirOf(base, 'k1'), name), ' ');
            var error = await failure(run.publish(store, prepared));
            expect(error.message).to.contain('während des Veröffentlichens geändert');
            expect(s3.objects.has(keys.METADATA_INDEX_KEY)).to.equal(false);
        });
    });

    it('should report an unreadable local manifest in German', async function () {
        var sync = require('module').syncBuiltinESMExports;
        var original = fs.readFileSync;
        fs.readFileSync = function (file) {
            if( String(file).endsWith('manifest.json') ) { var e = new Error('locked'); e.code = 'EPERM'; throw e; }
            return original.apply(fs, arguments);
        };
        sync();
        var error;
        try { error = await failure(run.prepare(store, options())); }
        finally { fs.readFileSync = original; sync(); }
        expect(error.message).to.contain('manifest.json konnte nicht gelesen werden').and.to.contain('nichts veröffentlicht');
    });

    describe('success line', function () {
        it('should name the index only if it was written', function () {
            expect(plan.publishedLine(['metadata/k1/admin.json', 'metadata/index.json'], false)).to.contain('2 Dateien').and.to.contain('einschließlich Index');
            expect(plan.publishedLine(['metadata/k1/admin.json'], true)).to.equal('Metadaten-Fragmente: 1 Datei veröffentlicht');
            expect(plan.publishedLine(['metadata/k1/admin.json', 'admin.json'], false)).to.contain('davon 1 im alten Format').and.to.not.contain('Index');
            expect(plan.publishedLine([], false)).to.contain('nichts zu veröffentlichen');
            expect(plan.publishedLine([], true)).to.equal(null);
        });
    });

    describe('checkIndex', function () {
        var siteCheck;
        var originalFetch;
        before(async function () { siteCheck = await fx.loadDist('services/publish/merge/siteCheck.js'); });
        beforeEach(function () { originalFetch = global.fetch; });
        afterEach(function () { global.fetch = originalFetch; });

        function answer(status, text) {
            var urls = [];
            global.fetch = async function (url) {
                urls.push(url);
                return { status: status, headers: { get: function () { return null; } }, arrayBuffer: async function () { return Buffer.from(text); } };
            };
            return urls;
        }
        function check() { return siteCheck.checkIndex({ serverUrl: 'https://example.invalid', expected: [{ k: 'a', h: '1' }] }); }

        it('should fetch metadata/index.json and accept the current state', async function () {
            var urls = answer(200, '{"s":[{"k":"a","h":"1"}]}');
            var result = await check();
            expect(urls).to.deep.equal(['https://example.invalid/metadata/index.json']);
            expect([result.ok, result.stale]).to.deep.equal([true, false]);
        });
        it('should report an old state as stale and HTML or a network error as a problem', async function () {
            answer(200, '{"s":[]}');
            expect((await check()).stale).to.equal(true);
            answer(200, '<html>');
            expect((await check()).ok).to.equal(false);
            global.fetch = async function () { throw new Error('offline'); };
            expect((await check()).lines.join(' ')).to.contain('offline');
        });
    });

    describe('access probe', function () {
        it('should probe the write right on metadata/<kreis>/ with a condition, never on the index', async function () {
            var probe = await fx.loadDist('services/publish/store/accessProbe.js');
            var sent = [];
            var fail = function (name) { var e = new Error(name); e.name = name; throw e; };
            var stub = {
                config: { publicBucket: 'b', distributionId: 'd' },
                s3: { send: async function (command) {
                    sent.push(command.input);
                    if( command.constructor.name === 'PutObjectCommand' ) { fail('PreconditionFailed'); }
                    if( command.constructor.name === 'GetObjectCommand' ) { fail('NoSuchKey'); }
                    return {};
                } },
                cloudFront: { send: async function () { fail('InvalidArgument'); } }
            };
            var report = await probe.checkAccess(stub, ['k1']);
            var metadata = sent.filter(function (i) { return String(i.Key).indexOf('metadata/') === 0; });
            expect(metadata.map(function (i) { return [i.Key, !!i.IfMatch]; })).to.deep.equal([['metadata/k1/.publish-check', true]]);
            expect(report.checks.every(function (c) { return c.ok; })).to.equal(true);
        });
    });

    describe('combinedSource', function () {
        it('should take requested Kreise with a manifest from local and all others from the store', async function () {
            writeKreis(base, 'k3');
            publishFolder(s3, other, 'k2');
            var source = fsrc.combinedSource(fsrc.localSource(path.join(base, 'out_metadata_kreise')), fsrc.publicSource(store), ['k1']);
            expect(await source.listKreise()).to.deep.equal(['k1', 'k2']);
            expect(await source.readFile('k1', 'admin.json')).to.not.equal(null);
            expect(await source.readFile('k3', 'admin.json')).to.equal(null);
        });
    });

    describe('fragmentPlan', function () {
        it('should order data files, admin.json, manifest.json', function () {
            expect(plan.uploadOrder(['manifest.json', 'parzellen_a_1.json', 'admin.json', 'allparzellen.json'])).to.deep.equal(
                ['allparzellen.json', 'parzellen_a_1.json', 'admin.json', 'manifest.json']);
        });

        it('should list 20 names per group unless verbose', function () {
            var local = {};
            for( var i = 0; i < 25; i++ ) { local['parzellen_a_' + i + '.json'] = 'x'; }
            var p = plan.planKreis('k1', local, {}, []);
            expect(plan.formatKreisPlan(p, false)).to.have.length(22);
            expect(plan.formatKreisPlan(p, false)[21]).to.contain('5 weitere');
            expect(plan.formatKreisPlan(p, true)).to.have.length(26);
        });

        var expected = [{ k: 'a', h: '1' }];
        it('should accept an index that names every Kreis with its hash', function () {
            expect(plan.evaluateIndex({ status: 200, text: '{"s":[{"k":"a","h":"1"},{"k":"b","h":"2"}]}' }, expected)).to.deep.equal({ problems: [], stale: false });
        });
        it('should call an old hash or a missing Kreis stale', function () {
            expect(plan.evaluateIndex({ status: 200, text: '{"s":[{"k":"a","h":"0"}]}' }, expected).stale).to.equal(true);
            expect(plan.evaluateIndex({ status: 200, text: '{"s":[]}' }, expected).stale).to.equal(true);
        });
        it('should report a wrong status, HTML and other content as problems', function () {
            expect(plan.evaluateIndex({ status: 404, text: '' }, expected).problems[0]).to.contain('404');
            expect(plan.evaluateIndex({ status: 200, text: '<!doctype html>' }, expected).problems[0]).to.contain('HTML');
            expect(plan.evaluateIndex({ status: 200, text: '{}' }, expected).problems).to.have.length(1);
        });
    });
});
