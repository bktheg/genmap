var expect = require('chai').expect;
var plan = require('../services/publish/merge/tilejsonPlan');
var keys = require('../services/publish/store/objectKeys');
var tileMerge = require('../services/publish/merge/tileMerge');
var tileLayers = require('../services/map/kataster/tileLayers');

function names(prefix, n) {
    var r = [];
    for (var i = 0; i < n; i++) { r.push('/' + prefix + 'x_' + i + '.json'); }
    return r;
}

describe('tilejsonPlan', function () {
    describe('parseBbox', function () {
        it('should accept four finite numbers', function () {
            expect(plan.parseBbox([7, 51, 8, 52], 'k')).to.deep.equal([7, 51, 8, 52]);
        });
        it('should reject wrong shapes and name the key', function () {
            [null, 'x', [1, 2, 3], [1, 2, 3, 4, 5], [1, 2, 3, NaN], [1, 2, 3, '4'], [1, 2, 3, Infinity], [8, 51, 7, 52], [7, 52, 8, 51], [7, 51, 7, 52], [7, 51, 8, 51]].forEach(function (v) {
                expect(function () { plan.parseBbox(v, 'manifests/a/manifest.json'); }, JSON.stringify(v)).to.throw(/manifests\/a\/manifest\.json/);
            });
        });
    });

    describe('unionBounds', function () {
        it('should return the box itself for one box', function () {
            expect(plan.unionBounds([[7, 51, 8, 52]], [0, 0, 1, 1])).to.deep.equal([7, 51, 8, 52]);
        });
        it('should take min of west/south and max of east/north, independent of order', function () {
            var a = [7, 51, 8, 52], b = [6, 51.5, 7.5, 53], c = [7.2, 50, 9, 51.2];
            var expected = [6, 50, 9, 53];
            expect(plan.unionBounds([a, b, c], [0, 0, 1, 1])).to.deep.equal(expected);
            expect(plan.unionBounds([c, a, b], [0, 0, 1, 1])).to.deep.equal(expected);
        });
        it('should return a copy of the fallback for no boxes', function () {
            var fb = [0, 0, 1, 1];
            var r = plan.unionBounds([], fb);
            expect(r).to.deep.equal(fb);
            expect(r).to.not.equal(fb);
        });
    });

    describe('invalidationPaths', function () {
        it('should be empty for nothing changed', function () {
            expect(plan.invalidationPaths({ tilejsonChanged: false, metadataPaths: [] })).to.deep.equal([]);
        });
        it('should list the tilejson only', function () {
            expect(plan.invalidationPaths({ tilejsonChanged: true, metadataPaths: [] })).to.deep.equal(['/tilesets/kataster1826/tilejson.json']);
        });
        it('should list metadata only, sorted by code unit, without duplicates', function () {
            expect(plan.invalidationPaths({ tilejsonChanged: false, metadataPaths: ['/b.json', '/B.json', '/a.json', '/a.json'] })).to.deep.equal(['/B.json', '/a.json', '/b.json']);
        });
        it('should combine both', function () {
            expect(plan.invalidationPaths({ tilejsonChanged: true, metadataPaths: ['/admin.json'] })).to.deep.equal(['/admin.json', '/tilesets/kataster1826/tilejson.json']);
        });
        it('should keep 50 files of a family exact and use a wildcard for 51', function () {
            expect(plan.invalidationPaths({ tilejsonChanged: false, metadataPaths: names('parzellen_', 50) })).to.have.length(50);
            expect(plan.invalidationPaths({ tilejsonChanged: false, metadataPaths: names('parzellen_', 51) })).to.deep.equal(['/parzellen_*']);
        });
        it('should use one wildcard per Kreis folder above 50 paths and keep the index exact', function () {
            var of = function (kreis, n) { return names('parzellen_', n).map(function (p) { return '/metadata/' + kreis + p; }); };
            var index = '/metadata/index.json';
            expect(plan.invalidationPaths({ tilejsonChanged: false, metadataPaths: of('a', 50).concat(index) })).to.have.length(51);
            expect(plan.invalidationPaths({ tilejsonChanged: false, metadataPaths: of('a', 51).concat(index) })).to.deep.equal(['/metadata/a/*', index]);
            var two = plan.invalidationPaths({ tilejsonChanged: false, metadataPaths: of('a', 51).concat(of('b', 2), of('c', 30), of('d', 30)) });
            expect(two).to.have.length(63);
            expect(two).to.include('/metadata/a/*').and.not.include('/metadata/*');
        });
        it('should leave other families and global files exact and never produce /*', function () {
            var paths = names('parzellen_', 60).concat(names('mutterrollen_', 3), ['/admin.json', '/eigentuemer.json', '/allparzellen.json']);
            var r = plan.invalidationPaths({ tilejsonChanged: true, metadataPaths: paths });
            expect(r).to.include('/parzellen_*');
            expect(r).to.include('/admin.json');
            expect(r).to.include('/mutterrollen_x_0.json');
            expect(r).to.not.include('/*');
            expect(r).to.have.length(1 + 3 + 3 + 1);
        });
    });

    describe('format', function () {
        it('should name the tilejson state in German', function () {
            expect(plan.formatTilejsonPlan('new')).to.equal('tilejson: neu');
            expect(plan.formatTilejsonPlan('changed')).to.equal('tilejson: geändert');
            expect(plan.formatTilejsonPlan('unchanged')).to.equal('tilejson: unverändert');
        });
        it('should truncate the invalidation list after 20 paths', function () {
            var paths = names('x', 25);
            var lines = plan.formatInvalidationPlan(paths, true);
            expect(lines).to.have.length(1 + 20 + 1);
            expect(lines[lines.length - 1]).to.equal('… und 5 weitere');
            expect(plan.formatInvalidationPlan([], true)[0]).to.match(/nichts zu tun/);
        });
    });

    describe('evaluateTilejson', function () {
        var layers = ['a', 'b'];
        var text = JSON.stringify({ tiles: ['https://x.de/tilesets/kataster1826/{z}/{x}/{y}.pbf'], vector_layers: [{ id: 'a' }, { id: 'b' }] });
        var expected = { serverUrl: 'https://x.de', layers: layers, text: text };
        it('should accept the expected file', function () {
            expect(plan.evaluateTilejson(text, expected)).to.deep.equal({ problems: [], stale: false });
        });
        it('should report stale for the same structure with other content', function () {
            var r = plan.evaluateTilejson(text + ' ', expected);
            expect(r.problems).to.deep.equal([]);
            expect(r.stale).to.equal(true);
        });
        it('should report a wrong tiles prefix, missing and extra layers, and not stale', function () {
            var bad = JSON.stringify({ tiles: ['https://y.de/tilesets/kataster1826/{z}/{x}/{y}.pbf'], vector_layers: [{ id: 'a' }, { id: 'c' }] });
            var r = plan.evaluateTilejson(bad, expected);
            expect(r.problems).to.have.length(3);
            expect(r.stale).to.equal(false);
        });
        it('should report invalid JSON', function () {
            expect(plan.evaluateTilejson('<html>', expected).problems).to.have.length(1);
        });
    });

    describe('evaluateTile', function () {
        var known = ['a', 'b'];
        it('should accept 200, gzip and known layers', function () {
            expect(plan.evaluateTile({ status: 200, contentEncoding: 'gzip', layerNames: ['a'] }, '1/2/3', known)).to.deep.equal([]);
        });
        it('should report status, encoding, no layers and unknown layers', function () {
            expect(plan.evaluateTile({ status: 404, contentEncoding: null, layerNames: null }, '1/2/3', known)).to.have.length(1);
            expect(plan.evaluateTile({ status: 200, contentEncoding: null, layerNames: ['a'] }, '1/2/3', known)).to.have.length(1);
            expect(plan.evaluateTile({ status: 200, contentEncoding: 'gzip', layerNames: [] }, '1/2/3', known)).to.have.length(1);
            expect(plan.evaluateTile({ status: 200, contentEncoding: 'gzip', layerNames: ['a', 'z'] }, '1/2/3', known)).to.have.length(1);
        });
    });

    describe('pickCheckTile', function () {
        it('should pick the first tile of the highest zoom among the written ones', function () {
            expect(plan.pickCheckTile(['13/9/9', '14/10/2', '14/2/30'], ['14/0/0'])).to.equal('14/2/30');
        });
        it('should fall back and return null for nothing', function () {
            expect(plan.pickCheckTile([], ['5/1/1', '6/3/3', '6/3/2'])).to.equal('6/3/2');
            expect(plan.pickCheckTile([], [])).to.equal(null);
        });
    });

    describe('boundsContain', function () {
        it('should accept equal and larger bounds and reject smaller or unreadable ones', function () {
            var ours = JSON.stringify({ bounds: [7, 51, 7.5, 51.5] });
            expect(plan.boundsContain(ours, ours)).to.equal(true);
            expect(plan.boundsContain(JSON.stringify({ bounds: [6.5, 50.5, 7.5, 51.5] }), ours)).to.equal(true);
            expect(plan.boundsContain(JSON.stringify({ bounds: [7.1, 51, 7.5, 51.5] }), ours)).to.equal(false);
            expect(plan.boundsContain(JSON.stringify({ bounds: [7, 51, 7.4, 51.5] }), ours)).to.equal(false);
            expect(plan.boundsContain('kein json', ours)).to.equal(false);
            expect(plan.boundsContain(JSON.stringify({ bounds: [7, 51] }), ours)).to.equal(false);
        });
    });

    describe('consistency with the rest', function () {
        it('should keep TILEJSON_PATH equal to the key', function () {
            expect(plan.TILEJSON_PATH).to.equal('/' + keys.TILEJSON_KEY);
        });
        it('should keep KNOWN_LAYERS equal to the exported layers', function () {
            expect(tileMerge.KNOWN_LAYERS).to.deep.equal(tileLayers.LAYERS.map(function (l) { return l.name; }));
        });
    });
});
