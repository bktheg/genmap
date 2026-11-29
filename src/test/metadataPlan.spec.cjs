var expect = require('chai').expect;
var plan = require('../services/publish/merge/metadataPlan');

describe('metadataPlan', function () {
    it('should validate names', function () {
        expect(plan.isPublishableName('parzellen_dortmund_1.json')).to.equal(true);
        expect(plan.isPublishableName('admin.json')).to.equal(true);
        expect(plan.isPublishableName('haeuserbuch_dortmund.json')).to.equal(true);
        ['a/b.json', '..json', 'a..b.json', ' x.json', 'x y.json', 'x.txt', '.json', 'ä.json', '../x.json', 'index.json', 'manifests.json', 'Admin-1.json', 'parzellen_.json'].forEach(function (n) {
            expect(plan.isPublishableName(n), n).to.equal(false);
        });
    });

    it('should select files, ignore folders and other extensions, warn about bad names', function () {
        var r = plan.selectFiles([
            { name: 'parzellen_b_1.json', isFile: true },
            { name: 'admin.json', isFile: true },
            { name: 'Z.json', isFile: true },
            { name: 'sub.json', isFile: false },
            { name: 'x.txt', isFile: true },
            { name: 'bad name.json', isFile: true }
        ]);
        expect(r.files).to.deep.equal(['admin.json', 'parzellen_b_1.json']);
        expect(r.skipped).to.deep.equal(['Z.json', 'bad name.json']);
    });

    it('should classify', function () {
        expect(plan.classify({ sha256: 'a' }, null)).to.equal('new');
        expect(plan.classify({ sha256: 'a' }, { sha256: 'a' })).to.equal('unchanged');
        expect(plan.classify({ sha256: 'a' }, { sha256: 'b' })).to.equal('changed');
        expect(plan.classify({ sha256: 'a' }, { sha256: null })).to.equal('changed');
    });

    it('should list changed paths', function () {
        expect(plan.changedPaths({ new: ['b.json'], changed: ['a.json'], unchanged: ['c.json'] })).to.deep.equal(['/a.json', '/b.json']);
    });

    it('should format and truncate the plan', function () {
        var keys = [];
        for (var i = 0; i < 25; i++) keys.push('f' + i + '.json');
        var lines = plan.formatPlan({ new: keys, changed: [], unchanged: ['u.json'] }, false);
        expect(lines[0]).to.equal('Metadaten-Dateien: neu: 25, geändert: 0, unverändert: 1');
        expect(lines).to.include('… und 5 weitere (alle mit --verbose)');
        expect(lines.join('\n')).to.contain('unverändert u.json');
        expect(plan.formatPlan({ new: keys, changed: [], unchanged: ['u.json'] }, true).join('\n')).to.contain('unverändert u.json');
        expect(plan.REMINDER).to.contain('Epic 4');
    });
});
