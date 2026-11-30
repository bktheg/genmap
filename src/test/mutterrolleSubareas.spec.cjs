var expect = require('chai').expect;
var mr = require('../services/map/kataster/mutterrolleModel');

function gem(id) { return { getId: function () { return id; } }; }

describe('mutterrolle subareas', function () {
    it('should create a Mutterrolle for an owner who only owns subareas', function () {
        var g = gem('g1');
        var map = new Map();
        mr.addSubareas(map, g, [
            { flur: 2, nr: '17', subareas: [{ eigentuemer: 'Hausbesitzer', mutterrolle: '99', typPlain: 'Haus', klasse: '1', flaeche: '10', reinertrag: '2' }] }
        ], function () { return 'Dorf'; }, function () { return [7, 51]; });
        var m = map.get('99');
        expect(m.name).to.equal('Hausbesitzer');
        expect(m.rows).to.have.length(0);
        expect(m.subareas).to.have.length(1);
        expect(m.subareas[0]).to.include({ flurNr: 2, parzelle: '17', lage: 'Dorf', kulturart: 'Haus', flaeche: '10' });
    });

    it('should append to an existing Mutterrolle and skip subareas without Mutterrolle', function () {
        var g = gem('g1');
        var map = new Map([['5', new mr.Mutterrolle('5', 'Bauer', g)]]);
        mr.addSubareas(map, g, [
            { flur: 1, nr: '1', subareas: [{ eigentuemer: 'X', mutterrolle: '5' }, { eigentuemer: 'Y' }] }
        ], function () { return null; }, function () { return null; });
        expect(map.size).to.equal(1);
        expect(map.get('5').name).to.equal('Bauer');
        expect(map.get('5').subareas).to.have.length(1);
    });

    it('should add only unknown Mutterrollen to the Eigentuemer list', function () {
        var g = gem('g1');
        var base = [new mr.Mutterrolle('5', 'Bauer', g)];
        var res = mr.mergeEigentuemer(base, [new mr.Mutterrolle('5', 'Bauer', g), new mr.Mutterrolle('99', 'Anton', g)]);
        expect(res.map(function (e) { return e.artikelNr; })).to.deep.equal(['99', '5']);
    });

    it('should prefer the master name for a new Mutterrolle', function () {
        var g = gem('g1');
        var map = new Map();
        mr.addSubareas(map, g, [{ flur: 1, nr: '1', subareas: [{ eigentuemer: 'Flurbuch Name', mutterrolle: '7' }] }],
            function () { return null; }, function () { return null; }, function (m) { return m == '7' ? 'Master Name' : undefined; });
        expect(map.get('7').name).to.equal('Master Name');
    });
});
