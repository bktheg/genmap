var expect = require('chai').expect;
var keys = require('../services/publish/store/objectKeys');

describe('objectKeys', function () {
    it('should keep the key layout', function () {
        expect(keys.TILESET_PREFIX).to.equal('tilesets/kataster1826/');
        expect(keys.MANIFEST_PREFIX).to.equal('manifests/');
        expect(keys.TILEJSON_KEY).to.equal('tilesets/kataster1826/tilejson.json');
        expect(keys.manifestKey('dortmund')).to.equal('manifests/dortmund/manifest.json');
        expect(keys.tileKey('14/8530/5451')).to.equal('tilesets/kataster1826/14/8530/5451.pbf');
        expect(keys.metadataKey('admin.json')).to.equal('admin.json');
        expect(keys.METADATA_PREFIX).to.equal('metadata/');
        expect(keys.METADATA_INDEX_KEY).to.equal('metadata/index.json');
        expect(keys.fragmentKey('dortmund', 'admin.json')).to.equal('metadata/dortmund/admin.json');
    });
});

describe('objectKeys.tileNameFromKey', function () {
    it('should invert tileKey', function () {
        ['0/0/0', '14/8530/5451'].forEach(function (t) {
            expect(keys.tileNameFromKey(keys.tileKey(t))).to.equal(t);
        });
    });
    it('should reject other keys', function () {
        expect(keys.tileNameFromKey('tilesets/kataster1826/tilejson.json')).to.equal(null);
        expect(keys.tileNameFromKey('tilesets/kataster1826/1/2.pbf')).to.equal(null);
        expect(keys.tileNameFromKey('tilesets/other/1/2/3.pbf')).to.equal(null);
        expect(keys.tileNameFromKey('tilesets/kataster1826/1/2/3.pbf.bak')).to.equal(null);
        expect(keys.tileNameFromKey('manifests/x/manifest.json')).to.equal(null);
    });
    it('should reject non-canonical numbers', function () {
        expect(keys.tileNameFromKey('tilesets/kataster1826/014/1/2.pbf')).to.equal(null);
        expect(keys.tileNameFromKey('tilesets/kataster1826/99999/1/2.pbf')).to.equal(null);
    });
});
