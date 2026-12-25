var expect = require('chai').expect;
var fs = require('fs');
var path = require('path');

describe('publish/merge imports', function () {
    var dir = path.join(__dirname, '..', 'services', 'publish', 'merge');
    it('should not import database, map/kataster (except the pure metadataFragments), contribution or tileExporter (AD-3)', function () {
        var files = fs.readdirSync(dir).filter(function (f) { return f.endsWith('.ts'); });
        expect(files.length).to.be.greaterThan(0);
        files.forEach(function (f) {
            var lines = fs.readFileSync(path.join(dir, f), 'utf-8').split('\n').filter(function (l) { return /^\s*import\b/.test(l) || /require\(/.test(l); });
            lines.forEach(function (l) {
                expect(l, f).to.not.match(/database|#kataster\/(?!metadataFragments')|publish\/contribution\/contribution'|tileExporter|gemeindeType/);
            });
        });
    });
});

describe('publish/merge read-only checks', function () {
    var dir = path.join(__dirname, '..', 'services', 'publish', 'merge');
    var files = ['verifyPlan.ts', 'verifyRun.ts', 'restorePlan.ts', 'clashPlan.ts', 'clashRun.ts'];
    it('should not use S3 write commands in the verify and plan modules', function () {
        files.forEach(function (f) {
            var text = fs.readFileSync(path.join(dir, f), 'utf-8');
            expect(text, f).to.not.match(/PutObject|DeleteObject|CreateInvalidation|writePublicTile|deletePublicTile|writeManifest|invalidatePaths/);
            expect(text, f).to.not.match(/client-s3|client-cloudfront/);
        });
    });
    it('should do S3 writes in restoreRun only through the tileStore functions', function () {
        var text = fs.readFileSync(path.join(dir, 'restoreRun.ts'), 'utf-8');
        expect(text).to.not.match(/PutObject|DeleteObject|CreateInvalidation|client-s3|client-cloudfront|writeManifest|invalidatePaths/);
    });
});
