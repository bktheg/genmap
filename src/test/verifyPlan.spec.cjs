var expect = require('chai').expect;
var plan = require('../services/publish/merge/verifyPlan');
var merge = require('../services/publish/merge/tileMerge');
var manifestDiff = require('../services/publish/merge/manifestDiff');

var AREAS = 'kataster_areas_1826v2';
var BUILDINGS = 'kataster_buildings_1826';
var ADMIN = 'kataster_admin_1826v1';

var RULES = { knownLayers: merge.KNOWN_LAYERS, areasLayer: merge.AREAS_LAYER, ownerOf: merge.ownerOf, byTile: manifestDiff.byTile };

function feature(id, props) {
    return { id: id, type: 3, properties: props, geometry: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
}
function area(id, gemeinde) {
    return feature(id, { gemeinde: gemeinde, flur: 1 });
}
function admin(type, id) {
    return feature(undefined, { type: type, id: id });
}
function tile(layers) {
    var result = {};
    Object.keys(layers).forEach(function (name) { result[name] = { extent: 4096, features: layers[name] }; });
    return result;
}
function manifest(kreis, gemeinden, adminIds, tiles) {
    var t = {};
    (tiles || []).forEach(function (n) { t[n] = 'a'.repeat(64); });
    return { kreis: kreis, manifest: { gemeinden: gemeinden.map(function (g) { return { id: g }; }), adminIds: adminIds || [], tiles: t } };
}
function kinds(problems) {
    return problems.map(function (p) { return p.kind; });
}

describe('verifyPlan', function () {
    var manifests = [manifest('a', ['1', '2'], ['kreis:k1'], ['14/1/1', '14/1/2']), manifest('b', ['3'], [], ['14/1/2'])];
    var index = plan.ownerIndex(manifests);

    it('should find nothing wrong in a consistent tile', function () {
        var decoded = tile({ [AREAS]: [area(1, '1'), area(2, '2')], [ADMIN]: [admin('kreis', 'k1')] });
        expect(plan.verifyTile('14/1/1', decoded, index, ['a'], RULES)).to.deep.equal([]);
    });
    it('should report an unknown layer', function () {
        var problems = plan.verifyTile('14/1/1', tile({ foo: [area(1, '1')] }), index, ['a'], RULES);
        expect(kinds(problems)).to.deep.equal(['layer']);
        expect(problems[0].text).to.contain('"foo"');
    });
    it('should not owner-check features of an unknown layer', function () {
        var problems = plan.verifyTile('14/1/1', tile({ foo: [area(1, '99')] }), index, ['a'], RULES);
        expect(kinds(problems)).to.deep.equal(['layer']);
    });
    it('should treat missing properties and null gemeinde as no owner', function () {
        expect(merge.ownerOf(AREAS, { id: 1, properties: null })).to.equal(null);
        expect(merge.ownerOf(AREAS, feature(1, { gemeinde: null }))).to.equal(null);
    });
    it('should report a duplicate fid within a tile but not the same fid in two tiles', function () {
        var dup = plan.verifyTile('14/1/1', tile({ [AREAS]: [area(7, '1'), area(7, '1')] }), index, ['a'], RULES);
        expect(kinds(dup)).to.deep.equal(['fid']);
        expect(dup[0].text).to.contain('7');
        expect(plan.verifyTile('14/1/1', tile({ [AREAS]: [area(7, '1')] }), index, ['a'], RULES)).to.deep.equal([]);
        expect(plan.verifyTile('14/1/2', tile({ [AREAS]: [area(7, '1')] }), index, ['a'], RULES)).to.deep.equal([]);
    });
    it('should report features of a Gemeinde in no manifest once per id with a count', function () {
        var problems = plan.verifyTile('14/1/1', tile({ [AREAS]: [area(1, '99'), area(2, '99'), area(3, '1')] }), index, ['a'], RULES);
        expect(kinds(problems)).to.deep.equal(['unknownOwner']);
        expect(problems[0].text).to.contain('2 Objekte').and.to.contain('Gemeinde 99');
    });
    it('should report an admin feature with an unknown type:id', function () {
        var problems = plan.verifyTile('14/1/1', tile({ [ADMIN]: [admin('kreis', 'k9')] }), index, ['a'], RULES);
        expect(kinds(problems)).to.deep.equal(['unknownOwner']);
        expect(problems[0].text).to.contain('kreis:k9');
    });
    it('should report features without owner fields', function () {
        var problems = plan.verifyTile('14/1/1', tile({ [BUILDINGS]: [feature(undefined, { typ: 1 })] }), index, ['a'], RULES);
        expect(kinds(problems)).to.deep.equal(['unknownOwner']);
    });
    it('should compare a numeric gemeinde with the string id of the manifest', function () {
        expect(plan.verifyTile('14/1/1', tile({ [AREAS]: [area(1, 1)] }), index, ['a'], RULES)).to.deep.equal([]);
    });
    it('should report the same id in two manifests once per id', function () {
        var conflicting = plan.ownerIndex([manifest('a', ['1'], ['kreis:k1']), manifest('b', ['1', '2'], ['kreis:k1'])]);
        var problems = plan.ownerConflicts(conflicting);
        expect(problems).to.have.length(2);
        expect(kinds(problems)).to.deep.equal(['doubleOwner', 'doubleOwner']);
        expect(problems[0].text).to.contain('a, b');
        expect(plan.ownerConflicts(index)).to.deep.equal([]);
    });
    it('should report a public tile that no manifest lists', function () {
        var problems = plan.verifyTile('14/9/9', tile({ [AREAS]: [area(1, '1')] }), index, [], RULES);
        expect(kinds(problems)).to.deep.equal(['unlistedTile']);
    });
    it('should report a manifest tile that is missing in the public tileset', function () {
        var problems = plan.verifyTileSet(['14/1/1'], manifests);
        expect(kinds(problems)).to.deep.equal(['missingTile', 'missingTile']);
        expect(problems.map(function (p) { return p.tile; })).to.deep.equal(['14/1/2', '14/1/2']);
        expect(problems[0].text).to.contain('Kreis a');
        expect(plan.verifyTileSet(['14/1/1', '14/1/2'], manifests)).to.deep.equal([]);
    });
    it('should report features of a Kreis in a tile its manifest does not list', function () {
        var problems = plan.verifyTile('14/1/1', tile({ [AREAS]: [area(1, '3'), area(2, '1')] }), index, ['a'], RULES);
        expect(kinds(problems)).to.deep.equal(['foreignTile']);
        expect(problems[0].text).to.contain('Kreis b');
    });
    it('should build the listing of tiles per Kreis', function () {
        var listed = plan.listedByTile(manifests);
        expect(listed.get('14/1/2')).to.deep.equal(['a', 'b']);
        expect(listed.get('14/1/1')).to.deep.equal(['a']);
    });

    describe('formatReport', function () {
        var info = { tiles: 5, kreise: 2, ownersIncomplete: false };
        it('should print an explicit success line', function () {
            expect(plan.formatReport([], info, RULES)).to.deep.equal(['Keine Probleme gefunden: 5 Kacheln, 2 Kreise geprüft.']);
        });
        it('should group, cap at 20 entries, sort by tile and be stable', function () {
            var problems = [];
            for (var i = 30; i >= 1; i--) {
                problems.push({ kind: 'unlistedTile', tile: '14/1/' + i, text: 'Kachel 14/1/' + i + ': wird von keinem Manifest aufgeführt' });
            }
            problems.push({ kind: 'layer', tile: '14/1/1', text: 'Kachel 14/1/1: unbekannte Ebene "x"' });
            problems.push({ kind: 'doubleOwner', tile: null, text: 'Gemeinde 1 steht in den Manifesten von a, b' });
            var lines = plan.formatReport(problems, info, RULES);
            var again = plan.formatReport(problems.slice().reverse(), info, RULES);
            expect(lines).to.deep.equal(again);
            expect(lines.indexOf('Unbekannte Ebenen (1):')).to.be.lessThan(lines.indexOf('Öffentliche Kacheln, die kein Manifest aufführt (30):'));
            var start = lines.indexOf('Öffentliche Kacheln, die kein Manifest aufführt (30):');
            expect(lines[start + 1]).to.contain('14/1/1:');
            expect(lines[start + 2]).to.contain('14/1/2:');
            expect(lines[start + 20]).to.contain('14/1/20:');
            expect(lines[start + 21]).to.equal('  … und 10 weitere');
            var last = lines[lines.length - 1];
            expect(last).to.contain('32 Probleme gefunden').and.to.contain('5 Kacheln').and.to.contain('30 × Öffentliche Kacheln');
        });
        it('should say when the owner check is incomplete', function () {
            var lines = plan.formatReport([{ kind: 'manifest', tile: null, text: 'kaputt' }], { tiles: 1, kreise: 1, ownersIncomplete: true }, RULES);
            expect(lines[lines.length - 1]).to.contain('unvollständig');
        });
    });
});
