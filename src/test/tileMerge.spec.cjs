var expect = require('chai').expect;
var fs = require('fs');
var path = require('path');
var codec = require('../services/publish/merge/tileCodec');
var merge = require('../services/publish/merge/tileMerge');
var tileBytes = require('../services/utils/tileBytes');
var manifestModule = require('../services/publish/contribution/contributionManifest');

var AREAS = 'kataster_areas_1826v2';
var BUILDINGS = 'kataster_buildings_1826';
var ADMIN = 'kataster_admin_1826v1';

function area(id, gemeinde, x) {
    return { id: id, type: 3, properties: { gemeinde: gemeinde, flur: 2, flurstueck: '12/1', flaeche: 1.5, typ: 4 }, geometry: [[[x, 0], [x + 10, 0], [x + 10, 10], [x, 0]]] };
}
function building(gemeinde, x) {
    return { id: undefined, type: 3, properties: { gemeinde: gemeinde, flur: 1, typ: 2 }, geometry: [[[x, 5], [x + 5, 5], [x + 5, 9], [x, 5]]] };
}
function admin(type, id, x) {
    return { id: undefined, type: 3, properties: { id: id, type: type, name: 'N' + id }, geometry: [[[x, 1], [x + 2, 1], [x + 2, 3], [x, 1]]] };
}
function tile(layers) {
    var result = {};
    Object.keys(layers).forEach(function (name) { result[name] = { extent: 4096, features: layers[name] }; });
    return result;
}
function filter(gemeinden, adminIds) {
    return { gemeinden: new Set(gemeinden), adminIds: new Set(adminIds) };
}
function bytes(decoded) {
    return tileBytes.gzipTile(codec.encodeTile(decoded, merge.KNOWN_LAYERS));
}
function roundTrip(decoded) {
    return codec.decodeTile(codec.encodeTile(decoded, merge.KNOWN_LAYERS));
}
function signatures(decoded) {
    var s = [];
    Object.keys(decoded).forEach(function (name) {
        decoded[name].features.forEach(function (f) { s.push(merge.featureSignature(name, f)); });
    });
    return s.sort();
}

describe('tileCodec', function () {
    it('should keep integers, doubles, strings and ids through encode and decode', function () {
        var original = tile({ [AREAS]: [area(7, 'a', 0)], [ADMIN]: [admin('kreis', 'k1', 0)] });
        var decoded = roundTrip(original);
        var f = decoded[AREAS].features[0];
        expect(f.id).to.equal(7);
        expect(f.properties.flur).to.equal(2);
        expect(Number.isInteger(f.properties.flur)).to.equal(true);
        expect(f.properties.flaeche).to.equal(1.5);
        expect(f.properties.flurstueck).to.equal('12/1');
        expect(decoded[ADMIN].features[0].id).to.equal(undefined);
        expect(signatures(decoded)).to.deep.equal(signatures(original));
    });

    it('should omit empty layers and respect the layer order', function () {
        var original = tile({ [BUILDINGS]: [building('a', 0)], [AREAS]: [area(1, 'a', 0)], kataster_strassen_1826: [] });
        var decoded = roundTrip(original);
        expect(Object.keys(decoded)).to.deep.equal([AREAS, BUILDINGS]);
    });

    it('should gunzip stored tiles', function () {
        var original = tile({ [AREAS]: [area(1, 'a', 0)] });
        var decoded = codec.decodeTile(codec.gunzipTile(bytes(original)));
        expect(signatures(decoded)).to.deep.equal(signatures(original));
    });
});

