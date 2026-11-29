var chai = require('chai');
var expect = chai.expect;
var zlib = require('zlib');
var helpers = Object.assign({}, require('../services/map/kataster/tileExportHelpers'), require('../services/utils/tileBytes'));

describe('tileExportHelpers', function () {
    describe('gzipTile', function () {
        it('should round trip with a normalised header', function () {
            var raw = Buffer.from('some tile bytes some tile bytes some tile bytes');
            var gz = helpers.gzipTile(raw);
            expect(zlib.gunzipSync(gz).equals(raw)).to.equal(true);
            expect(gz.slice(4, 8).equals(Buffer.alloc(4))).to.equal(true);
            expect(gz[9]).to.equal(3);
            expect(helpers.gzipTile(raw).equals(gz)).to.equal(true);
        });
    });

    describe('tileFilePath', function () {
        it('should use forward slashes', function () {
            expect(helpers.tileFilePath(14, 8500, 5600)).to.equal('14/8500/5600.pbf');
        });
    });

    describe('childTiles', function () {
        it('should return four children in fixed order', function () {
            expect(helpers.childTiles(0, 0, 0, 16)).to.deep.equal([[1, 0, 0], [1, 1, 0], [1, 0, 1], [1, 1, 1]]);
            expect(helpers.childTiles(15, 1, 2, 16)).to.deep.equal([[16, 2, 4], [16, 3, 4], [16, 2, 5], [16, 3, 5]]);
        });

        it('should return no children at max zoom', function () {
            expect(helpers.childTiles(16, 5, 5, 16)).to.deep.equal([]);
        });
    });

    describe('classifyTileSize', function () {
        it('should treat the limits as exclusive', function () {
            expect(helpers.classifyTileSize(200 * 1024)).to.equal('ok');
            expect(helpers.classifyTileSize(200 * 1024 + 1)).to.equal('warn');
            expect(helpers.classifyTileSize(500 * 1024)).to.equal('warn');
            expect(helpers.classifyTileSize(500 * 1024 + 1)).to.equal('fail');
        });
    });

    describe('tilejsonText', function () {
        it('should indent with four spaces and end with a newline', function () {
            var text = helpers.tilejsonText({ a: { b: 1 } });
            expect(text.endsWith('\n')).to.equal(true);
            expect(text).to.equal('{\n    "a": {\n        "b": 1\n    }\n}\n');
        });
    });

    describe('roundBounds', function () {
        it('should round to six decimals', function () {
            expect(helpers.roundBounds([7.12345678, 51.1, 8, 52.9999999])).to.deep.equal([7.123457, 51.1, 8, 53]);
        });
    });
});
