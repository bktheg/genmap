var expect = require('chai').expect;
var fs = require('fs');
var os = require('os');
var path = require('path');
var crypto = require('crypto');
var lcModule = require('../services/publish/merge/localContribution');
var diff = require('../services/publish/merge/manifestDiff');
var tools = { sha256Hex: sha, parseManifest: diff.parseManifest, manifestFile: 'manifest.json' };
var lc = { readLocalContribution: function (b, k) { return lcModule.readLocalContribution(b, k, tools); } };

function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

describe('localContribution', function () {
    var base, folder;
    beforeEach(function () {
        base = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-lc-'));
        folder = path.join(base, 'k');
        fs.mkdirSync(path.join(folder, '1', '2'), { recursive: true });
        fs.writeFileSync(path.join(folder, '1', '2', '3.pbf'), 'abc');
        fs.writeFileSync(path.join(folder, '1', '2', '4.pbf'), 'def');
        writeManifest({ '1/2/3': sha(Buffer.from('abc')), '1/2/4': sha(Buffer.from('def')) });
    });
    afterEach(function () { fs.rmSync(base, { recursive: true, force: true }); });

    function writeManifest(tiles, kreis) {
        fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({
            manifestVersion: 1, kreis: kreis || 'k', genmapVersion: '0.1.0', gemeinden: [], adminIds: [], bbox: [0, 0, 1, 1], tiles: tiles
        }));
    }

    it('should read a valid contribution', function () {
        expect(Object.keys(lc.readLocalContribution(base, 'k').tiles)).to.have.length(2);
    });
    it('should complain about a missing contribution', function () {
        expect(function () { lc.readLocalContribution(base, 'other'); }).to.throw(/keinen Beitrag.*publish-prepare other/);
    });
    it('should detect a missing tile', function () {
        fs.unlinkSync(path.join(folder, '1', '2', '4.pbf'));
        expect(function () { lc.readLocalContribution(base, 'k'); }).to.throw(/1 Abweichungen.*1\/2\/4 fehlt/);
    });
    it('should detect a changed tile', function () {
        fs.writeFileSync(path.join(folder, '1', '2', '3.pbf'), 'abX');
        expect(function () { lc.readLocalContribution(base, 'k'); }).to.throw(/1\/2\/3 verändert/);
    });
    it('should detect an extra pbf', function () {
        fs.writeFileSync(path.join(folder, '1', '2', '9.pbf'), 'x');
        expect(function () { lc.readLocalContribution(base, 'k'); }).to.throw(/1\/2\/9 nicht im Manifest/);
    });
    it('should reject a manifest of another kreis', function () {
        writeManifest({}, 'x');
        expect(function () { lc.readLocalContribution(base, 'k'); }).to.throw(/gehört zu Kreis "x"/);
    });
    it('should cap the listed deviations', function () {
        var tiles = {};
        for (var i = 0; i < 12; i++) tiles['9/' + i + '/0'] = sha(Buffer.from('q'));
        writeManifest(tiles);
        expect(function () { lc.readLocalContribution(base, 'k'); }).to.throw(/und \d+ weitere/);
    });
});
