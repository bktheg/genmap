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
