var chai = require('chai');
var expect = chai.expect;
var tileLayers = require('../services/map/kataster/tileLayers');

describe('tileLayers', function () {
    describe('LAYERS', function () {
        it('should list the seven layers in the fixed order', function () {
            expect(tileLayers.LAYERS.map(function (l) { return l.name; })).to.deep.equal([
                'kataster_areas_1826v2', 'kataster_areas_merged_1826', 'kataster_buildings_1826', 'kataster_strassen_1826',
                'kataster_bezeichnungen_1826v3', 'kataster_orte_1826v1', 'kataster_admin_1826v1'
            ]);
        });

        it('should expose the areas attributes with fid as feature id and without id', function () {
            var areas = tileLayers.LAYERS[0];
            expect(areas.columns).to.deep.equal(['gemeinde', 'flur', 'flurstueck', 'flaeche', 'eigentuemer', 'artikel', 'typplain', 'typ', 'ownerColor']);
            expect(areas.idColumn).to.equal('fid');
            expect(areas.columns).to.not.include('id');
        });

        it('should only have the attribute id in admin', function () {
            tileLayers.LAYERS.forEach(function (l) {
                if (l.name === 'kataster_admin_1826v1') {
                    expect(l.columns).to.deep.equal(['id', 'type', 'name']);
                } else {
                    expect(l.columns).to.not.include('id');
                }
            });
        });

        it('should not expose rid, kreis or geom', function () {
            tileLayers.LAYERS.forEach(function (l) {
                ['rid', 'kreis', 'geom'].forEach(function (c) {
                    expect(l.columns).to.not.include(c);
                });
            });
        });
    });

    describe('tileTolerance', function () {
        it('should be 0 from z16', function () {
            expect(tileLayers.tileTolerance(16)).to.equal(0);
            expect(tileLayers.tileTolerance(17)).to.equal(0);
        });

        it('should be one tile unit below z16', function () {
            expect(tileLayers.tileTolerance(0)).to.be.closeTo(9783.9399, 0.001);
            expect(tileLayers.tileTolerance(15)).to.be.closeTo(0.29858, 0.00001);
        });

        it('should decrease strictly from z0 to z15', function () {
            for (var z = 1; z <= 15; z++) {
                expect(tileLayers.tileTolerance(z)).to.be.below(tileLayers.tileTolerance(z - 1));
            }
        });
    });

    describe('thinThreshold', function () {
        it('should keep everything from the full zoom', function () {
            expect(tileLayers.thinThreshold(15, 15)).to.equal(1000);
            expect(tileLayers.thinThreshold(15, 16)).to.equal(1000);
        });

        it('should thin below the full zoom', function () {
            expect(tileLayers.thinThreshold(15, 14)).to.equal(400);
            expect(tileLayers.thinThreshold(15, 13)).to.equal(160);
            expect(tileLayers.thinThreshold(12, 11)).to.equal(400);
        });

        it('should be an integer and monotone in z', function () {
            var last = -1;
            for (var z = 0; z <= 16; z++) {
                var t = tileLayers.thinThreshold(15, z);
                expect(Number.isInteger(t)).to.equal(true);
                expect(t).to.be.at.least(last);
                last = t;
            }
        });
    });

    describe('isValidTile', function () {
        [[0, 0, 0], [1, 1, 1], [14, 8500, 5600], [16, 0, 65535]].forEach(function (t) {
            it('should accept ' + t.join('/'), function () {
                expect(tileLayers.isValidTile(t[0], t[1], t[2])).to.equal(true);
            });
        });
        [[1, 2, 0], [17, 0, 0], [-1, 0, 0], [3, 1.5, 0], [NaN, 0, 0], [3, -1, 0], [3, 0, 8]].forEach(function (t) {
            it('should reject ' + t.join('/'), function () {
                expect(tileLayers.isValidTile(t[0], t[1], t[2])).to.equal(false);
            });
        });
    });
    describe('buildTilejson', function () {
        var bounds = [7, 51, 8, 52];

        it('should have the keys in the fixed order', function () {
            expect(Object.keys(tileLayers.buildTilejson('http://h', bounds))).to.deep.equal([
                'attribution', 'bounds', 'description', 'format', 'maxzoom', 'minzoom', 'name', 'scheme', 'tilejson', 'tiles', 'vector_layers'
            ]);
        });

        it('should build the tiles url from server url and path', function () {
            expect(tileLayers.buildTilejson('{{SERVER_URL}}', bounds).tiles[0]).to.equal('{{SERVER_URL}}/tilesets/kataster1826/{z}/{x}/{y}.pbf');
            expect(tileLayers.buildTilejson('http://h', bounds, 'tiles').tiles[0]).to.equal('http://h/tiles/{z}/{x}/{y}.pbf');
        });

        it('should list the seven layers with field types and the full zoom range', function () {
            var tj = tileLayers.buildTilejson('http://h', bounds);
            expect(tj.vector_layers.map(function (l) { return l.id; })).to.deep.equal(tileLayers.LAYERS.map(function (l) { return l.name; }));
            var areas = tj.vector_layers[0].fields;
            expect(areas.flur).to.equal('Number');
            expect(areas.gemeinde).to.equal('String');
            expect(areas).to.not.have.property('id');
            expect(areas).to.not.have.property('fid');
            expect(tj.vector_layers[2].fields.typ).to.equal('String');
            expect(tj.vector_layers[2].fields.flur).to.equal('Number');
            expect(tj.vector_layers[6].fields).to.deep.equal({ id: 'String', type: 'String', name: 'String' });
            tj.vector_layers.forEach(function (l) {
                expect(l.minzoom).to.equal(0);
                expect(l.maxzoom).to.equal(16);
            });
            expect(tj.minzoom).to.equal(0);
            expect(tj.maxzoom).to.equal(16);
            expect(tj.bounds).to.deep.equal(bounds);
        });

        it('should not contain Mapbox leftovers and be deterministic', function () {
            var tj = tileLayers.buildTilejson('http://h', bounds);
            ['mapbox_logo', 'language_options', 'constituents', 'fillzoom', 'center', 'source'].forEach(function (k) {
                expect(tj).to.not.have.property(k);
            });
            expect(JSON.stringify(tileLayers.buildTilejson('http://h', bounds))).to.equal(JSON.stringify(tj));
        });
    });
});