describe('tileMerge', function () {
    var filterA = filter(['a'], ['kreis:ka']);
    var filterB = filter(['b'], ['kreis:kb']);
    var contribA = tile({ [AREAS]: [area(1, 'a', 0), area(2, 'a', 20)], [BUILDINGS]: [building('a', 30)], [ADMIN]: [admin('kreis', 'ka', 0)] });
    var contribB = tile({ [AREAS]: [area(101, 'b', 40), area(102, 'b', 60)], [BUILDINGS]: [building('b', 70)], [ADMIN]: [admin('kreis', 'kb', 5)] });

    it('should equal the semantic whole when merging two Kreise into an empty tile', function () {
        var merged = merge.mergeTile(merge.mergeTile(null, contribA, filterA), contribB, filterB);
        var whole = tile({
            [AREAS]: contribA[AREAS].features.concat(contribB[AREAS].features),
            [BUILDINGS]: contribA[BUILDINGS].features.concat(contribB[BUILDINGS].features),
            [ADMIN]: contribA[ADMIN].features.concat(contribB[ADMIN].features)
        });
        expect(signatures(roundTrip(merged))).to.deep.equal(signatures(whole));
    });

    it('should give the same bytes for A then B and B then A', function () {
        var ab = merge.mergeTile(merge.mergeTile(null, contribA, filterA), contribB, filterB);
        var ba = merge.mergeTile(merge.mergeTile(null, contribB, filterB), contribA, filterA);
        expect(bytes(ab).equals(bytes(ba))).to.equal(true);
    });

    it('should leave the bytes unchanged when the same contribution is merged twice', function () {
        var once = merge.mergeTile(merge.mergeTile(null, contribA, filterA), contribB, filterB);
        var onceBytes = bytes(once);
        var again = merge.mergeTile(roundTrip(once), contribA, filterA);
        expect(bytes(again).equals(onceBytes)).to.equal(true);
        var againB = merge.mergeTile(roundTrip(again), contribB, filterB);
        expect(bytes(againB).equals(onceBytes)).to.equal(true);
    });

    it('should replace only the features of the owner', function () {
        var existing = merge.mergeTile(merge.mergeTile(null, contribA, filterA), contribB, filterB);
        var newA = tile({ [AREAS]: [area(3, 'a', 50)] });
        var merged = merge.mergeTile(existing, newA, filterA);
        var ids = merged[AREAS].features.map(function (f) { return f.id; });
        expect(ids).to.have.members([3, 101, 102]);
        expect(merged[BUILDINGS].features.map(function (f) { return f.properties.gemeinde; })).to.deep.equal(['b']);
    });

    it('should remove a Gemeinde that only the previous manifest knew', function () {
        var f = merge.buildOwnerFilter(
            { gemeinden: [{ id: 'a' }], adminIds: ['kreis:ka'] },
            { gemeinden: [{ id: 'a' }, { id: 'old' }], adminIds: ['kreis:ka', 'kreis:old'] }
        );
        var existing = tile({ [AREAS]: [area(1, 'a', 0), area(9, 'old', 5), area(101, 'b', 40)], [ADMIN]: [admin('kreis', 'old', 0), admin('kreis', 'kb', 0)] });
        var merged = merge.mergeTile(existing, tile({ [AREAS]: [area(1, 'a', 0)] }), f);
        expect(merged[AREAS].features.map(function (x) { return x.id; })).to.have.members([1, 101]);
        expect(merged[ADMIN].features.map(function (x) { return x.properties.id; })).to.deep.equal(['kb']);
    });

    it('should rebuild a tile without the owner when the contribution has none, and give null if nothing is left', function () {
        var existing = merge.mergeTile(merge.mergeTile(null, contribA, filterA), contribB, filterB);
        var withoutA = merge.mergeTile(existing, null, filterA);
        expect(signatures(withoutA)).to.deep.equal(signatures(contribB));
        expect(merge.mergeTile(contribA, null, filterA)).to.equal(null);
        expect(merge.mergeTile(null, null, filterA)).to.equal(null);
    });

    it('should create a tile from the contribution alone', function () {
        var merged = merge.mergeTile(null, contribA, filterA);
        expect(signatures(merged)).to.deep.equal(signatures(contribA));
    });

    it('should own admin features by type and id and keep a different type with the same id', function () {
        var existing = tile({ [ADMIN]: [admin('kreis', '5', 0), admin('gemeinde', '5', 3)] });
        var merged = merge.mergeTile(existing, null, filter([], ['kreis:5']));
        expect(merged[ADMIN].features.map(function (f) { return f.properties.type; })).to.deep.equal(['gemeinde']);
    });

    it('should keep a foreign feature without gemeinde', function () {
        var odd = { id: undefined, type: 1, properties: { name: 'x' }, geometry: [[[1, 1]]] };
        var existing = tile({ kataster_orte_1826v1: [odd] });
        var merged = merge.mergeTile(existing, null, filterA);
        expect(merged.kataster_orte_1826v1.features).to.have.length(1);
    });

    it('should pin the admin owner key to the manifest format', function () {
        expect(merge.adminOwnerKey('kreis', 'k1')).to.equal(manifestModule.adminKey('kreis', 'k1'));
    });

    it('should list the same layers as tileLayers.ts', function () {
        var text = fs.readFileSync(path.join(__dirname, '..', 'services', 'map', 'kataster', 'tileLayers.ts'), 'utf-8');
        var names = [];
        text.replace(/\{ name: '([a-z0-9_]+)', table:/g, function (m, name) { names.push(name); return m; });
        expect(merge.KNOWN_LAYERS).to.deep.equal(names);
    });

    describe('checkOwnedKept', function () {
        it('should accept other features that were added or changed when the owned ones are identical', function () {
            var ours = tile({ [AREAS]: [area(1, 'a', 0), area(5, 'b', 40)] });
            var later = tile({ [AREAS]: [area(1, 'a', 0), area(6, 'b', 60), area(7, 'c', 80)] });
            expect(merge.checkOwnedKept(ours, later, filter(['a'], []), '1/0/0')).to.deep.equal([]);
        });

        it('should report owned features that are missing, changed or added', function () {
            var ours = tile({ [AREAS]: [area(1, 'a', 0)] });
            expect(merge.checkOwnedKept(ours, tile({ [AREAS]: [area(5, 'b', 40)] }), filter(['a'], []), '1/0/0').join(' ')).to.contain('erwartet 1, gelesen 0');
            expect(merge.checkOwnedKept(ours, tile({ [AREAS]: [area(1, 'a', 2)] }), filter(['a'], []), '1/0/0')).to.have.length(1);
            expect(merge.checkOwnedKept(null, tile({ [AREAS]: [area(1, 'a', 0), area(5, 'b', 40)] }), filter(['a'], []), '1/0/0')).to.have.length(1);
            expect(merge.checkOwnedKept(null, tile({ [AREAS]: [area(5, 'b', 40)] }), filter(['a'], []), '1/0/0')).to.deep.equal([]);
        });
    });

    describe('checkMerged (review patches)', function () {
        it('should reject a contribution feature of an id that the Kreis no longer claims', function () {
            var union = filter(['a', 'old'], []);
            var strict = filter(['a'], []);
            var contrib = tile({ [AREAS]: [area(1, 'a', 0), area(2, 'old', 20)] });
            var merged = merge.mergeTile(null, contrib, union);
            expect(merge.checkMerged(null, merged, contrib, union, '1/0/0')).to.deep.equal([]);
            expect(merge.checkMerged(null, merged, contrib, union, '1/0/0', strict).join(' ')).to.contain('nicht zu diesem Kreis');
        });

        it('should report different extents of public tile and contribution', function () {
            var existing = tile({ [AREAS]: [area(5, 'b', 40)] });
            var contrib = { [AREAS]: { extent: 8192, features: [area(1, 'a', 0)] } };
            var merged = merge.mergeTile(existing, contrib, filterA);
            expect(merge.checkMerged(existing, merged, contrib, filterA, '1/0/0').join(' ')).to.contain('extent');
        });
    });

    describe('checkRoundTrip', function () {
        it('should accept an identical tile and report a lost feature', function () {
            var t = tile({ [AREAS]: [area(1, 'a', 0), area(2, 'a', 20)] });
            expect(merge.checkRoundTrip(t, roundTrip(t), '1/0/0')).to.deep.equal([]);
            var lost = tile({ [AREAS]: [area(1, 'a', 0)] });
            expect(merge.checkRoundTrip(t, lost, '1/0/0').join(' ')).to.contain('nach dem Kodieren');
        });
    });

    describe('checkMerged', function () {
        it('should accept a correct merge', function () {
            var existing = merge.mergeTile(null, contribB, filterB);
            var merged = merge.mergeTile(existing, contribA, filterA);
            expect(merge.checkMerged(existing, merged, contribA, filterA, '14/1/2')).to.deep.equal([]);
        });

        it('should report a fid clash naming tile and ids', function () {
            var existing = merge.mergeTile(null, tile({ [AREAS]: [area(5, 'b', 40)] }), filterB);
            var clash = tile({ [AREAS]: [area(5, 'a', 0)] });
            var merged = merge.mergeTile(existing, clash, filterA);
            var problems = merge.checkMerged(existing, merged, clash, filterA, '14/1/2');
            expect(problems).to.have.length(1);
            expect(problems[0]).to.contain('14/1/2').and.to.contain('5').and.to.contain('fid');
        });

        it('should report an unknown layer', function () {
            var odd = tile({ unknown_layer: [building('a', 0)] });
            var problems = merge.checkMerged(null, merge.mergeTile(null, odd, filterA), odd, filterA, '1/0/0');
            expect(problems.join(' ')).to.contain('unknown_layer');
        });

        it('should report a missing foreign feature', function () {
            var existing = merge.mergeTile(null, contribB, filterB);
            var merged = merge.mergeTile(existing, contribA, filterA);
            merged[AREAS].features = merged[AREAS].features.filter(function (f) { return f.id !== 101; });
            var problems = merge.checkMerged(existing, merged, contribA, filterA, '1/0/0');
            expect(problems.join(' ')).to.contain('anderer Kreise');
        });

        it('should report a foreign feature in the contribution', function () {
            var mixed = tile({ [AREAS]: [area(1, 'a', 0), area(101, 'b', 40)] });
            var merged = merge.mergeTile(null, mixed, filterA);
            var problems = merge.checkMerged(null, merged, mixed, filterA, '1/0/0');
            expect(problems.join(' ')).to.contain('nicht zu diesem Kreis');
        });

        it('should report owned features that differ from the contribution', function () {
            var merged = merge.mergeTile(null, contribA, filterA);
            merged[AREAS].features.pop();
            var problems = merge.checkMerged(null, merged, contribA, filterA, '1/0/0');
            expect(problems.join(' ')).to.contain('stimmen nicht mit dem Beitrag');
        });
    });
});
