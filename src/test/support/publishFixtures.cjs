// Shared helpers for conditionalWrites.spec.cjs and concurrentPublish.spec.cjs (no describe here, mocha loading it is harmless).
// The store modules use '#' aliases that .cjs specs cannot require, so they are loaded from the built dist/ via import().
var fs = require('fs');
var os = require('os');
var path = require('path');
var url = require('url');

var DIST = path.join(__dirname, '..', '..', '..', 'dist');

async function loadDist(relPath) {
    var file = path.join(DIST, relPath);
    if (!fs.existsSync(file)) {
        throw new Error(file + ' fehlt, bitte zuerst npm run build ausführen');
    }
    return import(url.pathToFileURL(file).href);
}

async function loadModules() {
    var names = {
        tileCodec: 'services/publish/merge/tileCodec.js',
        tileMerge: 'services/publish/merge/tileMerge.js',
        dryRun: 'services/publish/merge/dryRun.js',
        publishRun: 'services/publish/merge/publishRun.js',
        tilejsonRun: 'services/publish/merge/tilejsonRun.js',
        tileStore: 'services/publish/store/tileStore.js',
        metadataStore: 'services/publish/store/metadataStore.js',
        objectKeys: 'services/publish/store/objectKeys.js',
        s3Client: 'services/publish/store/s3Client.js',
        publishConfig: 'services/publish/store/publishConfig.js',
        contributionManifest: 'services/publish/contribution/contributionManifest.js',
        tileBytes: 'services/utils/tileBytes.js'
    };
    var result = {};
    for (var key of Object.keys(names)) {
        result[key] = await loadDist(names[key]);
    }
    return result;
}

function s3Error(name, status) {
    var e = new Error(name + ' (HTTP ' + status + ')');
    e.name = name;
    e.$metadata = { httpStatusCode: status };
    return e;
}

var FORCED = {
    412: function () { return s3Error('PreconditionFailed', 412); },
    409: function () { return s3Error('ConditionalRequestConflict', 409); },
    403: function () { return s3Error('AccessDenied', 403); }
};

function toBuffer(body) {
    if (Buffer.isBuffer(body)) { return body; }
    if (typeof body === 'string') { return Buffer.from(body, 'utf-8'); }
    return Buffer.from(body);
}

// In-memory S3 for one bucket: honours IfMatch / IfNoneMatch like S3, records every call.
function fakeS3() {
    var objects = new Map();
    var counter = 0;
    var forced = {};
    var afterPut = {};
    var fake = {
        objects: objects,
        calls: [],
        // the next n PutObject / DeleteObject on key fail with status (412, 409 or 403)
        failNext: function (key, n, status) { forced[key] = { n: n, status: status || 412 }; },
        // fn runs once right after the next successful PutObject on key (someone else writes between our write and our read-back)
        afterNextPut: function (key, fn) { afterPut[key] = fn; },
        put: function (key, body, metadata) {
            counter++;
            objects.set(key, { body: toBuffer(body), etag: '"' + counter + '"', metadata: metadata || {} });
        },
        destroy: function () {},
        send: async function (command) {
            var name = command.constructor.name;
            var input = command.input;
            fake.calls.push({ name: name, key: input.Key, prefix: input.Prefix, ifMatch: input.IfMatch, ifNoneMatch: input.IfNoneMatch });
            await Promise.resolve();
            var current = input.Key === undefined ? undefined : objects.get(input.Key);
            function checkConditions() {
                var f = forced[input.Key];
                if (f && f.n > 0) {
                    f.n--;
                    throw FORCED[f.status]();
                }
                if (input.IfNoneMatch === '*' && current) {
                    throw s3Error('PreconditionFailed', 412);
                }
                if (input.IfMatch !== undefined) {
                    if (!current) { throw s3Error('NoSuchKey', 404); }
                    if (current.etag !== input.IfMatch) { throw s3Error('PreconditionFailed', 412); }
                }
            }
            switch (name) {
                case 'GetObjectCommand':
                    if (!current) { throw s3Error('NoSuchKey', 404); }
                    var bytes = current.body;
                    return {
                        ETag: current.etag,
                        Metadata: current.metadata,
                        Body: {
                            transformToByteArray: async function () { return new Uint8Array(bytes); },
                            transformToString: async function (enc) { return bytes.toString(enc || 'utf-8'); }
                        }
                    };
                case 'HeadObjectCommand':
                    if (!current) { throw s3Error('NotFound', 404); }
                    return { ETag: current.etag, Metadata: current.metadata, ContentLength: current.body.length };
                case 'PutObjectCommand':
                    checkConditions();
                    fake.put(input.Key, input.Body, input.Metadata);
                    var etag = objects.get(input.Key).etag;
                    var hook = afterPut[input.Key];
                    if (hook) {
                        delete afterPut[input.Key];
                        await hook();
                    }
                    return { ETag: etag };
                case 'DeleteObjectCommand':
                    checkConditions();
                    objects.delete(input.Key);
                    return {};
                case 'ListObjectsV2Command':
                    var prefix = input.Prefix || '';
                    var contents = [];
                    var common = [];
                    Array.from(objects.keys()).sort().forEach(function (key) {
                        if (key.indexOf(prefix) !== 0) { return; }
                        var rest = key.substring(prefix.length);
                        var cut = input.Delimiter ? rest.indexOf(input.Delimiter) : -1;
                        if (cut >= 0) {
                            var p = prefix + rest.substring(0, cut + 1);
                            if (common.indexOf(p) < 0) { common.push(p); }
                        }
                        else {
                            contents.push({ Key: key });
                        }
                    });
                    return { Contents: contents, CommonPrefixes: common.map(function (p) { return { Prefix: p }; }), IsTruncated: false };
                default:
                    throw new Error('fakeS3: ' + name + ' wird nicht unterstützt');
            }
        }
    };
    return fake;
}

