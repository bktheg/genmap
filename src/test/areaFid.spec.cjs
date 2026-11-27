var chai = require('chai');
var crypto = require('crypto');
var expect = chai.expect;
var areaFid = require('../services/map/kataster/areaFid');

describe('areaFid', function () {
    describe('gemeindePrefix', function () {
        it('should return the known value for dortmund', function () {
            expect(areaFid.gemeindePrefix('dortmund')).to.equal(2482978994);
        });
        it('should be below 2^33 and deterministic', function () {
            var p = areaFid.gemeindePrefix('dortmund');
            expect(p).to.be.below(Math.pow(2, 33));
            expect(areaFid.gemeindePrefix('dortmund')).to.equal(p);
        });
        it('should differ between ids', function () {
            expect(areaFid.gemeindePrefix('dortmund')).to.not.equal(areaFid.gemeindePrefix('bochum'));
        });
        it('should hash the UTF-8 bytes of non-ASCII ids', function () {
            var d = crypto.createHash('sha256').update(Buffer.from('münster', 'utf8')).digest();
            var expected = Number((BigInt('0x' + d.subarray(0, 5).toString('hex'))) >> 7n);
            expect(areaFid.gemeindePrefix('münster')).to.equal(expected);
        });
    });

    describe('areaFid', function () {
        it('should combine prefix and n', function () {
            expect(areaFid.areaFid(5, 1)).to.equal(5 * 1048576 + 1);
        });
        it('should accept the maximum n', function () {
            expect(areaFid.areaFid(5, 1048575)).to.equal(5 * 1048576 + 1048575);
        });
        it('should reject n=0 and n=2^20', function () {
            expect(function () { areaFid.areaFid(5, 0); }).to.throw();
            expect(function () { areaFid.areaFid(5, 1048576); }).to.throw();
        });
        it('should stay a safe integer for the largest prefix', function () {
            var v = areaFid.areaFid(Math.pow(2, 33) - 1, 1048575);
            expect(Number.isSafeInteger(v)).to.equal(true);
        });
    });

    describe('findPrefixClashes', function () {
        it('should find no clash for distinct ids', function () {
            expect(areaFid.findPrefixClashes(['dortmund', 'bochum', 'münster'])).to.deep.equal([]);
        });
        it('should report a group when the prefix function collides', function () {
            var r = areaFid.findPrefixClashes(['a', 'b', 'c'], function (id) { return id === 'c' ? 2 : 1; });
            expect(r).to.deep.equal([{ prefix: 1, ids: ['a', 'b'] }]);
        });
    });
});
