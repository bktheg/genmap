var expect = require('chai').expect;
var fx = require('./support/publishFixtures.cjs');
var fs = require('fs');
var os = require('os');
var path = require('path');
var crypto = require('crypto');
var mf, w, run, legacyRun, legacyPlan, metadataRun, assemble, siteCheck, probe, keys, consola;

var ring = function (x0, y0, x1, y1) { return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]; };
var GEMEINDEN = { k1: ['zeta'], k2: ['xx'] };
var GLOBALS = ['allparzellen.json', 'eigentuemer.json', 'bezeichnungen.json', 'admin.json'];
var PER_GEMEINDE = 'parzellen_zeta_1.json';

function data() {
    return {
        admin: {
            k: ['k1', 'k2'].map(function (k) { return { i: k, n: k, a: [] }; }),
            b: [{ i: 'bz', k: 'k1', n: 'Z' }, { i: 'bx', k: 'k2', n: 'X' }],
            g: [
                { i: 'zeta', b: 'bz', n: 'Zeta', bb: ring(7.1, 51.1, 7.3, 51.3), hb: false },
                { i: 'xx', b: 'bx', n: 'XX', bb: ring(8, 52, 9, 53), hb: false }
            ],
            f: [{ g: 'zeta', n: 1, name: 'a', box: ring(7.1, 51.1, 7.2, 51.2) }, { g: 'xx', n: 1, name: 'c', box: ring(8, 52, 9, 53) }]
        },
        allparzellen: { zeta: { 1: [{ n: '2', a: 'b', p: [7, 51] }] } },
        eigentuemer: { zeta: [{ id: 'a', n: 'A' }] },
        bezeichnungen: [{ g: 'zeta', f: 1, n: 'a', t: 1, l: [1, 1] }]
    };
}

function sha(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }

function writeKreis(base, kreis, change) {
    var d = data();
    if (change) { change(d); }
    var files = mf.buildKreisFiles(kreis, d, { parzellen: [], mutterrollen: new Map(), haeuserbuch: new Map() });
    files.set('parzellen_' + GEMEINDEN[kreis][0] + '_1.json', '[]');
    w.writeKreisFragments(base, kreis, JSON.parse(files.get('admin.json')), files);
}

