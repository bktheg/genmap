var chai = require('chai');
var expect = chai.expect;
var t = require('../services/map/kataster/taxenSelection');

function fluren(list) {
    return { matches: function (v) { return list.indexOf(v) > -1; } };
}

function generic(kulturart, fl) {
    return { kulturart: kulturart, flurbuchKulturart: null, fluren: fl || null };
}

function specific(name, fl) {
    return { kulturart: null, flurbuchKulturart: name, fluren: fl || null };
}

var WEIDE = 2;

describe('taxenSelection', function () {
    it('finds a generic entry by Taxen-Kulturart', function () {
        var w = generic(WEIDE);
        expect(t.findGenericEntry([generic(0), w], WEIDE, 1)).to.equal(w);
    });
    it('generic lookup ignores Flurbuch-specific entries', function () {
        var entries = [specific('Lippe=Weide'), generic(0)];
        expect(t.findGenericEntry(entries, 0, 1)).to.equal(entries[1]);
        expect(t.findGenericEntry(entries, WEIDE, 1)).to.equal(null);
    });
    it('matches a specific entry case-insensitively and trimmed', function () {
        var s = specific('Lippe=Weide');
        expect(t.findSpecificEntry([generic(WEIDE), s], ' lippe=weide ', 1)).to.equal(s);
    });
    it('requires the whole Flurbuch Kulturart to match', function () {
        var entries = [specific('Lippe=Weide')];
        expect(t.findSpecificEntry(entries, 'Weide', 1)).to.equal(null);
        expect(t.findSpecificEntry(entries, 'Lippe', 1)).to.equal(null);
    });
    it('respects Fluren on specific entries', function () {
        var s = specific('Lippe=Weide', fluren(['1', '2', '3']));
        expect(t.findSpecificEntry([s], 'Lippe=Weide', 2)).to.equal(s);
        expect(t.findSpecificEntry([s], 'Lippe=Weide', 5)).to.equal(null);
    });
    it('picks the first specific entry whose Fluren match', function () {
        var a = specific('Lippe=Weide', fluren(['1']));
        var b = specific('Lippe=Weide', fluren(['5']));
        expect(t.findSpecificEntry([a, b], 'Lippe=Weide', 5)).to.equal(b);
    });
    it('never matches empty Kulturart', function () {
        expect(t.findSpecificEntry([specific('Weid')], '', 1)).to.equal(null);
        expect(t.findSpecificEntry([specific('Weid')], null, 1)).to.equal(null);
    });
    it('reports unused specific entries only', function () {
        var used = specific('Lippe=Weide');
        var unused = specific('Weid');
        var entries = [generic(WEIDE), used, unused];
        expect(t.findUnusedSpecificEntries(entries, new Set([used]), [1])).to.deep.equal([unused]);
    });
    it('does not report unused specific entries restricted to unchecked Fluren', function () {
        var elsewhere = specific('Weid', fluren(['7']));
        expect(t.findUnusedSpecificEntries([elsewhere], new Set(), [1, 2])).to.deep.equal([]);
        expect(t.findUnusedSpecificEntries([elsewhere], new Set(), [7])).to.deep.equal([elsewhere]);
    });

    describe('selectEntry', function () {
        function never() { throw new Error('mapping must not be resolved'); }

        it('prefers the specific entry and does not resolve the mapping', function () {
            var s = specific('Lippe=Weide');
            var sel = t.selectEntry([generic(WEIDE), s], 'Lippe=Weide', 1, never);
            expect(sel).to.deep.equal({ entry: s, skip: false });
        });
        it('falls back to the generic entry when Fluren exclude the specific one', function () {
            var g = generic(WEIDE);
            var s = specific('Lippe=Weide', fluren(['1', '2', '3']));
            var sel = t.selectEntry([s, g], 'Lippe=Weide', 5, function () { return WEIDE; });
            expect(sel).to.deep.equal({ entry: g, skip: false });
        });
        it('skips when the mapping resolves to null', function () {
            var sel = t.selectEntry([generic(WEIDE)], 'Haus u. Hofraum', 1, function () { return null; });
            expect(sel).to.deep.equal({ entry: null, skip: true });
        });
        it('propagates a failing mapping when no specific entry matches', function () {
            expect(function () { t.selectEntry([specific('Lippe=Weide')], 'Unbekannt', 1, never); }).to.throw('mapping must not be resolved');
        });
        it('returns no entry when the mapping has no generic row', function () {
            var sel = t.selectEntry([generic(0)], 'Weide', 1, function () { return WEIDE; });
            expect(sel).to.deep.equal({ entry: null, skip: false });
        });
    });
});

describe('taxenSelection.parseTaxenKulturarten', function () {
    var t = require('../services/map/kataster/taxenSelection');
    var known = { 'weide': 2, 'wiese': 1, 'lachen, oeden, etc.': 11 };
    function map(v) { var k = known[v.trim().toLowerCase()]; return k === undefined ? null : k; }

    it('keeps a single known Taxen-Kulturart', function () {
        expect(t.parseTaxenKulturarten(' Weide ', map)).to.deep.equal([{ kulturart: 2, flurbuchKulturart: null }]);
    });
    it('keeps a single unknown value as Flurbuch Kulturart', function () {
        expect(t.parseTaxenKulturarten('Lippe=Weide', map)).to.deep.equal([{ kulturart: null, flurbuchKulturart: 'Lippe=Weide' }]);
    });
    it('does not split a known alias that contains a comma', function () {
        expect(t.parseTaxenKulturarten('Lachen, Oeden, etc.', map)).to.deep.equal([{ kulturart: 11, flurbuchKulturart: null }]);
    });
    it('splits comma separated values and interprets each one', function () {
        expect(t.parseTaxenKulturarten('Lippe=Weide, Bruchweide,Wiese', map)).to.deep.equal([
            { kulturart: null, flurbuchKulturart: 'Lippe=Weide' },
            { kulturart: null, flurbuchKulturart: 'Bruchweide' },
            { kulturart: 1, flurbuchKulturart: null }
        ]);
    });
    it('ignores empty parts and empty cells', function () {
        expect(t.parseTaxenKulturarten('Lippe=Weide,, ', map)).to.deep.equal([{ kulturart: null, flurbuchKulturart: 'Lippe=Weide' }]);
        expect(t.parseTaxenKulturarten('  ', map)).to.deep.equal([]);
        expect(t.parseTaxenKulturarten(null, map)).to.deep.equal([]);
    });
});
