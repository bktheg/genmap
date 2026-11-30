var expect = require('chai').expect;
var provider = require('../services/preview/boundsProvider');

var WORLD = [-180, -85, 180, 85];

function make(load, clock) {
    var failures = [];
    var get = provider.createBoundsProvider(load, { fallback: WORLD, timeoutMs: 20, retryAfterMs: 1000, now: function () { return clock.t; }, onFailure: function (m) { failures.push(m); } });
    return { get: get, failures: failures };
}

describe('boundsProvider', function () {
    it('should return the loaded bounds', async function () {
        var p = make(async function () { return [1, 2, 3, 4]; }, { t: 0 });
        expect(await p.get()).to.deep.equal([1, 2, 3, 4]);
        expect(p.failures).to.have.length(0);
    });

    it('should fall back to the world extent if the database never answers', async function () {
        var calls = 0;
        var p = make(function () { calls++; return new Promise(function () {}); }, { t: 0 });
        expect(await p.get()).to.deep.equal(WORLD);
        expect(p.failures).to.have.length(1);
        expect(p.failures[0]).to.contain('20 ms');
    });

    it('should fall back if the database fails', async function () {
        var p = make(async function () { throw new Error('ECONNREFUSED'); }, { t: 0 });
        expect(await p.get()).to.deep.equal(WORLD);
        expect(p.failures).to.deep.equal(['ECONNREFUSED']);
    });

    it('should not ask the database again until the retry time has passed', async function () {
        var calls = 0, clock = { t: 0 };
        var p = make(function () { calls++; return Promise.reject(new Error('down')); }, clock);
        await p.get();
        clock.t = 500;
        await p.get();
        expect(calls).to.equal(1);
        clock.t = 1500;
        await p.get();
        expect(calls).to.equal(2);
    });

    it('should keep serving the last good bounds when the database goes away', async function () {
        var fail = false, clock = { t: 0 };
        var p = make(async function () { if (fail) { throw new Error('down'); } return [5, 6, 7, 8]; }, clock);
        expect(await p.get()).to.deep.equal([5, 6, 7, 8]);
        fail = true;
        expect(await p.get()).to.deep.equal([5, 6, 7, 8]);
    });

    it('should share one database request between concurrent calls', async function () {
        var calls = 0;
        var p = make(function () { calls++; return new Promise(function (r) { setTimeout(function () { r([1, 1, 2, 2]); }, 5); }); }, { t: 0 });
        var results = await Promise.all([p.get(), p.get(), p.get()]);
        expect(calls).to.equal(1);
        results.forEach(function (r) { expect(r).to.deep.equal([1, 1, 2, 2]); });
    });
});
