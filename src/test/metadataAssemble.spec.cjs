var expect = require('chai').expect;
var fx = require('./support/publishFixtures.cjs');
var mf;
var ma;
var cm;

var ring = function (x0, y0, x1, y1) { return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]; };

function legacy() {
    return {
        admin: {
            k: [{ i: 'k1', n: 'Kreis 1', a: [] }, { i: 'k2', n: 'Kreis 2', a: [] }],
            b: [{ i: 'bz', k: 'k1', n: 'Z' }, { i: 'ba', k: 'k1', n: 'Ä' }, { i: 'bx', k: 'k2', n: 'X' }],
            g: [
                { i: 'zeta', b: 'bz', n: 'Zeta', bb: ring(7.1, 51.1, 7.3, 51.3), hb: false },
                { i: 'ärger', b: 'ba', n: 'Ärger', bb: ring(7.4, 51.4, 7.5, 51.5), hb: false },
                { i: 'xx', b: 'bx', n: 'XX', bb: ring(8, 52, 9, 53), hb: false }
            ],
            f: [
                { g: 'zeta', n: 10, name: 'a', box: ring(7.1, 51.1, 7.2, 51.2) },
                { g: 'zeta', n: 2, name: 'b', box: ring(7.2, 51.2, 7.3, 51.3) },
                { g: 'xx', n: 1, name: 'c', box: ring(8, 52, 9, 53) }
            ]
        },
        allparzellen: {
            xx: { 1: [{ n: '1', a: '1', p: [8, 52] }] },
            zeta: { 10: [{ n: '2', a: 'b', p: [7, 51] }, { n: '10', a: 'a', p: [7, 51] }], 2: [{ n: '1', a: 'a', p: [7, 51] }] },
            'ärger': { 1: [{ n: '5', a: 'x', p: [7, 51] }] }
        },
        eigentuemer: {
            zeta: [{ id: 'b', n: 'B' }, { id: 'a', n: 'A' }],
            xx: [{ id: 'q', n: 'Q' }]
        },
        bezeichnungen: [
            { g: 'zeta', f: null, n: 'b', t: 1, l: [1, 1] },
            { g: 'zeta', f: 3, n: 'b', t: 1, l: [1, 1] },
            { g: 'zeta', f: 3, n: 'a', t: 1, l: [1, 1] },
            { g: 'xx', f: 1, n: 'a', t: 1, l: [1, 1] },
            { g: 'ärger', f: 1, n: 'a', t: 1, l: [2, 2] }
        ]
    };
}

var NO_PER_GEMEINDE = { parzellen: [], mutterrollen: new Map(), haeuserbuch: new Map() };

// A fragment as the loader returns it: built with the real functions of Story 4.2
function fragmentOf(kreis, data) {
    var files = mf.buildKreisFiles(kreis, data || legacy(), NO_PER_GEMEINDE);
    var bytes = new Map();
    files.forEach(function (content, name) { bytes.set(name, Buffer.from(content, 'utf8')); });
    var admin = JSON.parse(files.get('admin.json'));
    return {
        kreis: kreis,
        manifest: mf.buildFragmentManifest(kreis, admin, bytes),
        admin: admin,
        allparzellen: JSON.parse(files.get('allparzellen.json')),
        eigentuemer: JSON.parse(files.get('eigentuemer.json')),
        bezeichnungen: JSON.parse(files.get('bezeichnungen.json'))
    };
}

function twoKreise() { return [fragmentOf('k1'), fragmentOf('k2')]; }

function plain(map) {
    var out = {};
    map.forEach(function (v, k) { out[k] = v; });
    return out;
}

function clone(x) { return JSON.parse(JSON.stringify(x)); }

