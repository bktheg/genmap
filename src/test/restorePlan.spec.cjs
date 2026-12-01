var expect = require('chai').expect;
var rp = require('../services/publish/merge/restorePlan');
var manifestDiff = require('../services/publish/merge/manifestDiff');

var H1 = '1'.repeat(64);
var H2 = '2'.repeat(64);
var H3 = '3'.repeat(64);

function run(tiles) {
    return { run: '20261129-101500', kreise: ['dortmund'], tiles: tiles };
}
function plan(info, current, backups, force) {
    var result = {};
    rp.planRestore(info, current, backups, !!force, manifestDiff.byTile).forEach(function (i) { result[i.tile] = i; });
    return result;
}

describe('restorePlan', function () {
    describe('validRunName', function () {
        it('should accept run folder names', function () {
            expect(rp.validRunName('20261129-101500')).to.equal(true);
            expect(rp.validRunName('20261129-101500-2')).to.equal(true);
        });
        it('should reject everything else', function () {
            ['../x', 'a/b', '', '20261129-1015', '..', '20261129-101500/..', '20261129-101500\\x', undefined].forEach(function (n) {
                expect(rp.validRunName(n), String(n)).to.equal(false);
            });
        });
    });

    describe('parseRunInfo', function () {
        it('should parse a valid run.json', function () {
            var text = JSON.stringify(run({ '14/1/1': { before: H1, after: H2 }, '14/1/2': { before: null, after: H3 } }));
            var info = rp.parseRunInfo(text, 'run.json');
            expect(info.kreise).to.deep.equal(['dortmund']);
            expect(Object.keys(info.tiles)).to.have.length(2);
        });
        it('should reject invalid files with a German message naming the file', function () {
            var bad = [
                'no json',
                '[]',
                JSON.stringify({ kreise: [], tiles: {} }),
                JSON.stringify({ run: 'x', kreise: 'a', tiles: {} }),
                JSON.stringify({ run: 'x', kreise: [] }),
                JSON.stringify(run({ '14/1': { before: H1, after: H2 } })),
                JSON.stringify(run({ '14/1/1': { before: 'abc', after: H2 } })),
                JSON.stringify(run({ '14/1/1': { before: H1 } })),
                JSON.stringify(run({ '14/1/1': { before: null, after: null } }))
            ];
            bad.forEach(function (text) {
                expect(function () { rp.parseRunInfo(text, 'x/run.json'); }, text).to.throw(/x\/run\.json/);
            });
        });
    });

    describe('planRestore', function () {
        var info = run({
            '14/1/1': { before: H1, after: H2 },
            '14/1/2': { before: null, after: H2 },
            '14/1/3': { before: H1, after: null },
            '14/1/4': { before: H1, after: H2 }
        });
        var backups = { '14/1/1': true, '14/1/3': true, '14/1/4': true };

        it('should restore, delete and recreate when the tile still equals what the run wrote', function () {
            var result = plan(info, { '14/1/1': H2, '14/1/2': H2, '14/1/3': null, '14/1/4': H2 }, backups);
            expect(result['14/1/1']).to.deep.equal({ tile: '14/1/1', action: 'restore', forced: false });
            expect(result['14/1/2'].action).to.equal('delete');
            expect(result['14/1/3'].action).to.equal('restore');
            expect(result['14/1/4'].action).to.equal('restore');
        });
        it('should recognise tiles that are already in the pre-run state', function () {
            var result = plan(info, { '14/1/1': H1, '14/1/2': null, '14/1/3': H1, '14/1/4': H1 }, backups);
            Object.keys(result).forEach(function (t) { expect(result[t].action, t).to.equal('already'); });
        });
        it('should skip tiles that changed since the run unless forced', function () {
            var current = { '14/1/1': H3, '14/1/2': H3, '14/1/3': H3, '14/1/4': null };
            var result = plan(info, current, backups);
            Object.keys(result).forEach(function (t) { expect(result[t].action, t).to.equal('skip-changed'); });
            var forced = plan(info, current, backups, true);
            expect(forced['14/1/1']).to.deep.equal({ tile: '14/1/1', action: 'restore', forced: true });
            expect(forced['14/1/2']).to.deep.equal({ tile: '14/1/2', action: 'delete', forced: true });
            expect(forced['14/1/4']).to.deep.equal({ tile: '14/1/4', action: 'restore', forced: true });
        });
        it('should never delete a missing tile even if forced', function () {
            var result = plan(info, { '14/1/2': null }, backups, true);
            expect(result['14/1/2'].action).to.equal('already');
        });
        it('should report a missing backup', function () {
            var result = plan(info, { '14/1/1': H2 }, {});
            expect(result['14/1/1'].action).to.equal('error-no-backup');
        });
        it('should sort by tile order', function () {
            var items = rp.planRestore(run({ '14/1/10': { before: null, after: H1 }, '14/1/9': { before: null, after: H1 } }), {}, {}, false, manifestDiff.byTile);
            expect(items.map(function (i) { return i.tile; })).to.deep.equal(['14/1/9', '14/1/10']);
        });
    });

    describe('formatting', function () {
        var info = run({ '14/1/1': { before: null, after: H1 } });
        it('should name the deletions and mark forced tiles in the plan', function () {
            var lines = rp.formatPlan(info, [{ tile: '14/1/1', action: 'delete', forced: true }]);
            var text = lines.join('\n');
            expect(text).to.contain('1 Kacheln werden gelöscht');
            expect(text).to.contain('überschrieben, obwohl seit dem Lauf verändert');
        });
        it('should cap long lists', function () {
            var items = [];
            for (var i = 0; i < 25; i++) { items.push({ tile: '14/1/' + i, action: 'restore', forced: false }); }
            expect(rp.formatPlan(info, items).join('\n')).to.contain('… und 5 weitere');
        });
        it('should end the outcome with the manifest hint and the cache note', function () {
            var lines = rp.formatOutcome(info, { restored: [], deleted: ['14/1/1'], already: [], skipped: [{ tile: '14/1/2', reason: 'verändert' }], failed: [] }, 3600);
            var text = lines.join('\n');
            expect(text).to.contain('gelöscht: 1');
            expect(text).to.contain('14/1/2: verändert');
            expect(lines[lines.length - 2]).to.contain('publish-prepare').and.to.contain('dortmund');
            expect(lines[lines.length - 1]).to.contain('3600 Sekunden');
        });
    });
});
