var expect = require('chai').expect;
var fx = require('./support/publishFixtures.cjs');
var fs = require('fs');
var os = require('os');
var path = require('path');
var crypto = require('crypto');
var mf;
var w;
var fsrc;
var ma;
var run;
var keys;

var ring = function (x0, y0, x1, y1) { return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]; };

function legacy() {
    return {
        admin: {
            k: [{ i: 'k1', n: 'Kreis 1', a: [] }, { i: 'k2', n: 'Kreis 2', a: [] }],
            b: [{ i: 'bz', k: 'k1', n: 'Z' }, { i: 'bx', k: 'k2', n: 'X' }],
            g: [
                { i: 'zeta', b: 'bz', n: 'Zeta', bb: ring(7.1, 51.1, 7.3, 51.3), hb: false },
                { i: 'xx', b: 'bx', n: 'XX', bb: ring(8, 52, 9, 53), hb: false }
            ],
            f: [{ g: 'zeta', n: 1, name: 'a', box: ring(7.1, 51.1, 7.2, 51.2) }, { g: 'xx', n: 1, name: 'c', box: ring(8, 52, 9, 53) }]
        },
        allparzellen: { xx: { 1: [{ n: '1', a: '1', p: [8, 52] }] }, zeta: { 1: [{ n: '2', a: 'b', p: [7, 51] }] } },
        eigentuemer: { zeta: [{ id: 'a', n: 'A' }], xx: [{ id: 'q', n: 'Q' }] },
        bezeichnungen: [{ g: 'zeta', f: 1, n: 'a', t: 1, l: [1, 1] }, { g: 'xx', f: 1, n: 'a', t: 1, l: [1, 1] }]
    };
}

var NO_PER_GEMEINDE = { parzellen: [], mutterrollen: new Map(), haeuserbuch: new Map() };

// Writes the fragments with the real writer of Story 4.2 and returns the Kataster folder
function writeFragments(kreise) {
    var base = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-fragments-'));
    var data = legacy();
    (kreise || ['k1', 'k2']).forEach(function (kreis) {
        var files = mf.buildKreisFiles(kreis, data, NO_PER_GEMEINDE);
        w.writeKreisFragments(base, kreis, JSON.parse(files.get('admin.json')), files);
    });
    return base;
}

function dirOf(base, kreis) { return path.join(base, 'out_metadata_kreise', kreis); }
function sha(text) { return crypto.createHash('sha256').update(text).digest('hex'); }