describe('metadataAssemble', function () {
    before(async function () {
        mf = await fx.loadDist('services/map/kataster/metadataFragments.js');
        ma = await fx.loadDist('services/publish/merge/metadataAssemble.js');
        cm = await fx.loadDist('services/publish/contribution/contributionManifest.js');
    });

    describe('legacy format (regression anchor)', function () {
        it('should equal the legacy global files after normalising bb/box and the orders', function () {
            var original = legacy();
            var result = plain(ma.assemble(twoKreise(), 'legacy'));
            expect(Object.keys(result)).to.have.members(['admin.json', 'allparzellen.json', 'eigentuemer.json', 'bezeichnungen.json']);

            var admin = original.admin;
            var normalised = {
                k: admin.k.slice().sort(function (a, b) { return a.i < b.i ? -1 : 1; }),
                b: admin.b.slice().sort(function (a, b) { return a.i < b.i ? -1 : 1; }),
                g: admin.g.map(function (e) { return Object.assign({}, e, { bb: mf.toTwoPointBox(e.bb) }); }).sort(function (a, b) { return a.i < b.i ? -1 : 1; }),
                f: admin.f.map(function (e) { return Object.assign({}, e, { box: mf.toTwoPointBox(e.box) }); }).sort(function (a, b) { return a.g < b.g ? -1 : a.g > b.g ? 1 : a.n - b.n; })
            };
            var all = mf.gemeindeIdsOf(admin);
            // admin.json has the order of the live site (by names), the content is compared after sorting by id
            var actual = JSON.parse(result['admin.json']);
            ['k', 'b', 'g'].forEach(function (list) { actual[list].sort(function (a, b) { return a.i < b.i ? -1 : 1; }); });
            actual.f.sort(function (a, b) { return a.g < b.g ? -1 : a.g > b.g ? 1 : a.n - b.n; });
            expect(actual).to.deep.equal(JSON.parse(mf.serializeMetadata(normalised)));
            expect(mf.serializeMetadata(actual)).to.equal(mf.serializeMetadata(normalised));
            expect(result['allparzellen.json']).to.equal(mf.serializeMetadata(mf.sliceAllParzellen(original.allparzellen, all)));
            expect(result['eigentuemer.json']).to.equal(mf.serializeMetadata(mf.sliceEigentuemer(original.eigentuemer, all)));
            expect(result['bezeichnungen.json']).to.equal(mf.serializeMetadata(mf.sliceBezeichnungen(original.bezeichnungen, all)));
        });

        it('should keep two-point boxes and no "s" in the legacy admin.json', function () {
            var admin = JSON.parse(plain(ma.assemble(twoKreise(), 'legacy'))['admin.json']);
            expect(Object.keys(admin)).to.deep.equal(['k', 'b', 'g', 'f']);
            admin.g.forEach(function (g) { expect(g.bb).to.have.length(2); });
            admin.f.forEach(function (f) { expect(f.box).to.have.length(2); });
        });

        it('should order admin.json like the live site and the other files by code unit', function () {
            var admin = JSON.parse(plain(ma.assemble(twoKreise(), 'legacy'))['admin.json']);
            expect(admin.k.map(function (k) { return k.i; })).to.deep.equal(['k1', 'k2']);
            expect(admin.b.map(function (b) { return b.i; })).to.deep.equal(['ba', 'bz', 'bx']);
            expect(admin.g.map(function (g) { return g.i; })).to.deep.equal(['ärger', 'zeta', 'xx']);
            expect(Object.keys(JSON.parse(plain(ma.assemble(twoKreise(), 'legacy'))['allparzellen.json']))).to.deep.equal(['xx', 'zeta', 'ärger']);
            expect(admin.f.map(function (f) { return f.g + f.n; })).to.deep.equal(['zeta2', 'zeta10', 'xx1']);
        });
    });

    describe('v2 format', function () {
        it('should build only metadata/index.json with k, b, g, f, s in this key order', function () {
            var result = ma.assemble(twoKreise(), 'v2');
            expect([...result.keys()]).to.deep.equal(['metadata/index.json']);
            var index = JSON.parse(result.get('metadata/index.json'));
            expect(Object.keys(index)).to.deep.equal(['k', 'b', 'g', 'f', 's']);
            expect(index.k.map(function (k) { return k.i; })).to.deep.equal(['k1', 'k2']);
            expect(index.g).to.have.length(3);
        });

        it('should take h from the manifest and sort s by Kreis', function () {
            var fragments = twoKreise().reverse();
            var index = JSON.parse(ma.assemble(fragments, 'v2').get('metadata/index.json'));
            expect(index.s).to.deep.equal([
                { k: 'k1', p: 'metadata/k1/', h: fragments[1].manifest.files['admin.json'] },
                { k: 'k2', p: 'metadata/k2/', h: fragments[0].manifest.files['admin.json'] }
            ]);
            expect(index.s[0].h).to.equal(cm.sha256Hex(Buffer.from(mf.serializeMetadata(fragments[1].admin), 'utf8')));
        });

        it('should not need the legacy files', function () {
            var fragments = twoKreise().map(function (f) { return { kreis: f.kreis, manifest: f.manifest, admin: f.admin }; });
            expect(ma.assemble(fragments, 'v2').size).to.equal(1);
            expect(function () { ma.assemble(fragments, 'legacy'); }).to.throw(/allparzellen\.json wurde nicht gelesen/);
        });

        it('should abort if the manifest does not list admin.json', function () {
            var fragments = twoKreise();
            delete fragments[0].manifest.files['admin.json'];
            expect(function () { ma.assemble(fragments, 'v2'); }).to.throw(/Kreis "k1".*admin\.json nicht auf/);
        });
    });

    describe('both format', function () {
        it('should contain all five files', function () {
            expect([...ma.assemble(twoKreise(), 'both').keys()]).to.have.members(['metadata/index.json', 'admin.json', 'allparzellen.json', 'eigentuemer.json', 'bezeichnungen.json']);
        });
    });

    describe('byte stability', function () {
        it('should give identical bytes for every input order', function () {
            var a = plain(ma.assemble([fragmentOf('k1'), fragmentOf('k2')], 'both'));
            var b = plain(ma.assemble([fragmentOf('k2'), fragmentOf('k1')], 'both'));
            expect(b).to.deep.equal(a);
        });

        it('should not depend on the order of entries inside the fragments', function () {
            var a = twoKreise();
            var b = twoKreise();
            b[0].admin.g.reverse();
            b[0].admin.f.reverse();
            b[0].bezeichnungen.reverse();
            expect(plain(ma.assemble(b, 'both'))).to.deep.equal(plain(ma.assemble(a, 'both')));
        });

        it('should contain no timestamps, paths or versions', function () {
            var text = [...ma.assemble(twoKreise(), 'both').values()].join('\n');
            expect(text).to.not.match(/"(generated|version|timestamp)"|\\\\|20\d\d-\d\d-\d\d/i);
        });
    });

    describe('single Kreis', function () {
        it('should give a valid result', function () {
            var result = ma.assemble([fragmentOf('k2')], 'both');
            var index = JSON.parse(result.get('metadata/index.json'));
            expect(index.s).to.have.length(1);
            expect(JSON.parse(result.get('admin.json')).g.map(function (g) { return g.i; })).to.deep.equal(['xx']);
        });
    });

    it('should abort without any Kreis', function () {
        expect(function () { ma.assemble([], 'both'); }).to.throw(/kein Kreis gefunden/);
    });

    describe('id clashes between Kreise', function () {
        function withDuplicate(fn) {
            var fragments = twoKreise();
            fn(fragments[1]);
            return fragments;
        }

        it('should name a Gemeinde id and both Kreise', function () {
            var fragments = withDuplicate(function (k2) {
                k2.admin.g.push({ i: 'zeta', b: 'bx', n: 'Zeta' });
                k2.manifest.gemeinden.push({ id: 'zeta', bbox: [0, 0, 1, 1] });
            });
            expect(function () { ma.assemble(fragments, 'v2'); }).to.throw('Gemeinde "zeta" steht in Kreis "k1" und in Kreis "k2".');
        });

        it('should name a Bürgermeisterei id', function () {
            var fragments = withDuplicate(function (k2) { k2.admin.b.push({ i: 'bz', k: 'k2', n: 'Z' }); });
            expect(function () { ma.assemble(fragments, 'v2'); }).to.throw('Bürgermeisterei "bz" steht in Kreis "k1" und in Kreis "k2".');
        });

        it('should find a Kreis id that two fragments hold', function () {
            var fragments = twoKreise();
            fragments[1].admin.k.push({ i: 'k1' });
            expect(ma.findFragmentClashes(fragments)).to.deep.equal([{ kind: 'kreis', id: 'k1', kreise: ['k1', 'k2'] }]);
            expect(ma.formatFragmentClash({ kind: 'kreis', id: 'k1', kreise: ['k1', 'k2'] })).to.equal('Kreis-Id "k1" steht in Kreis "k1" und in Kreis "k2".');
        });

        it('should report every clash sorted, and name more than two Kreise', function () {
            var text = ma.formatFragmentClash({ kind: 'gemeinde', id: 'x', kreise: ['a', 'b', 'c'] });
            expect(text).to.equal('Gemeinde "x" steht in den Kreisen "a", "b" und "c".');
            var fragments = twoKreise();
            fragments[1].admin.g.push({ i: 'zeta', b: 'bx' }, { i: 'ärger', b: 'bx' });
            expect(ma.findFragmentClashes(fragments).map(function (c) { return c.id; })).to.deep.equal(['zeta', 'ärger']);
        });

        it('should end with the next step and not mention the tile commands', function () {
            var text = ma.clashError([{ kind: 'gemeinde', id: 'x', kreise: ['a', 'b'] }]);
            expect(text).to.contain('1 Id-Konflikt(e)').and.to.contain('genmap metadata').and.to.not.contain('publish-prepare');
        });
    });

    describe('consistency of one fragment (checkFragment)', function () {
        function expectProblem(change, pattern) {
            var f = fragmentOf('k1');
            change(f);
            expect(function () { ma.checkFragment(f); }).to.throw(pattern);
        }

        it('should accept a good fragment', function () {
            expect(function () { ma.checkFragment(fragmentOf('k1')); }).to.not.throw();
        });
        it('should reject a manifest of another Kreis', function () {
            expectProblem(function (f) { f.manifest.kreis = 'k9'; }, /Kreis "k1".*Manifest gehört zu Kreis "k9"/);
        });
        it('should reject an admin.json with another or several Kreise', function () {
            expectProblem(function (f) { f.admin.k[0].i = 'k9'; }, /Kreis "k1".*genau diesen einen Kreis/);
            expectProblem(function (f) { f.admin.k.push({ i: 'k2' }); }, /genau diesen einen Kreis/);
        });
        it('should reject a Bürgermeisterei of another Kreis', function () {
            expectProblem(function (f) { f.admin.b[0].k = 'k2'; }, /Bürgermeisterei ".*" gehört zu Kreis "k2"/);
        });
        it('should reject a Gemeinde of a Bürgermeisterei outside the Kreis', function () {
            expectProblem(function (f) { f.admin.g[0].b = 'bx'; }, /Gemeinde ".*" gehört zu Bürgermeisterei "bx"/);
        });
        it('should reject Gemeinden of the manifest that differ from admin.json', function () {
            expectProblem(function (f) { f.manifest.gemeinden.pop(); }, /Gemeinden im Manifest stimmen nicht/);
            expectProblem(function (f) { f.manifest.gemeinden[0].id = 'anders'; }, /Gemeinden im Manifest stimmen nicht/);
        });
        it('should reject data of a foreign Gemeinde', function () {
            expectProblem(function (f) { f.allparzellen.xx = {}; }, /allparzellen\.json enthält Daten der Gemeinde "xx"/);
            expectProblem(function (f) { f.eigentuemer.xx = []; }, /eigentuemer\.json enthält/);
            expectProblem(function (f) { f.bezeichnungen.push({ g: 'xx' }); }, /bezeichnungen\.json enthält/);
        });
        it('should reject an id that occurs twice inside one Kreis', function () {
            expectProblem(function (f) { f.admin.g.push(JSON.parse(JSON.stringify(f.admin.g[0]))); }, /Die Gemeinde "zeta" steht in admin\.json mehrfach/);
            expectProblem(function (f) { f.admin.b.push(JSON.parse(JSON.stringify(f.admin.b[0]))); }, /Die Bürgermeisterei ".*" steht in admin\.json mehrfach/);
        });
        it('should give a German message, not a TypeError, for null entries and wrong types', function () {
            expectProblem(function (f) { f.admin.k = [null]; }, /nicht den erwarteten Aufbau/);
            expectProblem(function (f) { f.admin.g[0] = null; }, /nicht den erwarteten Aufbau/);
            expectProblem(function (f) { f.bezeichnungen = { g: 'zeta' }; }, /bezeichnungen\.json hat nicht den erwarteten Aufbau/);
            expectProblem(function (f) { f.bezeichnungen = [null]; }, /bezeichnungen\.json hat nicht den erwarteten Aufbau/);
            expectProblem(function (f) { f.allparzellen = []; }, /allparzellen\.json hat nicht den erwarteten Aufbau/);
            expectProblem(function (f) { f.eigentuemer = 'x'; }, /eigentuemer\.json hat nicht den erwarteten Aufbau/);
        });
        it('should give a German message for a manifest hash that is not a string', function () {
            var fragments = twoKreise();
            fragments[0].manifest.files['admin.json'] = 5;
            expect(function () { ma.assemble(fragments, 'v2'); }).to.throw(/Manifest führt admin\.json nicht auf/);
        });
        it('should give a German message, not a TypeError, for a broken admin.json', function () {
            expectProblem(function (f) { f.admin = { k: [] }; }, /nicht den erwarteten Aufbau/);
            expectProblem(function (f) { f.admin = null; }, /nicht den erwarteten Aufbau/);
        });
    });
});
