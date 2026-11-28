var chai = require('chai');
var expect = chai.expect;
var m = require('../services/publish/contribution/contributionManifest');

function input(shuffled) {
    var gemeinden = [{ id: 'b', fidPrefix: 2 }, { id: 'a', fidPrefix: 1 }, { id: 'c', fidPrefix: 3 }];
    var adminIds = ['k', 'g2', 'g1'];
    var tiles = [
        { z: 14, x: 10, y: 5, sha256: 'd' }, { z: 2, x: 1, y: 1, sha256: 'a' }, { z: 10, x: 3, y: 3, sha256: 'c' },
        { z: 14, x: 9, y: 5, sha256: 'e' }, { z: 14, x: 9, y: 40, sha256: 'f' }, { z: 2, x: 0, y: 1, sha256: 'b' }
    ];
    if( !shuffled ) {
        gemeinden.sort(function (p, q) { return p.id < q.id ? -1 : 1; });
        adminIds.sort();
        tiles.sort(function (p, q) { return p.z - q.z || p.x - q.x || p.y - q.y; });
    }
    return { kreis: 'dortmund', genmapVersion: '0.1.0', gemeinden: gemeinden, adminIds: adminIds, bbox: [7.1, 51.3, 7.8, 51.7], tiles: tiles };
}

describe('contributionManifest', function () {
    describe('sha256Hex', function () {
        it('should return the lowercase hex digest', function () {
            expect(m.sha256Hex(Buffer.from('abc'))).to.equal('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
        });
    });

    describe('adminKey', function () {
        it('should keep the same id of different types apart', function () {
            expect(m.adminKey('gemeinde', 'aplerbeck')).to.equal('gemeinde:aplerbeck');
            expect(m.adminKey('buergermeisterei', 'aplerbeck')).to.not.equal(m.adminKey('gemeinde', 'aplerbeck'));
        });
    });

    describe('buildManifest', function () {
        it('should give byte-identical text for shuffled and sorted input', function () {
            expect(m.manifestText(m.buildManifest(input(true)))).to.equal(m.manifestText(m.buildManifest(input(false))));
        });

        it('should order tile keys numerically', function () {
            var keys = Object.keys(m.buildManifest(input(true)).tiles);
            expect(keys).to.deep.equal(['2/0/1', '2/1/1', '10/3/3', '14/9/5', '14/9/40', '14/10/5']);
        });

        it('should sort ids by code unit, not by locale', function () {
            var i = input(true);
            i.adminIds = ['z', 'ä', 'a'];
            i.gemeinden = [{ id: 'z', fidPrefix: 1 }, { id: 'ä', fidPrefix: 2 }, { id: 'a', fidPrefix: 3 }];
            var r = m.buildManifest(i);
            expect(r.adminIds).to.deep.equal(['a', 'z', 'ä']);
            expect(r.gemeinden.map(function (g) { return g.id; })).to.deep.equal(['a', 'z', 'ä']);
        });

        it('should have exactly the specified keys in order', function () {
            expect(Object.keys(m.buildManifest(input(true)))).to.deep.equal(['manifestVersion', 'kreis', 'genmapVersion', 'gemeinden', 'adminIds', 'bbox', 'tiles']);
            expect(m.buildManifest(input(true)).manifestVersion).to.equal(1);
        });

        it('should not copy unknown input keys', function () {
            var i = input(true);
            i.extra = 'x';
            i.gemeinden[0].other = 'y';
            var r = m.buildManifest(i);
            expect(r).to.not.have.property('extra');
            expect(Object.keys(r.gemeinden[0])).to.deep.equal(['id', 'fidPrefix']);
        });

        it('should contain no timestamp-like key or value', function () {
            var text = m.manifestText(m.buildManifest(input(true)));
            Object.keys(JSON.parse(text)).forEach(function (k) {
                expect(k).to.not.match(/time|date|run/i);
            });
            expect(text).to.not.match(/\d{4}-\d{2}-\d{2}/);
        });
    });

    describe('manifestText', function () {
        it('should end with exactly one newline', function () {
            var t = m.manifestText(m.buildManifest(input(true)));
            expect(t.endsWith('}\n')).to.equal(true);
            expect(t.endsWith('\n\n')).to.equal(false);
        });
    });

    describe('checkKreisSelection', function () {
        var known = [{ id: 'dortmund', hasDoneData: true }, { id: 'bochum', hasDoneData: true }, { id: 'leer', hasDoneData: false }];

        it('should accept valid input and an empty list', function () {
            expect(function () { m.checkKreisSelection(['dortmund', 'bochum'], known); }).to.not.throw();
            expect(function () { m.checkKreisSelection([], known); }).to.not.throw();
        });

        it('should reject unknown ids and list the sorted known ids', function () {
            expect(function () { m.checkKreisSelection(['nonsense'], known); })
                .to.throw('Unbekannter Kreis "nonsense". Bekannte Kreise: bochum, dortmund, leer');
        });

        it('should reject a Kreis without done data', function () {
            expect(function () { m.checkKreisSelection(['leer'], known); }).to.throw('Kreis "leer" hat keine fertigen Daten');
        });

        it('should report all problems in one message', function () {
            var message = null;
            try {
                m.checkKreisSelection(['x', 'dortmund', 'leer', 'y'], known);
            }
            catch( e ) {
                message = e.message;
            }
            expect(message).to.contain('"x"').and.to.contain('"leer"').and.to.contain('"y"');
        });
    });
});