describe('fragmentSource', function () {
    var base;
    before(async function () {
        mf = await fx.loadDist('services/map/kataster/metadataFragments.js');
        w = await fx.loadDist('services/map/kataster/kreisFragmentWriter.js');
        fsrc = await fx.loadDist('services/publish/merge/fragmentSource.js');
        ma = await fx.loadDist('services/publish/merge/metadataAssemble.js');
        run = await fx.loadDist('services/publish/merge/assembleRun.js');
        keys = await fx.loadDist('services/publish/store/objectKeys.js');
    });
    beforeEach(function () { base = writeFragments(); });
    afterEach(function () { fs.rmSync(base, { recursive: true, force: true }); });

    function source() { return fsrc.localSource(path.join(base, 'out_metadata_kreise')); }

    describe('local source', function () {
        it('should list the Kreis folders sorted and load verified fragments', async function () {
            expect(await source().listKreise()).to.deep.equal(['k1', 'k2']);
            var all = await fsrc.loadAllFragments(source(), 'legacy');
            expect(all.map(function (f) { return f.kreis; })).to.deep.equal(['k1', 'k2']);
            expect(all[0].admin.g[0].i).to.equal('zeta');
            expect(all[0].allparzellen).to.have.property('zeta');
            expect(ma.assemble(all, 'both').size).to.equal(5);
        });

        it('should read only admin.json for v2', async function () {
            fs.rmSync(path.join(dirOf(base, 'k1'), 'allparzellen.json'));
            var f = await fsrc.loadKreisFragment(source(), 'k1', 'v2');
            expect(f.admin.k[0].i).to.equal('k1');
            expect(f.allparzellen).to.equal(undefined);
        });

        it('should abort and name Kreis and file if the bytes differ from the manifest', async function () {
            var file = path.join(dirOf(base, 'k1'), 'admin.json');
            var bytes = fs.readFileSync(file);
            bytes[bytes.length - 2] = bytes[bytes.length - 2] ^ 1;
            fs.writeFileSync(file, bytes);
            var error;
            try { await fsrc.loadAllFragments(source(), 'v2'); } catch (e) { error = e; }
            expect(error.message).to.match(/Kreis "k1".*admin\.json.*Prüfsumme.*später wiederholen/);
        });

        it('should abort if a file of the manifest is missing, only for the files the format needs', async function () {
            fs.rmSync(path.join(dirOf(base, 'k1'), 'eigentuemer.json'));
            var error;
            try { await fsrc.loadKreisFragment(source(), 'k1', 'legacy'); } catch (e) { error = e; }
            expect(error.message).to.match(/Kreis "k1".*eigentuemer\.json fehlt/);
            expect((await fsrc.loadKreisFragment(source(), 'k1', 'v2')).kreis).to.equal('k1');
        });

        it('should abort if the manifest does not list a needed file', async function () {
            var file = path.join(dirOf(base, 'k1'), 'manifest.json');
            var manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
            delete manifest.files['bezeichnungen.json'];
            fs.writeFileSync(file, JSON.stringify(manifest));
            var error;
            try { await fsrc.loadKreisFragment(source(), 'k1', 'legacy'); } catch (e) { error = e; }
            expect(error.message).to.match(/Kreis "k1".*bezeichnungen\.json steht nicht in der manifest\.json/);
        });

        it('should skip a Kreis folder without manifest and keep the others', async function () {
            fs.rmSync(path.join(dirOf(base, 'k1'), 'manifest.json'));
            var all = await fsrc.loadAllFragments(source(), 'v2');
            expect(all.map(function (f) { return f.kreis; })).to.deep.equal(['k2']);
            expect(await fsrc.loadKreisFragment(source(), 'k1', 'v2')).to.equal(null);
        });

        it('should report folders without manifest and with an invalid name as skipped', async function () {
            fs.rmSync(path.join(dirOf(base, 'k1'), 'manifest.json'));
            fs.mkdirSync(path.join(base, 'out_metadata_kreise', 'Bad Name'));
            var result = await fsrc.loadAllFragmentsReport(source(), 'v2');
            expect(result.skipped).to.deep.equal(['Bad Name', 'k1']);
            expect(result.fragments.map(function (f) { return f.kreis; })).to.deep.equal(['k2']);
        });

        it('should list a Kreis folder that is a link to a folder', async function () {
            var target = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-link-'));
            try {
                fs.cpSync(dirOf(base, 'k2'), target, { recursive: true });
                fs.rmSync(dirOf(base, 'k2'), { recursive: true });
                fs.symlinkSync(target, dirOf(base, 'k2'), 'junction');
                expect(await source().listKreise()).to.deep.equal(['k1', 'k2']);
                expect((await fsrc.loadAllFragments(source(), 'v2')).map(function (f) { return f.kreis; })).to.deep.equal(['k1', 'k2']);
            }
            finally {
                fs.rmSync(dirOf(base, 'k2'), { recursive: true, force: true });
                fs.rmSync(target, { recursive: true, force: true });
            }
        });

        it('should abort with a German message if no Kreis is left', async function () {
            fs.rmSync(dirOf(base, 'k1'), { recursive: true });
            fs.rmSync(dirOf(base, 'k2'), { recursive: true });
            var error;
            try { await fsrc.loadAllFragments(source(), 'v2'); } catch (e) { error = e; }
            expect(error.message).to.contain('out_metadata_kreise').and.to.contain('kein Kreis');
        });

        it('should abort for a file that is not JSON even if the hash matches', async function () {
            var dir = dirOf(base, 'k1');
            var text = '{ nicht json';
            fs.writeFileSync(path.join(dir, 'admin.json'), text);
            var manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
            manifest.files['admin.json'] = sha(text);
            fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
            var error;
            try { await fsrc.loadKreisFragment(source(), 'k1', 'v2'); } catch (e) { error = e; }
            expect(error.message).to.match(/Kreis "k1": admin\.json ist kein gültiges JSON/);
        });

        it('should abort for an unparseable or unknown manifest', async function () {
            var file = path.join(dirOf(base, 'k1'), 'manifest.json');
            fs.writeFileSync(file, 'kaputt');
            var error;
            try { await fsrc.loadKreisFragment(source(), 'k1', 'v2'); } catch (e) { error = e; }
            expect(error.message).to.match(/Kreis "k1": manifest\.json ist kein gültiges JSON/);
            fs.writeFileSync(file, JSON.stringify({ manifestVersion: 2, kreis: 'k1', gemeinden: [], files: {} }));
            try { await fsrc.loadKreisFragment(source(), 'k1', 'v2'); error = null; } catch (e) { error = e; }
            expect(error.message).to.match(/Kreis "k1".*Version/);
        });

        it('should not read outside the fragment folder', async function () {
            var error;
            try { await source().readFile('..', 'admin.json'); } catch (e) { error = e; }
            expect(error.message).to.contain('Ungültiger Name');
        });
    });

    describe('public source (stub store)', function () {
        function storeWithFragments() {
            var s3 = fx.fakeS3();
            ['k1', 'k2'].forEach(function (kreis) {
                fs.readdirSync(dirOf(base, kreis)).forEach(function (name) {
                    s3.put(keys.fragmentKey(kreis, name), fs.readFileSync(path.join(dirOf(base, kreis), name)), {});
                });
            });
            s3.put(keys.METADATA_INDEX_KEY, Buffer.from('{}'), {});
            s3.put('admin.json', Buffer.from('{}'), {});
            s3.put('tilesets/kataster1826/0/0/0.pbf', Buffer.from('x'), {});
            return { s3: s3, store: fx.makeStore(s3, 'b') };
        }

        it('should list only Kreis folders under metadata/ and ignore metadata/index.json', async function () {
            var t = storeWithFragments();
            expect(await fsrc.publicSource(t.store).listKreise()).to.deep.equal(['k1', 'k2']);
        });

        it('should read the same bytes as the local source and assemble the same result', async function () {
            var t = storeWithFragments();
            var fromPublic = ma.assemble(await fsrc.loadAllFragments(fsrc.publicSource(t.store), 'both'), 'both');
            var fromLocal = ma.assemble(await fsrc.loadAllFragments(source(), 'both'), 'both');
            expect([...fromPublic.entries()]).to.deep.equal([...fromLocal.entries()]);
        });

        it('should only list and get, never write', async function () {
            var t = storeWithFragments();
            await fsrc.loadAllFragments(fsrc.publicSource(t.store), 'both');
            var names = {};
            t.s3.calls.forEach(function (c) { names[c.name] = true; });
            expect(Object.keys(names).sort()).to.deep.equal(['GetObjectCommand', 'ListObjectsV2Command']);
            expect(t.s3.calls[0].prefix).to.equal('metadata/');
        });

        it('should abort for a damaged object and say that nothing is assembled', async function () {
            var t = storeWithFragments();
            t.s3.put(keys.fragmentKey('k2', 'admin.json'), Buffer.from('{"k":[]}'), {});
            var error;
            try { await fsrc.loadAllFragments(fsrc.publicSource(t.store), 'v2'); } catch (e) { error = e; }
            expect(error.message).to.match(/Kreis "k2".*admin\.json.*Prüfsumme/);
        });

        it('should say that nothing is published yet', async function () {
            var s3 = fx.fakeS3();
            var error;
            try { await fsrc.loadAllFragments(fsrc.publicSource(fx.makeStore(s3, 'b')), 'v2'); } catch (e) { error = e; }
            expect(error.message).to.contain('metadata/').and.to.contain('veröffentlicht');
        });

        it('should skip a Kreis folder without manifest', async function () {
            var t = storeWithFragments();
            t.s3.objects.delete(keys.fragmentKey('k1', 'manifest.json'));
            var all = await fsrc.loadAllFragments(fsrc.publicSource(t.store), 'v2');
            expect(all.map(function (f) { return f.kreis; })).to.deep.equal(['k2']);
        });

        it('should follow a truncated listing to the next page', async function () {
            var tokens = [];
            var store = fx.makeStore({ send: async function (command) {
                var input = command.input || {};
                tokens.push(input.ContinuationToken);
                return input.ContinuationToken === 't1'
                    ? { CommonPrefixes: [{ Prefix: 'metadata/k2/' }], IsTruncated: false }
                    : { CommonPrefixes: [{ Prefix: 'metadata/k1/' }], IsTruncated: true, NextContinuationToken: 't1' };
            } }, 'b');
            expect(await fsrc.publicSource(store).listKreise()).to.deep.equal(['k1', 'k2']);
            expect(tokens).to.deep.equal([undefined, 't1']);
        });

        it('should abort with the key if reading fails for another reason than not found', async function () {
            var store = fx.makeStore({ send: async function (command) {
                if( command.constructor.name === 'ListObjectsV2Command' ) {
                    return { CommonPrefixes: [{ Prefix: 'metadata/k1/' }] };
                }
                var e = new Error('boom'); e.name = 'InternalError'; e.$metadata = { httpStatusCode: 500 }; throw e;
            } }, 'b');
            var error;
            try { await fsrc.loadAllFragments(fsrc.publicSource(store), 'v2'); } catch (e) { error = e; }
            expect(error.message).to.contain('metadata/k1/manifest.json');
        });

        it('should report the Kreise it skipped', async function () {
            var t = storeWithFragments();
            t.s3.objects.delete(keys.fragmentKey('k1', 'manifest.json'));
            var result = await fsrc.loadAllFragmentsReport(fsrc.publicSource(t.store), 'v2');
            expect(result.skipped).to.deep.equal(['k1']);
            expect(result.fragments.map(function (f) { return f.kreis; })).to.deep.equal(['k2']);
        });

        it('should name the prefix if listing is denied', async function () {
            var store = fx.makeStore({ send: async function () { var e = new Error('AccessDenied'); e.name = 'AccessDenied'; e.$metadata = { httpStatusCode: 403 }; throw e; } }, 'b');
            var error;
            try { await fsrc.publicSource(store).listKreise(); } catch (e) { error = e; }
            expect(error.message).to.contain('metadata/');
        });
    });

    describe('assembleRun', function () {
        var out;
        beforeEach(function () { out = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-assembled-')); });
        afterEach(function () { fs.rmSync(out, { recursive: true, force: true }); });

        it('should write the files under their bucket keys and be repeatable byte for byte', async function () {
            var first = await run.assembleToFolder(source(), 'both', out);
            expect(first.kreise).to.deep.equal(['k1', 'k2']);
            expect(first.written.slice().sort()).to.deep.equal(['admin.json', 'allparzellen.json', 'bezeichnungen.json', 'eigentuemer.json', 'metadata/index.json']);
            var snapshot = first.written.map(function (k) { return fs.readFileSync(path.join(out, k)).toString('hex'); });
            await run.assembleToFolder(source(), 'both', out);
            expect(first.written.map(function (k) { return fs.readFileSync(path.join(out, k)).toString('hex'); })).to.deep.equal(snapshot);
        });

        it('should remove stale owned files for a narrower format and touch nothing else', async function () {
            await run.assembleToFolder(source(), 'both', out);
            fs.writeFileSync(path.join(out, 'notes.txt'), 'mein');
            fs.writeFileSync(path.join(out, 'parzellen_x_1.json'), '[]');
            var result = await run.assembleToFolder(source(), 'v2', out);
            expect(result.removed.sort()).to.deep.equal(['admin.json', 'allparzellen.json', 'bezeichnungen.json', 'eigentuemer.json']);
            expect(fs.existsSync(path.join(out, 'admin.json'))).to.equal(false);
            expect(fs.existsSync(path.join(out, 'metadata', 'index.json'))).to.equal(true);
            expect(fs.readFileSync(path.join(out, 'notes.txt'), 'utf8')).to.equal('mein');
            expect(fs.existsSync(path.join(out, 'parzellen_x_1.json'))).to.equal(true);
        });

        it('should write nothing if the fragments clash', async function () {
            var file = path.join(dirOf(base, 'k2'), 'admin.json');
            var admin = JSON.parse(fs.readFileSync(file, 'utf8'));
            admin.g.push({ i: 'zeta', b: 'bx', n: 'Zeta' });
            var text = JSON.stringify(admin);
            fs.writeFileSync(file, text);
            var mfile = path.join(dirOf(base, 'k2'), 'manifest.json');
            var manifest = JSON.parse(fs.readFileSync(mfile, 'utf8'));
            manifest.files['admin.json'] = sha(text);
            manifest.gemeinden.push({ id: 'zeta', bbox: [0, 0, 1, 1] });
            fs.writeFileSync(mfile, JSON.stringify(manifest));
            var error;
            try { await run.assembleToFolder(source(), 'both', out); } catch (e) { error = e; }
            expect(error.message).to.contain('Gemeinde "zeta" steht in Kreis "k1" und in Kreis "k2".');
            expect(fs.readdirSync(out)).to.deep.equal([]);
        });

        it('should refuse the output folders of other commands', function () {
            expect(function () { run.resolveOutDir(path.join(base, 'out_metadata'), base); }).to.throw(/anderen Befehl/);
            expect(function () { run.resolveOutDir(path.join(base, 'out_metadata_kreise'), base); }).to.throw(/anderen Befehl/);
            expect(run.resolveOutDir(undefined, base)).to.equal(path.join(base, 'out_metadata_assembled'));
            expect(run.resolveOutDir(out, base)).to.equal(path.resolve(out));
            expect(function () { run.resolveOutDir(undefined, undefined); }).to.throw(/KATASTER_PATH/);
        });

        it('should also refuse subfolders, other spellings, KATASTER_PATH itself and the same without KATASTER_PATH', function () {
            expect(function () { run.resolveOutDir(path.join(base, 'out_metadata', 'x'), base); }).to.throw(/anderen Befehl/);
            expect(function () { run.resolveOutDir(path.join(base, 'out_metadata_kreise', 'k1'), undefined); }).to.throw(/anderen Befehl/);
            expect(function () { run.resolveOutDir(base, base); }).to.throw(/anderen Befehl/);
            if( process.platform === 'win32' || process.platform === 'darwin' ) {
                expect(function () { run.resolveOutDir(path.join(base, 'OUT_METADATA'), base); }).to.throw(/anderen Befehl/);
            }
        });

        it('should leave the old files untouched if a write fails and clean up its temporary files', function () {
            var files = new Map([['metadata/index.json', '{}'], ['admin.json', '{"new":1}']]);
            fs.writeFileSync(path.join(out, 'admin.json'), 'old');
            // metadata/index.json cannot be written because "metadata" is a file
            fs.writeFileSync(path.join(out, 'metadata'), 'a file');
            expect(function () { run.writeAssembled(out, files); }).to.throw();
            expect(fs.readFileSync(path.join(out, 'admin.json'), 'utf8')).to.equal('old');
            expect(fs.readdirSync(out).sort()).to.deep.equal(['admin.json', 'metadata']);
        });

        it('should report skipped Kreise in the result', async function () {
            fs.rmSync(path.join(dirOf(base, 'k1'), 'manifest.json'));
            var result = await run.assembleToFolder(source(), 'v2', out);
            expect(result.skipped).to.deep.equal(['k1']);
            expect(result.kreise).to.deep.equal(['k2']);
        });
    });
});
