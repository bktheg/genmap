var expect = require('chai').expect;
var fs = require('fs');
var os = require('os');
var path = require('path');
var lcModule = require('../services/publish/merge/localContribution');
var diff = require('../services/publish/merge/manifestDiff');
var tilejsonPlan = require('../services/publish/merge/tilejsonPlan');

var ROOT = path.join(__dirname, '..', 'services', 'publish');
var BLOCKLIST = /\b(ETag|Bucket|IAM|ARN|Precondition|412|409)\b|\bS3\b(?!_ENDPOINT)|bedingt/;

function sourceFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).reduce(function (all, entry) {
        var full = path.join(dir, entry.name);
        if( entry.isDirectory() ) { return all.concat(sourceFiles(full)); }
        return /\.ts$/.test(entry.name) ? all.concat([full]) : all;
    }, []);
}

describe('message wording', function () {
    it('should not use AWS vocabulary in the user-visible texts of the publish commands', function () {
        var found = [];
        var files = sourceFiles(ROOT);
        expect(files.length).to.be.greaterThan(10);
        files.forEach(function (file) {
            fs.readFileSync(file, 'utf-8').split(/\r?\n/).forEach(function (line, i) {
                var trimmed = line.trim();
                if( trimmed.indexOf('//') === 0 || trimmed.indexOf('consola.debug') >= 0 ) { return; }
                if( !/new Error\(|consola\.(info|warn|error|success|start|log)\(|reason:/.test(line) ) { return; }
                var literals = line.match(/'[^']*'|`[^`]*`/g) || [];
                literals.forEach(function (literal) {
                    if( BLOCKLIST.test(literal) ) { found.push(path.relative(ROOT, file) + ':' + (i + 1) + ' ' + literal); }
                });
            });
        });
        expect(found).to.deep.equal([]);
    });

    describe('local contribution', function () {
        var base;
        beforeEach(function () {
            base = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-wording-'));
            fs.mkdirSync(path.join(base, 'k'));
        });
        afterEach(function () { fs.rmSync(base, { recursive: true, force: true }); });

        it('should tell to run publish-prepare again for a broken local manifest', function () {
            fs.writeFileSync(path.join(base, 'k', 'manifest.json'), '{ nicht json');
            var tools = { sha256Hex: function () { return ''; }, parseManifest: diff.parseManifest, manifestFile: 'manifest.json' };
            expect(function () { lcModule.readLocalContribution(base, 'k', tools); }).to.throw(/kein gültiges JSON\. Bitte "genmap publish-prepare k" erneut ausführen\./);
        });
    });

    it('should tell to inform the maintainer for a broken published tilejson', function () {
        expect(function () { tilejsonPlan.parseBbox([1, 2], 'tilejson.json'); }).to.throw(/Bitte den Betreuer informieren\./);
    });
});
