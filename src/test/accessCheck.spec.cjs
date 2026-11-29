var chai = require('chai');
var expect = chai.expect;
var access = require('../services/publish/store/accessCheck');

describe('accessCheck', function () {
    describe('classifyAwsError', function () {
        it('should recognise an unknown access key', function () {
            expect(access.classifyAwsError({ name: 'InvalidAccessKeyId' })).to.equal('invalid-key');
            expect(access.classifyAwsError({ name: 'UnrecognizedClientException' })).to.equal('invalid-key');
            expect(access.classifyAwsError({ name: 'InvalidClientTokenId' })).to.equal('invalid-key');
        });

        it('should recognise a wrong secret', function () {
            expect(access.classifyAwsError({ name: 'SignatureDoesNotMatch' })).to.equal('wrong-secret');
        });

        it('should recognise missing permissions', function () {
            expect(access.classifyAwsError({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })).to.equal('denied');
            expect(access.classifyAwsError({ name: 'AccessDeniedException' })).to.equal('denied');
            expect(access.classifyAwsError({ $metadata: { httpStatusCode: 403 } })).to.equal('denied');
            expect(access.classifyAwsError({ Code: 'AccessDenied' })).to.equal('denied');
        });

        it('should recognise a missing bucket', function () {
            expect(access.classifyAwsError({ name: 'NoSuchBucket' })).to.equal('no-bucket');
        });

        it('should recognise a wrong system clock', function () {
            expect(access.classifyAwsError({ name: 'RequestTimeTooSkewed' })).to.equal('clock');
        });

        it('should recognise network problems, also when wrapped in cause', function () {
            expect(access.classifyAwsError({ code: 'ENOTFOUND' })).to.equal('network');
            expect(access.classifyAwsError({ code: 'ETIMEDOUT' })).to.equal('network');
            expect(access.classifyAwsError({ cause: { code: 'ECONNREFUSED' } })).to.equal('network');
            expect(access.classifyAwsError({ cause: { errors: [{ code: 'EAI_AGAIN' }] } })).to.equal('network');
        });

        it('should recognise region, expired token and timeout problems', function () {
            expect(access.classifyAwsError({ name: 'PermanentRedirect', $metadata: { httpStatusCode: 301 } })).to.equal('region');
            expect(access.classifyAwsError({ name: 'AuthorizationHeaderMalformed', $metadata: { httpStatusCode: 400 } })).to.equal('region');
            expect(access.classifyAwsError({ name: 'ExpiredToken', $metadata: { httpStatusCode: 403 } })).to.equal('expired');
            expect(access.classifyAwsError({ name: 'TimeoutError' })).to.equal('network');
            expect(access.classifyAwsError({ code: 'CERT_HAS_EXPIRED' })).to.equal('network');
        });

        it('should fall back to unknown without throwing', function () {
            expect(access.classifyAwsError(new Error('x'))).to.equal('unknown');
            expect(access.classifyAwsError(null)).to.equal('unknown');
            expect(access.classifyAwsError(undefined)).to.equal('unknown');
        });
    });

    describe('problemMessage', function () {
        ['invalid-key', 'wrong-secret', 'denied', 'no-bucket', 'network', 'clock', 'region', 'expired', 'unknown'].forEach(function (problem) {
            it('should give German text for ' + problem, function () {
                var message = access.problemMessage(problem, 'Schreiben in tilesets/');
                expect(message).to.be.a('string').and.not.equal('');
            });
        });

        it('should mention what is missing for denied', function () {
            expect(access.problemMessage('denied', 'Schreiben in tilesets/')).to.contain('Schreiben in tilesets/');
            expect(access.problemMessage('denied', 'x')).to.match(/Berechtigung/);
        });

        it('should add the error name and status to unknown problems', function () {
            var detail = access.describeError({ name: 'SlowDown', $metadata: { httpStatusCode: 503 } });
            expect(detail).to.equal('SlowDown, HTTP 503');
            expect(access.problemMessage('unknown', 'x', detail)).to.contain('SlowDown');
            expect(access.describeError(null)).to.equal('');
        });

        it('should be fatal only for problems that affect every check', function () {
            expect(access.isGlobalProblem('invalid-key')).to.equal(true);
            expect(access.isGlobalProblem('wrong-secret')).to.equal(true);
            expect(access.isGlobalProblem('network')).to.equal(true);
            expect(access.isGlobalProblem('clock')).to.equal(true);
            expect(access.isGlobalProblem('denied')).to.equal(false);
        });
    });
});

describe('accessCheck read helpers', function () {
    it('isNoSuchKey should only accept a missing key', function () {
        expect(access.isNoSuchKey({ name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } })).to.equal(true);
        expect(access.isNoSuchKey({ name: 'NotFound', $metadata: { httpStatusCode: 404 } })).to.equal(true);
        expect(access.isNoSuchKey({ name: 'NoSuchBucket', $metadata: { httpStatusCode: 404 } })).to.equal(false);
        expect(access.isNoSuchKey({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })).to.equal(false);
        expect(access.isNoSuchKey(null)).to.equal(false);
    });
    it('describeReadFailure should name the key', function () {
        var key = 'manifests/dortmund/manifest.json';
        expect(access.describeReadFailure(key, { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })).to.contain(key);
        expect(access.describeReadFailure(key, { name: 'TimeoutError' })).to.contain(key);
        expect(access.describeReadFailure(key, { name: 'Weird', $metadata: { httpStatusCode: 500 } })).to.match(/Unerwarteter Fehler beim Lesen von manifests.*Weird, HTTP 500/);
    });
});

describe('accessCheck write helpers', function () {
    it('isConflict should accept 412, 409 and a vanished key, but not 403 or 500', function () {
        expect(access.isConflict({ name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } })).to.equal(true);
        expect(access.isConflict({ $metadata: { httpStatusCode: 412 } })).to.equal(true);
        expect(access.isConflict({ name: 'ConditionalRequestConflict', $metadata: { httpStatusCode: 409 } })).to.equal(true);
        expect(access.isConflict({ name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } })).to.equal(true);
        expect(access.isConflict({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })).to.equal(false);
        expect(access.isConflict({ name: 'InternalError', $metadata: { httpStatusCode: 500 } })).to.equal(false);
        expect(access.isConflict(null)).to.equal(false);
    });
    it('describeWriteFailure should name the key', function () {
        var key = 'tilesets/kataster1826/14/1/2.pbf';
        expect(access.describeWriteFailure(key, { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })).to.contain(key).and.to.contain('Berechtigung');
        expect(access.describeWriteFailure(key, { name: 'TimeoutError' })).to.contain(key);
        expect(access.describeWriteFailure(key, { name: 'Weird', $metadata: { httpStatusCode: 500 } })).to.match(/Unerwarteter Fehler beim Schreiben von tilesets.*Weird, HTTP 500/);
    });
});
