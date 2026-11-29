var expect = require('chai').expect;
var d = require('../services/publish/merge/manifestDiff');

var H1 = 'a'.repeat(64), H2 = 'b'.repeat(64), H3 = 'c'.repeat(64);

function manifest(tiles, extra) {
    return Object.assign({
        manifestVersion: 1, kreis: 'k', genmapVersion: '0.1.0',
        gemeinden: [{ id: 'g1', fidPrefix: 1 }], adminIds: ['a:1'], bbox: [0, 0, 1, 1], tiles: tiles
    }, extra || {});
}

describe('manifestDiff', function () {
    describe('parseManifest', function () {
        var ok = JSON.stringify(manifest({ '1/2/3': H1 }));
        it('should accept a valid manifest', function () {
            expect(d.parseManifest(ok, 'x').tiles['1/2/3']).to.equal(H1);
        });
        function rejects(text, re) {
            expect(function () { d.parseManifest(text, 'SRC'); }).to.throw(re);
        }
        it('should reject problems and name the source', function () {
            rejects('{', /SRC.*JSON/);
            rejects('[]', /SRC/);
            rejects('null', /SRC/);
            rejects(JSON.stringify(manifest({}, { manifestVersion: 2 })), /SRC.*neueren/);
            rejects(JSON.stringify(manifest({}, { manifestVersion: 'x' })), /SRC.*unbekannt/);
            rejects(JSON.stringify(manifest({}, { kreis: 5 })), /SRC.*kreis/);
            rejects(JSON.stringify(manifest([])), /SRC.*tiles/);
            rejects(JSON.stringify(manifest({ 'a/b/c': H1 })), /SRC.*Kachelname/);
            rejects(JSON.stringify(manifest({ '1/2/3': 'xyz' })), /SRC.*Hash/);
            rejects(JSON.stringify(manifest({}, { gemeinden: {} })), /SRC.*gemeinden/);
            rejects(JSON.stringify(manifest({}, { adminIds: 'x' })), /SRC.*adminIds/);
        });
    });

    describe('compareManifests', function () {
        it('should classify tiles and sort numerically', function () {
            var local = manifest({ '2/10/1': H1, '2/9/1': H1, '3/0/0': H2, '1/0/0': H1 });
            var remote = manifest({ '2/10/1': H1, '2/9/1': H2, '5/5/5': H3, '1/0/0': H1 });
            var diff = d.compareManifests(local, remote);
            expect(diff.firstPublication).to.equal(false);
            expect(diff.tiles.new).to.deep.equal(['3/0/0']);
            expect(diff.tiles.changed).to.deep.equal(['2/9/1']);
            expect(diff.tiles.unchanged).to.deep.equal(['1/0/0', '2/10/1']);
            expect(diff.tiles.removed).to.deep.equal(['5/5/5']);
            expect(d.summarize(diff)).to.deep.equal({ new: 1, changed: 1, unchanged: 2, removed: 1 });
        });
        it('should treat no remote as first publication', function () {
            var diff = d.compareManifests(manifest({ '2/10/1': H1, '2/9/1': H1 }), null);
            expect(diff.firstPublication).to.equal(true);
            expect(diff.tiles.new).to.deep.equal(['2/9/1', '2/10/1']);
            expect(diff.gemeinden.added).to.deep.equal([]);
            expect(diff.adminIds.added).to.deep.equal([]);
        });
        it('should report identical manifests as unchanged', function () {
            var diff = d.compareManifests(manifest({ '1/0/0': H1 }), manifest({ '1/0/0': H1 }));
            expect(diff.tiles.unchanged).to.have.length(1);
            expect(diff.gemeinden).to.deep.equal({ added: [], removed: [] });
            expect(diff.adminIds).to.deep.equal({ added: [], removed: [] });
            expect(diff.fidPrefixChanged).to.deep.equal([]);
        });
        it('should report id differences and changed fid prefixes', function () {
            var local = manifest({}, { gemeinden: [{ id: 'g1', fidPrefix: 2 }, { id: 'g3', fidPrefix: 3 }], adminIds: ['a:1', 'a:3'] });
            var remote = manifest({}, { gemeinden: [{ id: 'g1', fidPrefix: 1 }, { id: 'g2', fidPrefix: 5 }], adminIds: ['a:1', 'a:2'] });
            var diff = d.compareManifests(local, remote);
            expect(diff.gemeinden).to.deep.equal({ added: ['g3'], removed: ['g2'] });
            expect(diff.adminIds).to.deep.equal({ added: ['a:3'], removed: ['a:2'] });
            expect(diff.fidPrefixChanged).to.deep.equal(['g1']);
        });
        it('should throw for another kreis and not mutate inputs', function () {
            expect(function () { d.compareManifests(manifest({}), manifest({}, { kreis: 'x' })); }).to.throw(/manifests\/k\/manifest\.json/);
            var local = manifest({ '2/10/1': H1, '1/0/0': H1 });
            var copy = JSON.stringify(local);
            d.compareManifests(local, null);
            d.compareManifests(local, manifest({}));
            expect(JSON.stringify(local)).to.equal(copy);
        });
    });

    describe('formatDiff', function () {
        function many(n) {
            var t = {};
            for (var i = 0; i < n; i++) t['5/' + i + '/0'] = H1;
            return t;
        }
        it('should print the first publication line', function () {
            var lines = d.formatDiff('k', d.compareManifests(manifest(many(3)), null), false);
            expect(lines[0]).to.equal('Kreis k: Erstveröffentlichung, es gibt noch keinen veröffentlichten Stand; alle 3 Kacheln sind neu');
            expect(lines).to.include('neu 5/0/0');
        });
        it('should cap lists at 20 and list everything with verbose', function () {
            var diff = d.compareManifests(manifest(many(25)), manifest({}));
            var lines = d.formatDiff('k', diff, false);
            expect(lines[1]).to.equal('neu: 25, geändert: 0, unverändert: 0, entfernt: 0');
            expect(lines.filter(function (l) { return l.indexOf('neu 5/') === 0; })).to.have.length(20);
            expect(lines).to.include('… und 5 weitere (alle mit --verbose)');
            var all = d.formatDiff('k', diff, true);
            expect(all.filter(function (l) { return l.indexOf('neu 5/') === 0; })).to.have.length(25);
        });
        it('should list unchanged tiles only with verbose', function () {
            var diff = d.compareManifests(manifest(many(2)), manifest(many(2)));
            expect(d.formatDiff('k', diff, false).join('\n')).to.not.contain('unverändert 5/');
            expect(d.formatDiff('k', diff, true)).to.include('unverändert 5/0/0');
        });
    });
});
