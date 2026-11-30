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
    });
});
