var chai = require('chai');
var expect = chai.expect;
var postgisVersion = require('../services/map/kataster/postgisVersion');

describe('postgisVersion', function () {
    describe('parsePostgisVersion', function () {
        it('should parse full versions', function () {
            expect(postgisVersion.parsePostgisVersion('3.6.2')).to.deep.equal([3, 6, 2]);
            expect(postgisVersion.parsePostgisVersion('3.0.0')).to.deep.equal([3, 0, 0]);
            expect(postgisVersion.parsePostgisVersion('2.5.5')).to.deep.equal([2, 5, 5]);
        });
        it('should default a missing patch to 0', function () {
            expect(postgisVersion.parsePostgisVersion('3.1')).to.deep.equal([3, 1, 0]);
        });
        it('should throw on garbage', function () {
            expect(() => postgisVersion.parsePostgisVersion('')).to.throw();
            expect(() => postgisVersion.parsePostgisVersion('abc')).to.throw();
            expect(() => postgisVersion.parsePostgisVersion(null)).to.throw();
        });
    });

    describe('assertPostgisVersion', function () {
        it('should accept 3.0 and newer', function () {
            expect(() => postgisVersion.assertPostgisVersion('3.0.0')).to.not.throw();
            expect(() => postgisVersion.assertPostgisVersion('3.6.2')).to.not.throw();
        });
        it('should reject older versions with a German message', function () {
            expect(() => postgisVersion.assertPostgisVersion('2.5.5')).to.throw(/2\.5\.5.*zu alt.*3\.0/);
            expect(() => postgisVersion.assertPostgisVersion('2.9.0')).to.throw(/2\.9\.0/);
        });
        it('should compare numerically', function () {
            expect(() => postgisVersion.assertPostgisVersion('3.10.0', '3.9.0')).to.not.throw();
            expect(() => postgisVersion.assertPostgisVersion('3.9.0', '3.10.0')).to.throw();
        });
    });
});
