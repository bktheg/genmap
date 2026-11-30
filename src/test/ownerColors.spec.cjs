var expect = require('chai').expect;
var oc = require('../services/map/kataster/ownerColors');

describe('ownerColors', function () {
    it('should produce html color codes', function () {
        for (var i = 0; i < 50; i++) {
            expect(oc.ownerColor(i)).to.match(/^#[0-9a-f]{6}$/);
        }
    });

    it('should give 1500 owners nearly all distinct colors', function () {
        var seen = new Set();
        for (var i = 0; i < 1500; i++) {
            seen.add(oc.ownerColor(i));
        }
        expect(seen.size).to.be.above(1400);
    });

    it('should give the first two dozen owners distinct colors', function () {
        var seen = new Set();
        for (var i = 0; i < 24; i++) {
            seen.add(oc.ownerColor(i));
        }
        expect(seen.size).to.equal(24);
    });

    it('should depend only on frequency and name', function () {
        var a = oc.assignOwnerColors([{ name: 'B', count: 2 }, { name: 'A', count: 2 }, { name: 'C', count: 9 }]);
        var b = oc.assignOwnerColors([{ name: 'C', count: 9 }, { name: 'A', count: 2 }, { name: 'B', count: 2 }]);
        expect(a.get('C')).to.equal(oc.ownerColor(0));
        expect(a.get('A')).to.equal(oc.ownerColor(1));
        expect(a.get('B')).to.equal(oc.ownerColor(2));
        expect(Array.from(a)).to.have.deep.members(Array.from(b));
    });
});
