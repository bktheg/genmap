var expect = require('chai').expect;
var fx = require('./support/publishFixtures.cjs');
var express = require('express');
var http = require('http');

describe('preview listen', function () {
    var listener, blocker, oldExitCode;
    before(async function () {
        listener = await fx.loadDist('services/preview/listen.js');
    });
    beforeEach(function (done) {
        oldExitCode = process.exitCode;
        blocker = http.createServer();
        blocker.listen(0, done);
    });
    afterEach(function (done) {
        process.exitCode = oldExitCode;
        blocker.close(done);
    });

    it('should report a used port and set exit code 1', function (done) {
        var port = blocker.address().port;
        listener.listen(express(), port, function (message) {
            try {
                expect(message).to.contain('Port ' + port + ' ist bereits belegt');
                expect(message).to.contain('PREVIEW_PORT');
                expect(process.exitCode).to.equal(1);
                done();
            }
            catch (e) { done(e); }
        });
    });

    it('should not report anything if the port is free', function (done) {
        var reported = [];
        var server = listener.listen(express(), 0, function (message) { reported.push(message); });
        server.on('listening', function () {
            expect(reported).to.deep.equal([]);
            server.close(done);
        });
    });
});
