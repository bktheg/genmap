var chai = require('chai');
var expect = chai.expect;
var pol = require('../services/publish/store/publishPolicy');
var validateIds = require('../services/publish/store/publishConfig').validateKreisIds;

describe('publishPolicy', function () {
    it('builds the statements of the documentation for one Kreis', function () {
        var p = pol.buildPolicy({ validateIds: validateIds, bucket: 'b', distributionId: 'D1', kreise: ['a'] });
        expect(p).to.deep.equal({
            Version: '2012-10-17',
            Statement: [
                { Sid: 'KachelsetLesenSchreibenLoeschen', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], Resource: 'arn:aws:s3:::b/tilesets/kataster1826/*' },
                { Sid: 'EigeneKreisUebersicht', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: 'arn:aws:s3:::b/manifests/a/*' },
                { Sid: 'UebersichtenAllerKreiseLesen', Effect: 'Allow', Action: 's3:GetObject', Resource: 'arn:aws:s3:::b/manifests/*' },
                { Sid: 'MetadatenSchreiben', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: [
                    'arn:aws:s3:::b/admin.json', 'arn:aws:s3:::b/allparzellen.json', 'arn:aws:s3:::b/eigentuemer.json', 'arn:aws:s3:::b/bezeichnungen.json',
                    'arn:aws:s3:::b/parzellen_*', 'arn:aws:s3:::b/mutterrollen_*', 'arn:aws:s3:::b/haeuserbuch_*'] },
                { Sid: 'MetadatenFragmenteLesen', Effect: 'Allow', Action: 's3:GetObject', Resource: 'arn:aws:s3:::b/metadata/*' },
                { Sid: 'AuflistenNurInDenBenutztenOrdnern', Effect: 'Allow', Action: 's3:ListBucket', Resource: 'arn:aws:s3:::b', Condition: { StringLike: { 's3:prefix': ['tilesets/kataster1826/*', 'manifests/*', 'metadata/*',
                    'admin.json', 'allparzellen.json', 'eigentuemer.json', 'bezeichnungen.json', 'parzellen_*', 'mutterrollen_*', 'haeuserbuch_*'] } } },
                { Sid: 'AuslieferungAuffrischen', Effect: 'Allow', Action: 'cloudfront:CreateInvalidation', Resource: 'arn:aws:cloudfront::<ACCOUNT_ID>:distribution/D1' },
                { Sid: 'EigeneMetadatenFragmente', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: ['arn:aws:s3:::b/metadata/a/*', 'arn:aws:s3:::b/metadata/index.json'] }
            ]
        });
    });
    it('has one manifests resource per Kreis and no other Kreis id', function () {
        var text = pol.policyText({ validateIds: validateIds, bucket: 'b', distributionId: 'D', kreise: ['a', 'bb'] });
        var own = JSON.parse(text).Statement[1].Resource;
        expect(own).to.deep.equal(['arn:aws:s3:::b/manifests/a/*', 'arn:aws:s3:::b/manifests/bb/*']);
        var ids = (text.match(/manifests\/([^\/*"]+)\/\*/g) || []).map(function (m) { return m.split('/')[1]; });
        expect(ids).to.deep.equal(['a', 'bb']);
        expect(text).to.not.contain('manifests/c');
    });
    it('grants writing only the own fragment folders and the index, never deleting under metadata/', function () {
        var p = pol.buildPolicy({ validateIds: validateIds, bucket: 'b', distributionId: 'D', kreise: ['a', 'bb'] });
        var own = p.Statement.filter(function (s) { return s.Sid === 'EigeneMetadatenFragmente'; })[0];
        expect(own.Resource).to.deep.equal(['arn:aws:s3:::b/metadata/a/*', 'arn:aws:s3:::b/metadata/bb/*', 'arn:aws:s3:::b/metadata/index.json']);
        p.Statement.forEach(function (s) {
            if( [].concat(s.Action).indexOf('s3:DeleteObject') >= 0 ) {
                expect(JSON.stringify(s.Resource)).to.not.contain('metadata');
            }
        });
    });
    it('rejects an empty Kreis list', function () {
        expect(function () { pol.buildPolicy({ validateIds: function (v) { return v; }, kreise: [] }); }).to.throw(/Mindestens eine Kreis-Id/);
    });
    it('deduplicates Kreise', function () {
        expect(pol.buildPolicy({ validateIds: validateIds, kreise: ['a', 'a'] }).Statement[1].Resource).to.equal('arn:aws:s3:::<PUBLIC_BUCKET>/manifests/a/*');
    });
    it('rejects injection ids before they reach an ARN', function () {
        ['*', 'a/b', 'A', 'a/../b', ''].forEach(function (id) {
            expect(function () { pol.buildPolicy({ validateIds: validateIds, kreise: [id] }); }).to.throw(/Ungültige Kreis-Id/);
        });
    });
    it('uses placeholders when bucket and distribution are missing', function () {
        var input = { validateIds: validateIds, kreise: ['a'] };
        var text = pol.policyText(input);
        expect(text).to.contain('<PUBLIC_BUCKET>').and.to.contain('<DISTRIBUTION_ID>').and.to.contain('<ACCOUNT_ID>');
        expect(pol.usedPlaceholders(input)).to.deep.equal(['<PUBLIC_BUCKET>', '<DISTRIBUTION_ID>', '<ACCOUNT_ID>']);
        expect(pol.usedPlaceholders({ validateIds: validateIds, kreise: ['a'], bucket: 'b', distributionId: 'D' })).to.deep.equal(['<ACCOUNT_ID>']);
    });
    it('contains no secrets and is deterministic', function () {
        var input = { validateIds: validateIds, bucket: 'b', distributionId: 'D', kreise: ['a'] };
        var text = pol.policyText(input);
        expect(text).to.not.match(/AKIA|secret/i);
        expect(pol.policyText(input)).to.equal(text);
        expect(text.endsWith('}\n')).to.equal(true);
        expect(text).to.contain('\n  "Version"');
    });
});
