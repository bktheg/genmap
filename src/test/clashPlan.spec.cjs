var expect = require('chai').expect;
var plan = require('../services/publish/merge/clashPlan');
var cm = require('../services/publish/contribution/contributionManifest');

function manifest(kreis, gemeinden, extraAdmin) {
    var adminIds = ['kreis:' + kreis].concat(gemeinden.map(function (g) { return 'gemeinde:' + g.id; })).concat(extraAdmin || []);
    return cm.buildManifest({ kreis: kreis, genmapVersion: '0.3.0', gemeinden: gemeinden, adminIds: adminIds, bbox: [7, 51, 8, 52], tiles: [] });
}

function published(m) {
    return { kreis: m.kreis, manifest: m };
}

describe('clashPlan', function () {
    var x = manifest('x', [{ id: 'g1', fidPrefix: 1 }, { id: 'g2', fidPrefix: 2 }], ['buergermeisterei:b1']);

    describe('buildManifest (AC 1)', function () {
        it('should expose Gemeinde ids, fid prefixes, admin ids of all three types and the bbox', function () {
            var m = cm.buildManifest({ kreis: 'k', genmapVersion: '0.3.0', gemeinden: [{ id: 'g1', fidPrefix: 5 }], adminIds: ['kreis:k', 'gemeinde:g1', 'buergermeisterei:b1'], bbox: [1, 2, 3, 4], tiles: [] });
            expect(m.gemeinden).to.deep.equal([{ id: 'g1', fidPrefix: 5 }]);
            expect(m.adminIds).to.deep.equal(['buergermeisterei:b1', 'gemeinde:g1', 'kreis:k']);
            expect(m.bbox).to.deep.equal([1, 2, 3, 4]);
        });
    });

    describe('findClashes', function () {
        it('should find nothing for disjoint Kreise', function () {
            var y = manifest('y', [{ id: 'h1', fidPrefix: 10 }], ['buergermeisterei:c1']);
            expect(plan.findClashes([x], [published(y)])).to.deep.equal([]);
        });

        it('should find nothing without other manifests', function () {
            expect(plan.findClashes([x], [])).to.deep.equal([]);
        });

        it('should report a Gemeinde id once, not additionally as admin entry', function () {
            var y = manifest('y', [{ id: 'g1', fidPrefix: 1 }]);
            var c = plan.findClashes([x], [published(y)]);
            expect(c).to.have.length(1);
            expect(c[0]).to.deep.include({ kind: 'gemeinde', id: 'g1', kreis: 'x', other: 'y', otherLocal: false });
            var text = plan.formatClashes(c)[0];
            expect(text).to.contain('Gemeinde "g1"').and.contain('"x"').and.contain('"y"');
            expect(text).to.contain('zuerst').and.contain('veröffentlicht');
        });

        it('should report a Buergermeisterei clash', function () {
            var y = manifest('y', [{ id: 'h1', fidPrefix: 10 }], ['buergermeisterei:b1']);
            var c = plan.findClashes([x], [published(y)]);
            expect(c).to.have.length(1);
            expect(c[0]).to.deep.include({ kind: 'admin', id: 'buergermeisterei:b1' });
            expect(plan.formatClashes(c)[0]).to.contain('Bürgermeisterei "b1"').and.contain('zuerst');
        });

        it('should not treat a Gemeinde and a Buergermeisterei with the same id as clash', function () {
            var y = manifest('y', [{ id: 'b1', fidPrefix: 10 }]);
            expect(plan.findClashes([x], [published(y)])).to.deep.equal([]);
        });

        it('should report a Kreis id in another admin list', function () {
            var y = manifest('y', [{ id: 'h1', fidPrefix: 10 }], ['kreis:x']);
            var c = plan.findClashes([x], [published(y)]);
            expect(c).to.have.length(1);
            expect(c[0]).to.deep.include({ kind: 'admin', id: 'kreis:x' });
            expect(plan.formatClashes(c)[0]).to.contain('Kreis-Id "x"');
        });

        it('should report a fid prefix shared by different Gemeinde ids', function () {
            var y = manifest('y', [{ id: 'h1', fidPrefix: 2 }]);
            var c = plan.findClashes([x], [published(y)]);
            expect(c).to.have.length(1);
            expect(c[0]).to.deep.include({ kind: 'fidPrefix', id: '2' });
            var text = plan.formatClashes(c)[0];
            expect(text).to.contain('"g2"').and.contain('"h1"').and.contain('"x"').and.contain('"y"').and.contain(' 2 ');
        });

        it('should report the same Gemeinde id with the same prefix only as Gemeinde clash', function () {
            var y = manifest('y', [{ id: 'g2', fidPrefix: 2 }]);
            var c = plan.findClashes([x], [published(y)]);
            expect(c.map(function (k) { return k.kind; })).to.deep.equal(['gemeinde']);
        });

        it('should never compare a Kreis with itself', function () {
            expect(plan.findClashes([x], [published(x)])).to.deep.equal([]);
        });

        it('should ignore the published manifest of a requested Kreis (the local one counts)', function () {
            var oldX = manifest('x', [{ id: 'g1', fidPrefix: 1 }]);
            var y = manifest('y', [{ id: 'h1', fidPrefix: 10 }]);
            var yOld = manifest('y', [{ id: 'g1', fidPrefix: 1 }]);
            expect(plan.findClashes([x, y], [published(oldX), published(yOld)])).to.deep.equal([]);
        });

        it('should report a clash between two requested Kreise once, as local', function () {
            var y = manifest('y', [{ id: 'g1', fidPrefix: 1 }]);
            var c = plan.findClashes([x, y], []);
            expect(c).to.have.length(1);
            expect(c[0]).to.deep.include({ kind: 'gemeinde', id: 'g1', otherLocal: true });
            expect(plan.formatClashes(c)[0]).to.contain('zusammen veröffentlicht').and.contain('"x"').and.contain('"y"');
        });

        it('should not report a Gemeinde that left x and is in nobody else\'s manifest', function () {
            var y = manifest('y', [{ id: 'h1', fidPrefix: 10 }]);
            var xNow = manifest('x', [{ id: 'g2', fidPrefix: 2 }]);
            expect(plan.findClashes([xNow], [published(y)])).to.deep.equal([]);
        });

        it('should not report a Gemeinde moved from y to x when y is published in the same call without it', function () {
            var yNow = manifest('y', [{ id: 'h1', fidPrefix: 10 }]);
            var yOld = manifest('y', [{ id: 'g1', fidPrefix: 1 }, { id: 'h1', fidPrefix: 10 }]);
            expect(plan.findClashes([x, yNow], [published(yOld)])).to.deep.equal([]);
        });

        it('should report a prefix shared with a second Gemeinde of the other Kreis', function () {
            var y = manifest('y', [{ id: 'h1', fidPrefix: 1 }, { id: 'h2', fidPrefix: 1 }]);
            var c = plan.findClashes([x], [published(y)]).filter(function (k) { return k.kind === 'fidPrefix'; });
            expect(c.map(function (k) { return k.mine + '/' + k.theirs; })).to.deep.equal(['g1/h1', 'g1/h2']);
            expect(plan.formatClashes(c)[0]).to.contain('"g1"').and.contain('"h1"').and.not.contain('undefined');
        });

        it('should not compare two local manifests of the same Kreis', function () {
            expect(plan.findClashes([x, x], [])).to.deep.equal([]);
        });

        it('should name the manifest removal and the joint publish in the moved hint', function () {
            var y = manifest('y', [{ id: 'g1', fidPrefix: 1 }]);
            var text = plan.formatClashes(plan.findClashes([x], [published(y)]))[0];
            expect(text).to.contain('genmap publish-prepare y').and.contain('Manifest').and.contain('genmap publish y x');
        });

        it('should give the same clash set for shuffled local manifests', function () {
            var a = manifest('a', [{ id: 'g1', fidPrefix: 1 }]);
            var b = manifest('b', [{ id: 'g1', fidPrefix: 1 }]);
            var c = manifest('c', [{ id: 'g1', fidPrefix: 1 }]);
            var one = plan.findClashes([a, b, c], []);
            var two = plan.findClashes([c, a, b], []);
            expect(one).to.have.length(3);
            expect(two).to.have.length(3);
            expect(one.map(function (k) { return k.id; })).to.deep.equal(two.map(function (k) { return k.id; }));
        });

        it('should give the same clashes and text for shuffled input', function () {
            var a = manifest('a', [{ id: 'g1', fidPrefix: 1 }, { id: 'g2', fidPrefix: 2 }]);
            var b = manifest('b', [{ id: 'g2', fidPrefix: 9 }, { id: 'g1', fidPrefix: 8 }]);
            var one = plan.findClashes([x], [published(a), published(b)]);
            var two = plan.findClashes([x], [published(b), published(a)]);
            expect(one).to.deep.equal(two);
            expect(one.length).to.equal(4);
            expect(plan.summaryError(one)).to.equal(plan.summaryError(two));
            expect(one.map(function (k) { return k.id + k.other; })).to.deep.equal(['g1a', 'g1b', 'g2a', 'g2b']);
        });
    });

    describe('summaryError', function () {
        it('should start with the abort line and end with the closing line', function () {
            var y = manifest('y', [{ id: 'g1', fidPrefix: 1 }]);
            var lines = plan.summaryError(plan.findClashes([x], [published(y)])).split('\n');
            expect(lines[0]).to.equal('Es wurde nichts veröffentlicht: 1 Id-Konflikt(e) mit anderen Kreisen.');
            expect(lines[lines.length - 1]).to.contain('genmap publish');
        });

        it('should list at most 20 clashes and count the rest', function () {
            var many = [];
            for( var i = 0; i < 25; i++ ) {
                many.push({ id: 'g' + (i < 10 ? '0' : '') + i, fidPrefix: i });
            }
            var a = manifest('a', many);
            var b = manifest('b', many);
            var clashes = plan.findClashes([a], [published(b)]);
            expect(clashes.length).to.equal(25);
            var lines = plan.summaryError(clashes).split('\n');
            expect(lines[0]).to.contain('25 Id-Konflikt');
            expect(lines).to.include('… und 5 weitere');
            expect(lines.length).to.equal(1 + 20 + 1 + 1);
        });
    });
});