function makeStore(s3, bucket) {
    return { config: { publicBucket: bucket || 'test-bucket', region: 'us-east-1', s3Endpoint: null }, s3: s3, cloudFront: null };
}

// One square area feature per tile, owned by gemeinde, fid from fidPrefix.
function contributionTile(m, gemeinde, fidPrefix, index) {
    var decoded = {};
    var offset = 100 + index * 10;
    decoded[m.tileMerge.AREAS_LAYER] = {
        extent: 4096,
        features: [{
            id: fidPrefix * 1000 + index,
            type: 3,
            properties: { gemeinde: gemeinde },
            geometry: [[[offset, offset], [offset + 200, offset], [offset + 200, offset + 200], [offset, offset + 200], [offset, offset]]]
        }]
    };
    return m.tileBytes.gzipTile(m.tileCodec.encodeTile(decoded, m.tileMerge.KNOWN_LAYERS));
}

// Writes the contribution of one Kreis (tiles + manifest.json) under <baseDir>/<kreis>/.
function makeKreis(m, baseDir, kreis, gemeinde, fidPrefix, tiles, bbox) {
    var folder = path.join(baseDir, kreis);
    var hashes = [];
    tiles.forEach(function (tile, index) {
        var bytes = contributionTile(m, gemeinde, fidPrefix, index);
        var file = path.join(folder, ...tile.split('/')) + '.pbf';
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, bytes);
        var parts = tile.split('/').map(Number);
        hashes.push({ z: parts[0], x: parts[1], y: parts[2], sha256: m.contributionManifest.sha256Hex(bytes) });
    });
    var manifest = m.contributionManifest.buildManifest({
        kreis: kreis, genmapVersion: '0.3.0', gemeinden: [{ id: gemeinde, fidPrefix: fidPrefix }], adminIds: [], bbox: bbox, tiles: hashes
    });
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'manifest.json'), m.contributionManifest.manifestText(manifest));
    return manifest;
}

var SHARED_TILE = '10/530/340';

// Two Kreise that share SHARED_TILE and each have one tile of their own.
function makeTwoKreise(m, baseDir) {
    return {
        a: makeKreis(m, baseDir, 'kreisa', 'gemeinde-a', 901, [SHARED_TILE, '10/531/340'], [7.0, 51.0, 7.5, 51.5]),
        b: makeKreis(m, baseDir, 'kreisb', 'gemeinde-b', 902, [SHARED_TILE, '10/529/340'], [6.5, 50.5, 7.2, 51.2])
    };
}

function tempDir(label) {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-' + label + '-'));
}

async function publishKreis(m, store, kreis, baseDir, backupRoot, confirm) {
    var diffs = await m.dryRun.dryRun(store, [kreis], baseDir);
    return m.publishRun.publishRun(store, diffs, { baseDir: baseDir, backupRoot: backupRoot, cacheSeconds: 60, confirm: confirm });
}

var WORLD_BOUNDS = [-180, -85.0511, 180, 85.0511];

function renderTilejson(bounds) {
    return JSON.stringify({ bounds: bounds });
}

function tilejsonOptions(extra) {
    return Object.assign({ dryRun: false, local: [], renderTilejson: renderTilejson, worldBounds: WORLD_BOUNDS }, extra || {});
}

// The gemeinde values of all features in a stored (gzip) tile.
function gemeindenOf(m, bytes) {
    var decoded = m.tileCodec.decodeTile(m.tileCodec.gunzipTile(Buffer.from(bytes)));
    var found = [];
    Object.keys(decoded).forEach(function (layer) {
        decoded[layer].features.forEach(function (f) {
            if (found.indexOf(f.properties.gemeinde) < 0) { found.push(f.properties.gemeinde); }
        });
    });
    return found.sort();
}

module.exports = {
    loadDist: loadDist,
    loadModules: loadModules,
    fakeS3: fakeS3,
    makeStore: makeStore,
    makeKreis: makeKreis,
    makeTwoKreise: makeTwoKreise,
    SHARED_TILE: SHARED_TILE,
    tempDir: tempDir,
    publishKreis: publishKreis,
    tilejsonOptions: tilejsonOptions,
    gemeindenOf: gemeindenOf,
    s3Error: s3Error
};
