var expect = require('chai').expect;
var fx = require('./support/publishFixtures.cjs');
var f;
var w;
var fs = require('fs');
var os = require('os');
var path = require('path');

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
            { g: 'xx', f: 1, n: 'a', t: 1, l: [1, 1] }
        ]
    };
}

function perGemeinde() {
    return {
        parzellen: [
            { gemeinde: 'zeta', flur: 2, data: [{ n: '2', e: 'E', t: 'x', i: [], p: [1, 1], b: [{ b: 'Haus', n: '1', t: 'T' }], u: [] }] },
            { gemeinde: 'xx', flur: 1, data: [{ n: '1', p: [1, 1] }] }
        ],
        mutterrollen: new Map([['zeta', { '2': { n: 'N', r: [], u: [] }, '1': { n: 'M', r: [], u: [{ f: 1 }] } }], ['xx', { '1': { n: 'N', r: [], u: [] } }]]),
        haeuserbuch: new Map([['zeta', { b: [], t: [] }]])
    };
}

describe('metadataFragments', function () {
    before(async function () {
        f = await fx.loadDist('services/map/kataster/metadataFragments.js');
        w = await fx.loadDist('services/map/kataster/kreisFragmentWriter.js');
    });

    it('should reduce a ring to two points', function () {
        expect(f.toTwoPointBox(ring(7.1, 51.1, 7.3, 51.3))).to.deep.equal([[7.1, 51.1], [7.3, 51.3]]);
        expect(f.toTwoPointBox(undefined)).to.equal(undefined);
    });

    it('should split the admin export by Kreis in code unit order', function () {
        var a = f.splitAdminByKreis(legacy().admin, 'k1');
        expect(a.k.map(function (e) { return e.i; })).to.deep.equal(['k1']);
        expect(a.b.map(function (e) { return e.i; })).to.deep.equal(['ba', 'bz']);
        expect(a.g.map(function (e) { return e.i; })).to.deep.equal(['zeta', 'ärger']);
        expect(a.g[0].bb).to.deep.equal([[7.1, 51.1], [7.3, 51.3]]);
        expect(a.f.map(function (e) { return e.n; })).to.deep.equal([2, 10]);
        expect(a.f[0].box).to.deep.equal([[7.2, 51.2], [7.3, 51.3]]);
    });

    it('should not depend on the input order', function () {
        var l = legacy();
        var r = legacy();
        r.admin.g.reverse(); r.admin.f.reverse(); r.bezeichnungen.reverse(); r.eigentuemer.zeta.reverse();
        r.allparzellen.zeta[10].reverse();
        var p = perGemeinde();
        var q = perGemeinde();
        q.parzellen.reverse();
        var a = f.buildKreisFiles('k1', l, p);
        var b = f.buildKreisFiles('k1', r, q);
        expect([...a.keys()].sort()).to.deep.equal([...b.keys()].sort());
        a.forEach(function (v, k) { expect(b.get(k), k).to.equal(v); });
    });

    it('should only contain the Gemeinden of the Kreis', function () {
        var files = f.buildKreisFiles('k1', legacy(), perGemeinde());
        expect([...files.keys()].sort()).to.deep.equal(['admin.json', 'allparzellen.json', 'bezeichnungen.json', 'eigentuemer.json', 'haeuserbuch_zeta.json', 'mutterrollen_zeta.json', 'parzellen_zeta_2.json']);
        expect(Object.keys(JSON.parse(files.get('allparzellen.json')))).to.deep.equal(['zeta', 'ärger']);
        expect(JSON.parse(files.get('bezeichnungen.json')).map(function (b) { return [b.n, b.f === undefined ? null : b.f]; })).to.deep.equal([['a', 3], ['b', 3], ['b', null]]);
    });

    it('should order allparzellen by Flur number and parcel', function () {
        var all = JSON.parse(f.buildKreisFiles('k1', legacy(), perGemeinde()).get('allparzellen.json'));
        expect(Object.keys(all.zeta)).to.deep.equal(['2', '10']);
        expect(all.zeta[10].map(function (p) { return p.n; })).to.deep.equal(['10', '2']);
    });

    it('should not export a Gemeinde without local data and drop its Buergermeisterei', function () {
        var l = legacy();
        l.admin.g.find(function (g) { return g.i == 'ärger'; }).bb = undefined;
        var a = f.splitAdminByKreis(l.admin, 'k1');
        expect(a.g.map(function (e) { return e.i; })).to.deep.equal(['zeta']);
        expect(a.b.map(function (e) { return e.i; })).to.deep.equal(['bz']);
        expect(f.gemeindenWithoutBox(l.admin, 'k1')).to.deep.equal(['ärger']);
        var files = f.buildKreisFiles('k1', l, perGemeinde());
        expect(Object.keys(JSON.parse(files.get('allparzellen.json')))).to.deep.equal(['zeta']);
        l.admin.g.find(function (g) { return g.i == 'zeta'; }).bb = undefined;
        expect(f.splitAdminByKreis(l.admin, 'k1').g).to.deep.equal([]);
    });

    it('should apply the v2 reductions', function () {
        var files = f.buildKreisFiles('k1', legacy(), perGemeinde());
        var parz = JSON.parse(files.get('parzellen_zeta_2.json'));
        expect(parz[0]).to.deep.equal({ n: '2', e: 'E', t: 'x', p: [1, 1], b: [{ b: 'Haus', n: '1' }] });
        var mr = JSON.parse(files.get('mutterrollen_zeta.json'));
        expect(Object.keys(mr)).to.deep.equal(['1', '2']);
        expect(mr['1']).to.deep.equal({ n: 'M', r: [] });
        var kept = f.toFragmentParzellen([{ n: '1', i: [{ t: 'x' }], u: [{ e: 'o' }], p: [1, 1] }]);
        expect(kept[0].i).to.deep.equal([{ t: 'x' }]);
        expect(kept[0].u).to.deep.equal([{ e: 'o' }]);
    });

    it('should leave other Gemeinden untouched when one Gemeinde changes', function () {
        var l = legacy();
        l.admin.g.push({ i: 'two', b: 'bz', n: 'Two', bb: ring(1, 1, 2, 2) });
        var p = perGemeinde();
        p.parzellen.push({ gemeinde: 'two', flur: 1, data: [{ n: '1', p: [1, 1] }] });
        var before = f.buildKreisFiles('k1', l, p);
        p.parzellen[2].data.push({ n: '2', p: [1, 1] });
        var after = f.buildKreisFiles('k1', l, p);
        before.forEach(function (v, k) {
            if (k != 'parzellen_two_1.json') {
                expect(after.get(k), k).to.equal(v);
            }
        });
        expect(after.get('parzellen_two_1.json')).to.not.equal(before.get('parzellen_two_1.json'));
    });

    it('should build a small stable manifest', function () {
        var admin = f.splitAdminByKreis(legacy().admin, 'k1');
        var files = new Map([['parzellen_zeta_2.json', Buffer.from('b')], ['admin.json', Buffer.from('a')], ['manifest.json', Buffer.from('old')]]);
        var m = f.buildFragmentManifest('k1', admin, files);
        expect(Object.keys(m)).to.deep.equal(['manifestVersion', 'kreis', 'gemeinden', 'files']);
        expect(Object.keys(m.files)).to.deep.equal(['admin.json', 'parzellen_zeta_2.json']);
        expect(m.files['admin.json']).to.equal('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
        expect(m.gemeinden).to.deep.equal([{ id: 'zeta', bbox: [7.1, 51.1, 7.3, 51.3] }, { id: 'ärger', bbox: [7.4, 51.4, 7.5, 51.5] }]);
        expect(f.serializeMetadata(f.buildFragmentManifest('k1', admin, files))).to.equal(f.serializeMetadata(m));
    });

    it('should only own known file families', function () {
        ['admin.json', 'manifest.json', 'parzellen_a_1.json', 'mutterrollen_a.json', 'haeuserbuch_a.json'].forEach(function (n) { expect(f.isOwnedFragmentFile(n), n).to.equal(true); });
        ['notes.txt', 'foo.json', 'sub'].forEach(function (n) { expect(f.isOwnedFragmentFile(n), n).to.equal(false); });
    });
    it('should order equal keys by content, not by input order', function () {
        var rows = [{ n: '1', p: [1, 1], e: 'B' }, { n: '1', p: [1, 1], e: 'A' }];
        var a = f.toFragmentParzellen(rows);
        var b = f.toFragmentParzellen(rows.slice().reverse());
        expect(f.serializeMetadata(a)).to.equal(f.serializeMetadata(b));
    });

    describe('kreisFragmentWriter', function () {
        var root;
        beforeEach(function () { root = fs.mkdtempSync(path.join(os.tmpdir(), 'frag-')); });
        afterEach(function () { fs.rmSync(root, { recursive: true, force: true }); });

        it('should write files and the manifest last, remove stale owned files and keep foreign ones', function () {
            var admin = f.splitAdminByKreis(legacy().admin, 'k1');
            var dir = path.join(root, 'out_metadata_kreise', 'k1');
            w.writeKreisFragments(root, 'k1', admin, new Map([['admin.json', 'a'], ['parzellen_zeta_2.json', 'b']]));
            fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine');
            fs.mkdirSync(path.join(dir, 'parzellen_dir.json'));
            var res = w.writeKreisFragments(root, 'k1', admin, new Map([['admin.json', 'a']]));
            expect(res.files).to.equal(2);
            expect(fs.readdirSync(dir).sort()).to.deep.equal(['admin.json', 'manifest.json', 'notes.txt', 'parzellen_dir.json']);
            var m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
            expect(Object.keys(m.files)).to.deep.equal(['admin.json']);
        });

        it('should reject a Kreis id that leaves the folder and an unset path', function () {
            var admin = f.splitAdminByKreis(legacy().admin, 'k1');
            expect(function () { w.writeKreisFragments(root, '../x', admin, new Map()); }).to.throw();
            expect(function () { w.writeKreisFragments(root, '', admin, new Map()); }).to.throw();
            expect(function () { w.writeKreisFragments(undefined, 'k1', admin, new Map()); }).to.throw('KATASTER_PATH');
        });

        it('should remove the manifest and the directory of a Kreis without fragments', function () {
            var admin = f.splitAdminByKreis(legacy().admin, 'k1');
            var dir = path.join(root, 'out_metadata_kreise', 'k1');
            w.writeKreisFragments(root, 'k1', admin, new Map([['admin.json', 'a']]));
            expect(w.removeKreisFragments(root, 'k1')).to.equal(true);
            expect(fs.existsSync(dir)).to.equal(false);
            expect(w.removeKreisFragments(root, 'k1')).to.equal(false);
            w.writeKreisFragments(root, 'k1', admin, new Map([['admin.json', 'a']]));
            fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine');
            w.removeKreisFragments(root, 'k1');
            expect(fs.readdirSync(dir)).to.deep.equal(['notes.txt']);
        });
    });
});
