var expect = require('chai').expect;
var fx = require('./support/publishFixtures.cjs');
var express = require('express');
var fs = require('fs');
var os = require('os');
var path = require('path');

var ring = function (x0, y0, x1, y1) { return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]; };
var admin = {
    k: [{ i: 'k1', n: 'Kreis 1', a: [] }],
    b: [{ i: 'bz', k: 'k1', n: 'Z' }],
    g: [{ i: 'zeta', b: 'bz', n: 'Zeta', bb: ring(7.1, 51.1, 7.3, 51.3), hb: false }],
    f: []
};

describe('local v2 metadata', function () {
    var mf, writer, run, routes, jsonWriter, base, oldKatasterPath;
    before(async function () {
        mf = await fx.loadDist('services/map/kataster/metadataFragments.js');
        writer = await fx.loadDist('services/map/kataster/kreisFragmentWriter.js');
        run = await fx.loadDist('services/publish/merge/assembleRun.js');
        routes = await fx.loadDist('services/preview/metadataRoutes.js');
        jsonWriter = await fx.loadDist('services/map/kataster/metadataJsonWriter.js');
    });
    beforeEach(function () {
        base = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-localmeta-'));
        var files = mf.buildKreisFiles('k1', { admin: admin, allparzellen: {}, eigentuemer: {}, bezeichnungen: [] },
            { parzellen: [], mutterrollen: new Map(), haeuserbuch: new Map() });
        writer.writeKreisFragments(base, 'k1', JSON.parse(files.get('admin.json')), files);
        oldKatasterPath = process.env.KATASTER_PATH;
        process.env.KATASTER_PATH = base;
    });
    afterEach(function () {
        jsonWriter.setLegacyOutput(false);
        if (oldKatasterPath === undefined) { delete process.env.KATASTER_PATH; }
        else { process.env.KATASTER_PATH = oldKatasterPath; }
        fs.rmSync(base, { recursive: true, force: true });
    });

    function indexFile() { return path.join(base, 'out_metadata_kreise', 'index.json'); }

    it('should write index.json next to the Kreis folders', async function () {
        var result = await run.writeLocalIndex(base);
        var index = JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
        expect(result.kreise).to.deep.equal(['k1']);
        expect(index.s[0].p).to.equal('metadata/k1/');
        expect(index.g.map(function (g) { return g.i; })).to.deep.equal(['zeta']);
    });

    it('should remove an old index', async function () {
        await run.writeLocalIndex(base);
        run.removeLocalIndex(base);
        expect(fs.existsSync(indexFile())).to.equal(false);
    });

    it('should serve index and fragments under /metadata in the preview', async function () {
        await run.writeLocalIndex(base);
        var app = express();
        routes.mountMetadata(app, base);
        var server = app.listen(0);
        try {
            var url = 'http://localhost:' + server.address().port + '/metadata/';
            var index = await (await fetch(url + 'index.json?v=1')).json();
            var fragment = await fetch(url + 'k1/admin.json');
            expect(index.s[0].k).to.equal('k1');
            expect(fragment.status).to.equal(200);
        }
        finally {
            server.close();
        }
    });

    it('should write the old format only on request', async function () {
        var file = path.join(base, 'out_metadata', 'eigentuemer.json');
        await jsonWriter.writeMutterrollenEigentuemer([]);
        expect(fs.existsSync(file)).to.equal(false);
        jsonWriter.setLegacyOutput(true);
        await jsonWriter.writeMutterrollenEigentuemer([]);
        expect(fs.existsSync(file)).to.equal(true);
    });
});
