var chai = require('chai');
var expect = chai.expect;
var config = require('../services/publish/store/publishConfig');

function fullEnv() {
    return {
        AWS_ACCESS_KEY_ID: 'AKIA' + 'EXAMPLE' + 'KEYID0001',
        AWS_SECRET_ACCESS_KEY: 'not-a-real-secret',
        AWS_REGION: 'eu-central-1',
        AWS_PUBLIC_BUCKET: 'example-bucket',
        AWS_CLOUDFRONT_DISTRIBUTION_ID: 'EXAMPLE123',
        SERVER_URL: 'https://example.org'
    };
}

describe('publishConfig', function () {
    describe('PUBLISH_VARIABLES', function () {
        it('should list six unique names with a purpose', function () {
            var names = config.PUBLISH_VARIABLES.map(function (v) { return v.name; });
            expect(names).to.have.length(6);
            expect(new Set(names).size).to.equal(6);
            config.PUBLISH_VARIABLES.forEach(function (v) {
                expect(v.purpose).to.be.a('string').and.not.equal('');
            });
        });
    });

    describe('missingVariables', function () {
        it('should return all six for an empty environment in declared order', function () {
            expect(config.missingVariables({})).to.deep.equal([
                'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_REGION',
                'AWS_PUBLIC_BUCKET', 'AWS_CLOUDFRONT_DISTRIBUTION_ID', 'SERVER_URL'
            ]);
        });

        it('should treat empty and whitespace values as missing', function () {
            var env = fullEnv();
            env.AWS_REGION = '';
            env.SERVER_URL = '   ';
            expect(config.missingVariables(env)).to.deep.equal(['AWS_REGION', 'SERVER_URL']);
        });

        it('should return nothing for a full set', function () {
            expect(config.missingVariables(fullEnv())).to.deep.equal([]);
        });
    });

    describe('readPublishConfig', function () {
        it('should name all missing variables in one German message', function () {
            expect(function () { config.readPublishConfig({}); }).to.throw(/Für das Veröffentlichen fehlen Einträge in der \.env-Datei/);
            var message = null;
            try {
                config.readPublishConfig({ AWS_REGION: 'eu-central-1' });
            } catch (e) {
                message = e.message;
            }
            expect(message).to.be.a('string');
            config.missingVariables({ AWS_REGION: 'eu-central-1' }).forEach(function (name) {
                expect(message).to.contain(name);
            });
            expect(message).to.not.contain('AWS_REGION');
        });

        it('should trim values and strip trailing slashes of SERVER_URL', function () {
            var env = fullEnv();
            env.AWS_REGION = ' eu-central-1 ';
            env.SERVER_URL = ' https://x.de// ';
            var result = config.readPublishConfig(env);
            expect(result.region).to.equal('eu-central-1');
            expect(result.serverUrl).to.equal('https://x.de');
            expect(result.publicBucket).to.equal('example-bucket');
            expect(result.distributionId).to.equal('EXAMPLE123');
            expect(result.accessKeyId).to.equal(env.AWS_ACCESS_KEY_ID);
            expect(result.secretAccessKey).to.equal('not-a-real-secret');
        });

        it('should reject a SERVER_URL without host, invalid region and bucket with s3:// prefix', function () {
            ['https://', 'http:///'].forEach(function (value) {
                var env = fullEnv();
                env.SERVER_URL = value;
                expect(function () { config.readPublishConfig(env); }).to.throw(/SERVER_URL/);
            });
            var env = fullEnv();
            env.AWS_REGION = 'eu central-1';
            expect(function () { config.readPublishConfig(env); }).to.throw(/AWS_REGION/);
            env = fullEnv();
            env.AWS_PUBLIC_BUCKET = 's3://example-bucket';
            expect(function () { config.readPublishConfig(env); }).to.throw(/AWS_PUBLIC_BUCKET/);
        });

        it('should reject a SERVER_URL without scheme', function () {
            var env = fullEnv();
            env.SERVER_URL = 'example.org';
            expect(function () { config.readPublishConfig(env); }).to.throw(/SERVER_URL/);
        });
    });

    describe('maskKeyId', function () {
        it('should show only first and last four characters', function () {
            var masked = config.maskKeyId('AKIA' + 'ABCDEFGH' + 'IJKLMNOP');
            expect(masked).to.equal('AKIA…MNOP');
            expect(masked).to.not.contain('EFGH');
        });

        it('should not throw for short ids', function () {
            expect(config.maskKeyId('abc')).to.equal('…abc');
            expect(config.maskKeyId('')).to.equal('…');
        });
    });

    describe('overriddenVariables', function () {
        it('should list variables whose process value differs from the .env file', function () {
            var env = fullEnv();
            var file = fullEnv();
            env.AWS_ACCESS_KEY_ID = 'other';
            expect(config.overriddenVariables(file, env)).to.deep.equal(['AWS_ACCESS_KEY_ID']);
        });

        it('should report an empty process value that shadows the file value', function () {
            var env = fullEnv();
            env.AWS_REGION = '';
            expect(config.overriddenVariables(fullEnv(), env)).to.deep.equal(['AWS_REGION']);
        });

        it('should ignore variables missing in the file and equal ones', function () {
            expect(config.overriddenVariables({}, fullEnv())).to.deep.equal([]);
            expect(config.overriddenVariables(fullEnv(), fullEnv())).to.deep.equal([]);
        });
    });

    describe('validateKreisIds', function () {
        it('should split and trim comma separated ids', function () {
            expect(config.validateKreisIds('aachen, k-1_x')).to.deep.equal(['aachen', 'k-1_x']);
        });

        it('should accept an array (repeated flag) and remove duplicates', function () {
            expect(config.validateKreisIds(['a', 'b,a'])).to.deep.equal(['a', 'b']);
            expect(config.validateKreisIds('a,a')).to.deep.equal(['a']);
        });

        it('should reject empty segments and unsafe characters', function () {
            ['', 'a,,b', 'A', 'a/b', '../x', 'a b'].forEach(function (value) {
                expect(function () { config.validateKreisIds(value); }).to.throw(/Kreis-Id/);
            });
        });
    });

    describe('readTileCacheSeconds', function () {
        it('should default to 3600 when unset or empty', function () {
            expect(config.readTileCacheSeconds({})).to.equal(3600);
            expect(config.readTileCacheSeconds({ TILE_CACHE_SECONDS: '  ' })).to.equal(3600);
        });

        it('should accept a non-negative integer', function () {
            expect(config.readTileCacheSeconds({ TILE_CACHE_SECONDS: '0' })).to.equal(0);
            expect(config.readTileCacheSeconds({ TILE_CACHE_SECONDS: ' 600 ' })).to.equal(600);
        });

        it('should reject more than one year', function () {
            expect(config.readTileCacheSeconds({ TILE_CACHE_SECONDS: '31536000' })).to.equal(31536000);
            expect(function () { config.readTileCacheSeconds({ TILE_CACHE_SECONDS: '31536001' }); }).to.throw(/TILE_CACHE_SECONDS/);
        });

        it('should reject everything else naming the variable', function () {
            ['-1', '1.5', 'abc', '1e3'].forEach(function (value) {
                expect(function () { config.readTileCacheSeconds({ TILE_CACHE_SECONDS: value }); }).to.throw(/TILE_CACHE_SECONDS/);
            });
        });

        it('should not be a mandatory variable', function () {
            expect(config.PUBLISH_VARIABLES.map(function (v) { return v.name; })).to.not.contain('TILE_CACHE_SECONDS');
        });
    });

    describe('readS3Endpoint', function () {
        it('should return null when missing or empty', function () {
            expect(config.readS3Endpoint({})).to.equal(null);
            expect(config.readS3Endpoint({ S3_ENDPOINT: '' })).to.equal(null);
            expect(config.readS3Endpoint({ S3_ENDPOINT: '   ' })).to.equal(null);
        });

        it('should accept scheme and host with port and strip one trailing slash', function () {
            expect(config.readS3Endpoint({ S3_ENDPOINT: 'http://localhost:9000' })).to.equal('http://localhost:9000');
            expect(config.readS3Endpoint({ S3_ENDPOINT: ' http://localhost:9000/ ' })).to.equal('http://localhost:9000');
            expect(config.readS3Endpoint({ S3_ENDPOINT: 'https://s3.example.org' })).to.equal('https://s3.example.org');
        });

        it('should reject a path, a missing scheme or spaces with a message naming S3_ENDPOINT', function () {
            ['http://localhost:9000/bucket', 'localhost:9000', 'ftp://host', 'http://local host', 'http://', 'http://host//'].forEach(function (value) {
                expect(function () { config.readS3Endpoint({ S3_ENDPOINT: value }); }, value).to.throw(/S3_ENDPOINT/);
            });
        });

        it('should reject credentials, query, fragment and invalid ports', function () {
            ['http://user:pass@localhost:9000', 'http://localhost:9000?x=1', 'http://localhost:9000#a', 'http://localhost:abc', 'http://localhost:99999', 'http://:9000'].forEach(function (value) {
                expect(function () { config.readS3Endpoint({ S3_ENDPOINT: value }); }, value).to.throw(/S3_ENDPOINT/);
            });
        });

        it('should refuse AWS hosts, also with a trailing dot or in China regions', function () {
            ['https://s3.eu-central-1.amazonaws.com', 'https://s3.eu-central-1.amazonaws.com.', 'https://bucket.s3.cn-north-1.amazonaws.com.cn', 'https://d111.cloudfront.net', 'https://x.s3.on.aws'].forEach(function (value) {
                expect(function () { config.readS3Endpoint({ S3_ENDPOINT: value }); }, value).to.throw(/S3_ENDPOINT darf nicht auf AWS zeigen/);
            });
            expect(config.isAwsHost('localhost')).to.equal(false);
            expect(config.isAwsHost('notamazonaws.com')).to.equal(false);
        });

        it('should not be a mandatory variable and be null in readPublishConfig without it', function () {
            expect(config.PUBLISH_VARIABLES.map(function (v) { return v.name; })).to.not.contain('S3_ENDPOINT');
            expect(config.readPublishConfig(fullEnv()).s3Endpoint).to.equal(null);
            var env = fullEnv();
            env.S3_ENDPOINT = 'http://localhost:9000/';
            expect(config.readPublishConfig(env).s3Endpoint).to.equal('http://localhost:9000');
            env.S3_ENDPOINT = 'http://localhost:9000/x';
            expect(function () { config.readPublishConfig(env); }).to.throw(/S3_ENDPOINT/);
        });
    });

    describe('s3EndpointOptions', function () {
        it('should keep exactly the AWS endpoint without path style when S3_ENDPOINT is not set', function () {
            var c = config.readPublishConfig(fullEnv());
            expect(config.s3EndpointOptions(c)).to.deep.equal({ endpoint: 'https://s3.eu-central-1.amazonaws.com' });
        });

        it('should use the test endpoint with path style when set', function () {
            var env = fullEnv();
            env.S3_ENDPOINT = 'http://localhost:9000';
            expect(config.s3EndpointOptions(config.readPublishConfig(env))).to.deep.equal({ endpoint: 'http://localhost:9000', forcePathStyle: true });
        });
    });
});
