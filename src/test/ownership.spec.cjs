var chai = require('chai');
var expect = chai.expect;
var own = require('../services/publish/store/publishConfig');

describe('ownership', function () {
    describe('parseOwnedKreise', function () {
        it('treats missing, empty and blank as not configured', function () {
            [{}, { OWNED_KREISE: '' }, { OWNED_KREISE: '   ' }].forEach(function (env) {
                expect(own.parseOwnedKreise(env)).to.deep.equal({ kreise: [], configured: false });
            });
        });
        it('parses a list, trims and removes duplicates', function () {
            expect(own.parseOwnedKreise({ OWNED_KREISE: ' dortmund , koeln,dortmund' })).to.deep.equal({ kreise: ['dortmund', 'koeln'], configured: true });
        });
        it('fails loudly on invalid entries naming variable and entry', function () {
            ['Dortmund', 'a,,b', 'x y', 'a/../b', '*'].forEach(function (v) {
                expect(function () { own.parseOwnedKreise({ OWNED_KREISE: v }); }).to.throw(/OWNED_KREISE.*Ungültige Kreis-Id/);
            });
            expect(function () { own.parseOwnedKreise({ OWNED_KREISE: 'Dortmund, ,x y' }); }).to.throw(/"Dortmund"/);
        });
    });
    describe('notOwned', function () {
        it('returns the requested ones outside the list in request order', function () {
            expect(own.notOwned(['c', 'a', 'b'], ['a'])).to.deep.equal(['c', 'b']);
        });
        it('handles all owned and none owned', function () {
            expect(own.notOwned(['a', 'b'], ['b', 'a'])).to.deep.equal([]);
            expect(own.notOwned(['a', 'b'], [])).to.deep.equal(['a', 'b']);
        });
        it('is case sensitive', function () {
            expect(own.notOwned(['a'], ['A'])).to.deep.equal(['a']);
        });
    });
    describe('ownershipLines', function () {
        it('is empty when everything is owned or nothing requested', function () {
            expect(own.ownershipLines(['a'], { kreise: ['a'], configured: true })).to.deep.equal([]);
            expect(own.ownershipLines([], { kreise: [], configured: false })).to.deep.equal([]);
        });
        it('names the foreign Kreise and the owned list', function () {
            var lines = own.ownershipLines(['a', 'b'], { kreise: ['a', 'c'], configured: true });
            expect(lines).to.have.length(1);
            expect(lines[0]).to.contain('Kreis: b.').and.to.contain('a, c');
        });
        it('explains the missing variable', function () {
            var lines = own.ownershipLines(['a'], { kreise: [], configured: false });
            expect(lines.join('\n')).to.contain('nicht geprüft').and.to.contain('OWNED_KREISE=dortmund');
        });
    });
});