describe('publishing the files in the old format', function () {
    var base, other, s3, store, level;

    before(async function () {
        mf = await fx.loadDist('services/map/kataster/metadataFragments.js');
        w = await fx.loadDist('services/map/kataster/kreisFragmentWriter.js');
        run = await fx.loadDist('services/publish/merge/fragmentRun.js');
        legacyRun = await fx.loadDist('services/publish/merge/legacyRun.js');
        legacyPlan = await fx.loadDist('services/publish/merge/legacyPlan.js');
        metadataRun = await fx.loadDist('services/publish/merge/metadataRun.js');
        assemble = await fx.loadDist('services/publish/merge/metadataAssemble.js');
        siteCheck = await fx.loadDist('services/publish/merge/siteCheck.js');
        probe = await fx.loadDist('services/publish/store/accessProbe.js');
        keys = await fx.loadDist('services/publish/store/objectKeys.js');
        consola = (await import('consola')).consola;
        level = consola.level;
        consola.level = -999;
    });
    after(function () { consola.level = level; });

    beforeEach(function () {
        base = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-legacy-'));
        other = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-legacy-other-'));
        writeKreis(base, 'k1');
        writeKreis(other, 'k2');
        s3 = fx.fakeS3();
        store = fx.makeStore(s3, 'b');
    });
    afterEach(function () {
        fs.rmSync(base, { recursive: true, force: true });
        fs.rmSync(other, { recursive: true, force: true });
    });

    function options(format) {
        return { kreise: ['k1'], dir: path.join(base, 'out_metadata_kreise'), gemeinden: GEMEINDEN, format: format };
    }
    function backup() { return legacyRun.createBackup(path.join(base, 'backup'), new Date('2026-12-26T10:00:00Z')); }
    function puts() { return s3.calls.filter(function (c) { return c.name === 'PutObjectCommand'; }).map(function (c) { return c.key; }); }
    function rootPuts() { return puts().filter(function (k) { return k.indexOf('metadata/') !== 0; }); }
    async function publishOnce(format, extra) {
        var prepared = await run.prepare(store, options(format));
        var b = backup();
        var result = await run.publish(store, prepared, Object.assign({ backup: b }, extra));
        return { prepared: prepared, result: result, backup: b };
    }
    function publishFolder(kreis, from) {
        var dir = path.join(from, 'out_metadata_kreise', kreis);
        fs.readdirSync(dir).forEach(function (name) {
            var bytes = fs.readFileSync(path.join(dir, name));
            s3.put(keys.fragmentKey(kreis, name), bytes, { sha256: sha(bytes) });
        });
    }
    function put(key, text) { s3.put(key, Buffer.from(text), {}); }
    function stored(key) { return s3.objects.get(key).body.toString('utf8'); }
    function liveAdmin(gemeinden, fluren) {
        return JSON.stringify({ k: [], b: [], g: gemeinden.map(function (g) { return { i: g, n: g.toUpperCase() }; }), f: fluren });
    }
    async function failure(promise) {
        try { await promise; }
        catch (e) { return e; }
        throw new Error('expected an error');
    }

    var fragmentKeys = ['allparzellen.json', 'bezeichnungen.json', 'eigentuemer.json', PER_GEMEINDE, 'admin.json', 'manifest.json']
        .map(function (n) { return 'metadata/k1/' + n; });
    var rootKeys = [PER_GEMEINDE].concat(GLOBALS);
    var formats = {
        v2: fragmentKeys.concat('metadata/index.json'),
        legacy: fragmentKeys.concat(rootKeys),
        both: fragmentKeys.concat(rootKeys, 'metadata/index.json')
    };
    Object.keys(formats).concat([undefined]).forEach(function (format) {
        it('should write exactly the key set of format ' + format + ' in the required order', async function () {
            var out = await publishOnce(format);
            var expected = formats[format || 'both'];
            expect(puts()).to.have.members(expected);
            expect(rootPuts()).to.deep.equal(expected.filter(function (k) { return k.indexOf('metadata/') !== 0; }));
            expect(puts().slice(6)).to.deep.equal(expected.slice(6));
            expect(out.result.problems).to.deep.equal([]);
            expect(out.backup.dir()).to.equal(null);
        });
    });

    it('should write nothing in a second run', async function () {
        await publishOnce('both');
        s3.calls.length = 0;
        var second = await publishOnce('both');
        expect(puts()).to.deep.equal([]);
        expect(run.hasChanges(second.prepared)).to.equal(false);
        expect(run.changesLive(second.prepared)).to.equal(false);
    });

    it('should write the old keys with sha256 and assemble all published Kreise', async function () {
        publishFolder('k2', other);
        var written = [];
        var admin = null;
        await publishOnce('legacy', { writtenPaths: written, onAdminWritten: function (text) { admin = text; } });
        expect(JSON.parse(stored('admin.json')).g.map(function (g) { return g.i; })).to.deep.equal(['zeta', 'xx'].sort().reverse());
        expect(s3.objects.get(PER_GEMEINDE).metadata.sha256).to.equal(sha(s3.objects.get(PER_GEMEINDE).body));
        expect(written).to.include.members(['/admin.json', '/' + PER_GEMEINDE]);
        expect(admin).to.equal(stored('admin.json'));
    });

    it('should save every overwritten root file first and never delete anything', async function () {
        rootKeys.forEach(function (key) { put(key, key === 'admin.json' ? liveAdmin([], []) : 'old ' + key); });
        var out = await publishOnce('legacy');
        expect(path.basename(out.backup.dir())).to.equal('20261226-100000');
        rootKeys.forEach(function (key) {
            var text = fs.readFileSync(path.join(out.backup.dir(), key), 'utf8');
            expect(text).to.equal(key === 'admin.json' ? liveAdmin([], []) : 'old ' + key);
        });
        expect(s3.calls.filter(function (c) { return c.name === 'DeleteObjectCommand'; })).to.deep.equal([]);
    });

    it('should not overwrite a file whose backup fails', async function () {
        put(PER_GEMEINDE, 'old');
        fs.writeFileSync(path.join(base, 'backup'), 'a file, not a folder');
        var error = await failure(publishOnce('legacy'));
        expect(error.message).to.contain('nicht gesichert');
        expect(stored(PER_GEMEINDE)).to.equal('old');
    });

    var losses = {
        'a Gemeinde': { live: liveAdmin(['zeta', 'gone'], []), text: 'Gemeinde GONE (gone)' },
        'a Flur': { live: liveAdmin(['zeta'], [{ g: 'zeta', n: 7 }]), text: 'Flur 7 der Gemeinde zeta' }
    };
    Object.keys(losses).forEach(function (what) {
        it('should ask before ' + what + ' disappears and leave the global files alone on no', async function () {
            put('admin.json', losses[what].live);
            var asked = [];
            var out = await publishOnce('both', { confirmLoss: async function (lines) { asked.push(lines.join('\n')); return false; } });
            expect(asked).to.have.length(1);
            expect(asked[0]).to.contain(losses[what].text);
            expect(stored('admin.json')).to.equal(losses[what].live);
            expect(rootPuts()).to.deep.equal([]);
            expect(s3.objects.has(keys.METADATA_INDEX_KEY)).to.equal(true);
            expect(out.result.problems.join()).to.contain('nicht geschrieben');
        });
    });

    it('should not write the global files without an answer, and write them on yes', async function () {
        put('admin.json', losses['a Gemeinde'].live);
        await publishOnce('legacy');
        expect(rootPuts()).to.deep.equal([]);
        await publishOnce('legacy', { confirmLoss: async function () { return true; } });
        expect(rootPuts()).to.include.members(GLOBALS);
    });

    it('should show the lost content in the plan', async function () {
        put('admin.json', losses['a Gemeinde'].live);
        var lines = run.planLines(await run.prepare(store, options('both')), false).join('\n');
        expect(lines).to.contain('Altes Format admin.json: geändert').and.to.contain('Altes Format parzellen_*: neu: 1')
            .and.to.contain('neu ' + PER_GEMEINDE).and.to.contain('Gemeinde GONE (gone)');
        expect(puts()).to.deep.equal([]);
    });

    it('should write no root file if the published admin.json cannot be parsed', async function () {
        put('admin.json', 'kaputt');
        var out = await publishOnce('legacy');
        expect(rootPuts()).to.deep.equal([]);
        expect(run.changedPaths(out.prepared)).to.not.include.members(['/admin.json']);
        expect(run.changedPaths(out.prepared)).to.not.include.members(['/' + PER_GEMEINDE]);
        expect(out.result.problems.join()).to.contain('fehlerhaft');
    });

    it('should write neither root files nor index if another Kreis cannot be verified', async function () {
        publishFolder('k2', other);
        put('metadata/k2/eigentuemer.json', '{ }');
        var out = await publishOnce('both');
        expect(rootPuts()).to.deep.equal([]);
        expect(s3.objects.has(keys.METADATA_INDEX_KEY)).to.equal(false);
        expect(out.result.problems.join()).to.contain('Die globalen Dateien im alten Format und der Metadaten-Index wurden nicht geschrieben').and.to.contain('"k2"');
    });

    it('should start over after a conflict on a global file', async function () {
        var prepared = await run.prepare(store, options('legacy'));
        s3.failNext('eigentuemer.json', 1, 412);
        var result = await run.publish(store, prepared, { backup: backup() });
        expect(result.problems).to.deep.equal([]);
        expect(puts().filter(function (k) { return k === 'allparzellen.json'; })).to.have.length(1);
        expect(puts().filter(function (k) { return k === 'eigentuemer.json'; })).to.have.length(2);
    });

    it('should give up after 3 conflicts on a global file', async function () {
        var prepared = await run.prepare(store, options('legacy'));
        s3.failNext('admin.json', 3, 412);
        var error = await failure(run.publish(store, prepared, { backup: backup() }));
        expect(error.message).to.contain('admin.json').and.to.contain('3 Mal')
            .and.to.contain('bereits geschrieben wurden allparzellen.json, eigentuemer.json, bezeichnungen.json, 1 Dateien je Gemeinde');
    });

    it('should not claim that nothing was written if content is lost only on the second attempt', async function () {
        var prepared = await run.prepare(store, options('legacy'));
        var result = await run.publish(store, prepared, { backup: backup(), beforeIndexWrite: async function (attempt) {
            if (attempt === 1) { put('admin.json', liveAdmin(['zeta', 'gone'], [])); }
        } });
        expect(result.problems.join('\n')).to.contain('nur teilweise geschrieben').and.to.contain('bereits geschrieben wurden allparzellen.json');
    });

    it('should start over if the check after writing does not match', async function () {
        var prepared = await run.prepare(store, options('legacy'));
        var send = store.s3.send.bind(store.s3);
        var spoiled = false;
        store.s3 = { send: async function (command) {
            var response = await send(command);
            if (!spoiled && command.constructor.name === 'HeadObjectCommand' && command.input.Key === 'eigentuemer.json' && puts().indexOf('eigentuemer.json') >= 0) {
                spoiled = true;
                return Object.assign({}, response, { Metadata: { sha256: 'other' } });
            }
            return response;
        } };
        var result = await run.publish(store, prepared, { backup: backup() });
        expect(spoiled).to.equal(true);
        expect(result.problems).to.deep.equal([]);
        expect(s3.objects.has('admin.json')).to.equal(true);
    });

    describe('loss question', function () {
        function question(interactive, answer, asked) {
            return legacyRun.lossQuestion(function () { return interactive; }, async function (q) { asked.push(q); return answer; }, function () {});
        }
        it('should answer no without asking if there is no terminal', async function () {
            var asked = [];
            expect(await question(false, true, asked)(['x'])).to.equal(false);
            expect(asked).to.deep.equal([]);
        });
        it('should always ask on a terminal and return the answer', async function () {
            var asked = [];
            expect(await question(true, false, asked)(['x'])).to.equal(false);
            expect(await question(true, true, asked)(['x'])).to.equal(true);
            expect(asked).to.have.length(2);
        });
    });

    it('should abort without retry on a conflict on a per-Gemeinde file', async function () {
        var prepared = await run.prepare(store, options('legacy'));
        s3.failNext(PER_GEMEINDE, 1, 412);
        var error = await failure(run.publish(store, prepared, { backup: backup() }));
        expect(error.message).to.contain(PER_GEMEINDE);
        expect(rootPuts()).to.deep.equal([PER_GEMEINDE]);
    });

    it('should ask again for files that were not part of the confirmed plan', async function () {
        await publishOnce('legacy');
        var prepared = await run.prepare(store, options('legacy'));
        publishFolder('k2', other);
        s3.calls.length = 0;
        var asked = [];
        var result = await run.publish(store, prepared, { backup: backup(), approved: [], confirmAssembled: async function (k) { asked.push(k); return false; } });
        expect(asked).to.have.length(1);
        expect(asked[0]).to.include('admin.json');
        expect(puts()).to.deep.equal([]);
        expect(result.problems.join()).to.contain('abgebrochen');
    });

    describe('publish --metadata', function () {
        var dir;
        var files;
        beforeEach(function () {
            dir = path.join(base, 'out_metadata');
            fs.mkdirSync(dir);
            files = { 'admin.json': liveAdmin(['zeta'], []), 'eigentuemer.json': '{}' };
            files[PER_GEMEINDE] = '[]';
            Object.keys(files).forEach(function (n) { fs.writeFileSync(path.join(dir, n), files[n]); });
        });
        function publish(extra) {
            return metadataRun.publishMetadata(store, Object.assign({ dir: dir, dryRun: false, backup: backup(), confirm: async function () { return true; } }, extra));
        }

        it('should back up overwritten files and write admin.json last', async function () {
            put('admin.json', liveAdmin(['zeta'], []) + ' ');
            var b = backup();
            var result = await publish({ backup: b });
            expect(result.problem).to.equal(null);
            expect(puts()).to.deep.equal([PER_GEMEINDE, 'eigentuemer.json', 'admin.json']);
            expect(fs.readdirSync(b.dir())).to.deep.equal(['admin.json']);
        });

        it('should keep the global files if content would disappear', async function () {
            var live = liveAdmin(['zeta', 'gone'], []);
            put('admin.json', live);
            var result = await publish();
            expect(result.problem).to.contain('gone');
            expect(puts()).to.deep.equal([]);
            expect(stored('admin.json')).to.equal(live);
        });

        it('should restore global files from a folder without admin.json', async function () {
            fs.unlinkSync(path.join(dir, 'admin.json'));
            var live = liveAdmin(['zeta'], []);
            put('admin.json', live);
            put('eigentuemer.json', 'bad');
            var result = await publish();
            expect(result.problem).to.equal(null);
            expect(stored('eigentuemer.json')).to.equal('{}');
            expect(stored('admin.json')).to.equal(live);
        });

        it('should write nothing if the local admin.json is broken', async function () {
            fs.writeFileSync(path.join(dir, 'admin.json'), 'kaputt');
            put('admin.json', liveAdmin(['zeta'], []));
            var result = await publish();
            expect(result.problem).to.contain('lokale admin.json ist fehlerhaft');
            expect(result.changedPaths).to.deep.equal([]);
            expect(puts()).to.deep.equal([]);
        });

        it('should write nothing and save nothing in a dry run', async function () {
            put('admin.json', liveAdmin(['gone'], []));
            var b = backup();
            await publish({ dryRun: true, backup: b });
            expect(puts()).to.deep.equal([]);
            expect(b.dir()).to.equal(null);
        });
    });

    describe('live order', function () {
        it('should order by folded names like the legacy writer, ties by id', function () {
            var admin = {
                k: [{ i: '1', n: 'Ölde' }, { i: '2', n: 'Ost' }],
                b: [{ i: 'b2', k: '1', n: 'Gericht Castrop' }, { i: 'b1', k: '1', n: 'Ährenfeld' }],
                g: [{ i: 'a', b: 'b2', n: 'Castrop' }, { i: 'z', b: 'b1', n: 'Groß' }, { i: 'm', b: 'b1', n: 'Grost' }, { i: 'y', b: 'b1', n: 'Gross' }],
                f: [{ g: 'a', n: 1 }, { g: 'z', n: 10 }, { g: 'z', n: 2 }, { g: 'm', n: 1 }]
            };
            var sorted = assemble.sortAdminLikeLive(admin);
            var ids = function (list) { return list.map(function (e) { return e.i; }); };
            expect(ids(sorted.k)).to.deep.equal(['1', '2']);
            expect(ids(sorted.b)).to.deep.equal(['b1', 'b2']);
            expect(ids(sorted.g)).to.deep.equal(['y', 'z', 'm', 'a']);
            expect(sorted.f.map(function (f) { return f.g + f.n; })).to.deep.equal(['z2', 'z10', 'm1', 'a1']);
        });
    });

    describe('website check of admin.json', function () {
        var text = '{"k":[],"b":[],"g":[],"f":[]}';
        it('should accept the written text and call other content stale', function () {
            expect(legacyPlan.evaluateAdmin({ status: 200, text: text }, text)).to.deep.equal({ problems: [], stale: false });
            expect(legacyPlan.evaluateAdmin({ status: 200, text: text + ' ' }, text).stale).to.equal(true);
        });
        it('should report a wrong status, HTML and missing lists', function () {
            expect(legacyPlan.evaluateAdmin({ status: 403, text: '' }, text).problems[0]).to.contain('403');
            expect(legacyPlan.evaluateAdmin({ status: 200, text: '<html>' }, text).problems[0]).to.contain('HTML');
            expect(legacyPlan.evaluateAdmin({ status: 200, text: '{"k":[]}' }, text).problems).to.have.length(1);
        });
        it('should report the written admin.json as seen and an old one as stale', async function () {
            var original = global.fetch;
            global.fetch = async function () {
                return { status: 200, headers: { get: function () { return null; } }, arrayBuffer: async function () { return Buffer.from(text); } };
            };
            try {
                var seen = await siteCheck.checkAdmin({ serverUrl: 'https://example.invalid', expected: text });
                var old = await siteCheck.checkAdmin({ serverUrl: 'https://example.invalid', expected: text + ' ' });
                expect([seen.ok, seen.stale, old.ok, old.stale]).to.deep.equal([true, false, true, true]);
                expect(seen.lines[0]).to.contain('neue admin.json');
                expect(old.lines[0]).to.contain('alten Stand');
            }
            finally { global.fetch = original; }
        });
        it('should fetch <server>/admin.json and never throw', async function () {
            var original = global.fetch;
            var urls = [];
            global.fetch = async function (url) { urls.push(url); throw new Error('offline'); };
            try {
                var result = await siteCheck.checkAdmin({ serverUrl: 'https://example.invalid', expected: text });
                expect(result.ok).to.equal(false);
                expect(urls).to.deep.equal(['https://example.invalid/admin.json']);
            }
            finally { global.fetch = original; }
        });
    });

    describe('publish-check', function () {
        it('should list every old-format name and probe writing on parzellen_ only with a condition', async function () {
            var sent = [];
            var fail = function (name) { var e = new Error(name); e.name = name; throw e; };
            var stub = {
                config: { publicBucket: 'b', distributionId: 'd' },
                s3: { send: async function (command) {
                    sent.push(command);
                    if (command.constructor.name === 'PutObjectCommand') { fail('PreconditionFailed'); }
                    if (command.constructor.name === 'GetObjectCommand') { fail('NoSuchKey'); }
                    return {};
                } },
                cloudFront: { send: async function () { fail('InvalidArgument'); } }
            };
            var report = await probe.checkAccess(stub, ['k1']);
            var listed = sent.filter(function (c) { return c.constructor.name === 'ListObjectsV2Command'; }).map(function (c) { return c.input.Prefix; });
            expect(listed).to.include.members(['admin.json', 'allparzellen.json', 'eigentuemer.json', 'bezeichnungen.json', 'parzellen_', 'mutterrollen_', 'haeuserbuch_']);
            var root = sent.filter(function (c) { return String(c.input.Key).indexOf('parzellen_') === 0; });
            expect(root.map(function (c) { return [c.input.Key, !!c.input.IfMatch]; })).to.deep.equal([['parzellen_.publish-check', true]]);
            expect(report.checks.every(function (c) { return c.ok; })).to.equal(true);
        });
    });
});
