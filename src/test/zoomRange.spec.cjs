var chai = require('chai');
var expect = chai.expect;
var zoomRange = require('../services/map/kataster/zoomRange');

describe('zoomRange', function () {
    describe('constants', function () {
        it('should pin the defaults and limits', function () {
            expect(zoomRange.DEFAULT_AREAS_MIN_ZOOM).to.equal(13);
            expect(zoomRange.DEFAULT_MERGED_MAX_ZOOM).to.equal(14);
            expect(zoomRange.MIN_ZOOM).to.equal(0);
            expect(zoomRange.MAX_ZOOM).to.equal(16);
        });
    });

    describe('parseZoom', function () {
        [null, undefined, '', '  '].forEach(function (raw) {
            it('should return the default for ' + JSON.stringify(raw), function () {
                expect(zoomRange.parseZoom(raw, 13, 'g1', 'AreasMinZoom')).to.equal(13);
                expect(zoomRange.parseZoom(raw, 14, 'g1', 'MergedMaxZoom')).to.equal(14);
            });
        });

        [['0', 0], ['16', 16], ['11', 11], [' 12 ', 12], ['013', 13]].forEach(function (c) {
            it('should parse ' + JSON.stringify(c[0]), function () {
                expect(zoomRange.parseZoom(c[0], 13, 'g1', 'AreasMinZoom')).to.equal(c[1]);
            });
        });

        ['abc', '13.5', '1e1', '-1', '17', '99', '13,0', '+5'].forEach(function (raw) {
            it('should reject ' + JSON.stringify(raw) + ' naming Gemeinde, column and value', function () {
                var fn = function () { return zoomRange.parseZoom(raw, 13, 'gemX', 'AreasMinZoom'); };
                expect(fn).to.throw(/gemX/);
                expect(fn).to.throw(/AreasMinZoom/);
                expect(fn).to.throw('"' + raw + '"');
            });
        });
    });
});
