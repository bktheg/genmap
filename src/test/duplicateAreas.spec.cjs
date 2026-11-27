var chai = require('chai');
var expect = chai.expect;
var duplicateAreas = require('../services/map/kataster/duplicateAreas');

function row(over) {
    return Object.assign({gemeinde: 'dortmund', flur: 1, nr: '10', typ: 0, yearFrom: 1820, yearTill: 1900, fortschreibung: null, geometryHash: 'abc'}, over || {});
}

describe('duplicateAreas', function () {
    it('should return [] for empty input', function () {
        expect(duplicateAreas.findDuplicateAreas([])).to.deep.equal([]);
    });
    it('should report two identical rows as one group with 2 copies', function () {
        var r = duplicateAreas.findDuplicateAreas([row(), row()]);
        expect(r).to.have.length(1);
        expect(r[0]).to.deep.equal({gemeinde: 'dortmund', flur: 1, nr: '10', typ: 0, yearFrom: 1820, yearTill: 1900, fortschreibung: '', copies: 2});
    });
    it('should count three copies', function () {
        var r = duplicateAreas.findDuplicateAreas([row(), row(), row()]);
        expect(r).to.have.length(1);
        expect(r[0].copies).to.equal(3);
    });
    it('should not report the same key with different geometry', function () {
        expect(duplicateAreas.findDuplicateAreas([row(), row({geometryHash: 'def'})])).to.deep.equal([]);
    });
    [
        ['gemeinde', 'bochum'], ['flur', 2], ['nr', '11'], ['typ', 1],
        ['yearFrom', 1821], ['yearTill', 1901], ['fortschreibung', 'X']
    ].forEach(function (c) {
        it('should not report rows differing in ' + c[0], function () {
            var o = {};
            o[c[0]] = c[1];
            expect(duplicateAreas.findDuplicateAreas([row(), row(o)])).to.deep.equal([]);
        });
    });
    it('should report two groups independent of input order', function () {
        var a = [row(), row(), row({nr: '20', geometryHash: 'x'}), row({nr: '20', geometryHash: 'x'}), row({nr: '30'})];
        var expected = duplicateAreas.findDuplicateAreas(a);
        expect(expected).to.have.length(2);
        expect(expected.map(function (g) { return g.nr; })).to.deep.equal(['10', '20']);
        expect(duplicateAreas.findDuplicateAreas(a.slice().reverse())).to.deep.equal(expected);
        expect(duplicateAreas.findDuplicateAreas([a[2], a[4], a[0], a[3], a[1]])).to.deep.equal(expected);
    });
    it('should treat null and empty string alike without throwing', function () {
        var r = duplicateAreas.findDuplicateAreas([row({nr: null, fortschreibung: null}), row({nr: '', fortschreibung: ''})]);
        expect(r).to.have.length(1);
        expect(r[0].copies).to.equal(2);
        expect(r[0].nr).to.equal('');
        expect(r[0].fortschreibung).to.equal('');
    });
    it('should sort by code units, not locale', function () {
        var r = duplicateAreas.findDuplicateAreas([
            row({nr: 'a', geometryHash: '1'}), row({nr: 'a', geometryHash: '1'}),
            row({nr: 'B', geometryHash: '1'}), row({nr: 'B', geometryHash: '1'})]);
        expect(r.map(function (g) { return g.nr; })).to.deep.equal(['B', 'a']);
    });
});
