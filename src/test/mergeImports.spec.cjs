var expect = require('chai').expect;
var fs = require('fs');
var path = require('path');

describe('publish/merge imports', function () {
    var dir = path.join(__dirname, '..', 'services', 'publish', 'merge');
    it('should not import database, map/kataster, contribution or tileExporter (AD-3)', function () {
        var files = fs.readdirSync(dir).filter(function (f) { return f.endsWith('.ts'); });
        expect(files.length).to.be.greaterThan(0);
        files.forEach(function (f) {
            var lines = fs.readFileSync(path.join(dir, f), 'utf-8').split('\n').filter(function (l) { return /^\s*import\b/.test(l) || /require\(/.test(l); });
            lines.forEach(function (l) {
                expect(l, f).to.not.match(/database|#kataster|publish\/contribution\/contribution'|tileExporter|gemeindeType/);
            });
        });
    });
});
