var expect = require('chai').expect;
var tg = require('../services/map/kataster/tileGemeinden');

function g(id, done) {
    return { getId: () => id, isPartsDone: () => done };
}

describe('tileGemeinden', function () {
    it('should keep only Gemeinden with data, sorted by id', function () {
        var list = [g('b', true), g('x', false), g('a', true)];
        expect(tg.selectGemeindenForTiles(list).map(x => x.getId())).to.deep.equal(['a', 'b']);
    });

    it('should return an empty list when no Gemeinde has data', function () {
        expect(tg.selectGemeindenForTiles([g('a', false)])).to.deep.equal([]);
    });

    it('should not mutate the input', function () {
        var list = [g('b', true), g('a', true)];
        tg.selectGemeindenForTiles(list);
        expect(list.map(x => x.getId())).to.deep.equal(['b', 'a']);
    });
});
