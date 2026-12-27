var expect = require('chai').expect;
var XLSX = require('xlsx');

// Loaded from the built dist/ via import(), like the other modules with ESM imports.
describe('resolveDitto', function () {
    var xslxUtils;

    before(async function () {
        xslxUtils = await import('../../dist/services/utils/xslxUtils.js');
    });

    function column(sheet, col, from, to) {
        var result = [];
        for (var row = from; row <= to; row++) {
            result.push(sheet[col + row] && sheet[col + row].v);
        }
        return result;
    }

    it('should take over the cell above, also along chains of "do."', function () {
        var sheet = XLSX.utils.aoa_to_sheet([['Kopf'], ['Ackerland', 7], ['do.', 'do.'], [' Do. ', 8], ['Holzung', 'do.'], ['do.', 9]]);

        expect(xslxUtils.resolveDitto(sheet, 2)).to.deep.equal([]);
        expect(column(sheet, 'A', 2, 6)).to.deep.equal(['Ackerland', 'Ackerland', 'Ackerland', 'Holzung', 'Holzung']);
        expect(column(sheet, 'B', 2, 6)).to.deep.equal([7, 7, 8, 8, 9]);
    });

    it('should leave "do." inside a longer text alone', function () {
        var sheet = XLSX.utils.aoa_to_sheet([['Kopf'], ['Wulf'], ['Meier in do.']]);

        xslxUtils.resolveDitto(sheet, 2);
        expect(sheet.A3.v).to.equal('Meier in do.');
    });

    it('should report and keep "do." in the first data row', function () {
        var sheet = XLSX.utils.aoa_to_sheet([['Kopf'], ['do.'], ['do.']]);

        expect(xslxUtils.resolveDitto(sheet, 2)).to.deep.equal(['A2']);
        expect(column(sheet, 'A', 2, 3)).to.deep.equal(['do.', 'do.']);
    });

    it('should report and keep "do." below an empty cell', function () {
        var sheet = XLSX.utils.aoa_to_sheet([['Kopf', 'x'], ['a'], [null, 'y'], ['do.']]);

        expect(xslxUtils.resolveDitto(sheet, 2)).to.deep.equal(['A4']);
        expect(sheet.A4.v).to.equal('do.');
    });

    it('should not take over "gestrichen"', function () {
        var sheet = XLSX.utils.aoa_to_sheet([['Kopf'], [7], ['gestrichen'], ['do.']]);

        xslxUtils.resolveDitto(sheet, 2);
        expect(column(sheet, 'A', 2, 4)).to.deep.equal([7, 'gestrichen', 7]);
    });
});

describe('resolveResidenceDitto', function () {
    var xslxUtils;

    before(async function () {
        xslxUtils = await import('../../dist/services/utils/xslxUtils.js');
    });

    function resolve(values) {
        var sheet = XLSX.utils.aoa_to_sheet([['Kopf']].concat(values.map(function (v) { return [v]; })));
        var unresolved = xslxUtils.resolveResidenceDitto(sheet, 'A', 2);
        return { unresolved: unresolved, values: values.map(function (v, i) { return sheet['A' + (i + 2)].v; }) };
    }

    it('should take over the residence of the cell above, also along chains', function () {
        expect(resolve(['Middelschulte Wilhelm in Rausingen', 'Middelschulte Wilh: do.', 'Schlagedot Peter do.']).values)
            .to.deep.equal(['Middelschulte Wilhelm in Rausingen', 'Middelschulte Wilh: in Rausingen', 'Schlagedot Peter in Rausingen']);
    });

    it('should keep the own preposition of "in do."', function () {
        expect(resolve(['Natorp Fried: zu Natorp', 'Kellermann B. D. in do.']).values[1]).to.equal('Kellermann B. D. in Natorp');
    });

    it('should use the last residence of the cell above', function () {
        expect(resolve(['v. Lilien zu Opherdicke in Rausingen', 'Wulf do.']).values[1]).to.equal('Wulf in Rausingen');
    });

    it('should skip "gestrichen"', function () {
        expect(resolve(['Wulf in Wickede', 'gestrichen', 'Lange do.']).values[2]).to.equal('Lange in Wickede');
    });

    it('should report and keep entries without a residence above', function () {
        var result = resolve(['Wulf do.', 'Lange do.', 'Natorp', 'Heuwermann do.']);

        expect(result.unresolved).to.deep.equal(['A2', 'A3', 'A5']);
        expect(result.values).to.deep.equal(['Wulf do.', 'Lange do.', 'Natorp', 'Heuwermann do.']);
    });
});
