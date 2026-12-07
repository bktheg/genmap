// Runs genmap (dist/cli.js) as a separate contributor process, like on a second machine (twoContributors.spec.cjs, no describe here).
// The child environment is built from scratch: no production value (AWS_*, S3_*, SERVER_URL, ...) can reach it.
var fs = require('fs');
var os = require('os');
var path = require('path');
var childProcess = require('child_process');

var DIST_CLI = path.join(__dirname, '..', '..', '..', 'dist', 'cli.js');
var RUN_TIMEOUT_MS = 10 * 60 * 1000;
var TAIL_LINES = 40;
// removed from the parent environment before the test values are set
var REMOVED_PREFIXES = ['AWS_', 'S3_', 'PG', 'GENMAP_'];
var REMOVED_KEYS = ['SERVER_URL', 'OWNED_KREISE', 'TILE_CACHE_SECONDS', 'KATASTER_PATH', 'INPUT_SPATIALITE', 'NODE_OPTIONS'];
var DUMMY_DISTRIBUTION_ID = 'ETESTDUMMY0000';
var DUMMY_SERVER_URL = 'http://localhost/';

function isRemoved(key) {
    var upper = key.toUpperCase();
    return REMOVED_KEYS.indexOf(upper) >= 0 || REMOVED_PREFIXES.some(function (p) { return upper.indexOf(p) === 0; });
}

// contributor: { db, owned, bucket, katasterPath }; endpoint: { url, accessKeyId, secretAccessKey }; connection: twoDatabases.connectionConfig()
function buildEnv(contributor, endpoint, connection) {
    var env = {};
    Object.keys(process.env).forEach(function (key) {
        if (!isRemoved(key)) { env[key] = process.env[key]; }
    });
    env.PGUSER = connection.PGUSER;
    env.PGPASSWORD = connection.PGPASSWORD;
    env.PGHOST = connection.PGHOST;
    env.PGPORT = connection.PGPORT;
    env.PGDATABASE = contributor.db;
    env.KATASTER_PATH = contributor.katasterPath;
    env.OWNED_KREISE = contributor.owned;
    env.S3_ENDPOINT = endpoint.url;
    env.AWS_ACCESS_KEY_ID = endpoint.accessKeyId;
    env.AWS_SECRET_ACCESS_KEY = endpoint.secretAccessKey;
    env.AWS_REGION = 'us-east-1';
    env.AWS_PUBLIC_BUCKET = contributor.bucket;
    env.AWS_CLOUDFRONT_DISTRIBUTION_ID = DUMMY_DISTRIBUTION_ID;
    env.SERVER_URL = DUMMY_SERVER_URL;
    env.NO_COLOR = '1';
    env.FORCE_COLOR = '0';
    return env;
}

// What the CLI reads from KATASTER_PATH when its modules load (gemeindeType: admin/, kulturartenReader: kulturarten.xlsx).
var LOAD_TIME_ENTRIES = ['admin', 'kulturarten.xlsx'];
// Folders only scanned for file names at load time (flurbuchReader); the publish commands never open the files, empty is enough.
var LOAD_TIME_EMPTY_FOLDERS = ['flurbücher'];

// A temp root per contributor: cwd (without .env) and KATASTER_PATH with only a copy of LOAD_TIME_ENTRIES and the empty LOAD_TIME_EMPTY_FOLDERS.
function prepareRoot(name, realKatasterPath) {
    LOAD_TIME_ENTRIES.forEach(function (entry) {
        if (!fs.existsSync(path.join(realKatasterPath, entry))) {
            throw new Error('In KATASTER_PATH (' + realKatasterPath + ') fehlt ' + entry + ', der Test kann die Mitwirkenden nicht vorbereiten.');
        }
    });
    var root = fs.mkdtempSync(path.join(os.tmpdir(), 'genmap-contributor-' + name + '-'));
    try {
        var katasterPath = path.join(root, 'kataster');
        var cwd = path.join(root, 'cwd');
        fs.mkdirSync(cwd, { recursive: true });
        LOAD_TIME_ENTRIES.forEach(function (entry) {
            fs.cpSync(path.join(realKatasterPath, entry), path.join(katasterPath, entry), { recursive: true });
        });
        LOAD_TIME_EMPTY_FOLDERS.forEach(function (folder) {
            fs.mkdirSync(path.join(katasterPath, folder), { recursive: true });
        });
        return { root: root, katasterPath: katasterPath, cwd: cwd };
    }
    catch (e) {
        removeRoot(root);
        throw e;
    }
}

// Removes a temp root; a child that still holds it open (Windows) gets a few retries. Never throws, cleanup must not hide the real error.
function removeRoot(root) {
    try {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    catch (e) {
        console.log('      Temp-Ordner konnte nicht gelöscht werden: ' + root + ' (' + e.message + ')');
    }
}

// The children that are running right now, so a failed run can stop them before its folders are removed.
var liveChildren = new Set();

function killAll() {
    liveChildren.forEach(function (child) { child.kill(); });
}

function newestMtime(dir) {
    var newest = 0;
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
        var full = path.join(dir, entry.name);
        if (entry.isDirectory()) { newest = Math.max(newest, newestMtime(full)); }
        else if (entry.name.endsWith('.ts')) { newest = Math.max(newest, fs.statSync(full).mtimeMs); }
    });
    return newest;
}

// dist/cli.js must exist and not be older than the sources, otherwise the test would run old code.
function checkBuild() {
    if (!fs.existsSync(DIST_CLI)) {
        throw new Error(DIST_CLI + ' fehlt, bitte zuerst npm run build ausführen');
    }
    if (fs.statSync(DIST_CLI).mtimeMs < newestMtime(path.join(__dirname, '..', '..'))) {
        throw new Error('dist/cli.js ist älter als die Quelldateien in src, bitte zuerst npm run build ausführen');
    }
}

function stripAnsi(text) {
    return text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
}

function tail(text, n) {
    var lines = text.split(/\r?\n/);
    return lines.slice(Math.max(0, lines.length - n)).join('\n');
}

// Runs node dist/cli.js args; resolves with the output (stdout+stderr, without colours), rejects on a non-zero exit code or a timeout.
function runContributor(contributor, endpoint, connection, args) {
    try {
        checkBuild();
    }
    catch (e) {
        return Promise.reject(e);
    }
    var label = contributor.name + ': genmap ' + args.join(' ');
    return new Promise(function (resolve, reject) {
        var output = '';
        var child = childProcess.spawn(process.execPath, [DIST_CLI].concat(args), {
            cwd: contributor.cwd,
            env: buildEnv(contributor, endpoint, connection),
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
        });
        liveChildren.add(child);
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        var timedOut = false;
        var timer = setTimeout(function () {
            timedOut = true;
            child.kill();
        }, RUN_TIMEOUT_MS);
        child.stdout.on('data', function (d) { output += d; });
        child.stderr.on('data', function (d) { output += d; });
        child.on('error', function (e) {
            clearTimeout(timer);
            liveChildren.delete(child);
            reject(new Error(label + ' konnte nicht gestartet werden: ' + e.message));
        });
        child.on('close', function (code, signal) {
            clearTimeout(timer);
            liveChildren.delete(child);
            var clean = stripAnsi(output);
            var prefixed = tail(clean, TAIL_LINES).split('\n').map(function (l) { return '[' + contributor.name + '] ' + l; }).join('\n');
            if (timedOut) {
                reject(new Error(label + ': nach ' + (RUN_TIMEOUT_MS / 60000) + ' Minuten abgebrochen. Letzte Ausgabe:\n' + prefixed));
            }
            else if (code !== 0) {
                reject(new Error(label + ': Exit-Code ' + code + (signal ? ', Signal ' + signal : '') + '. Letzte Ausgabe:\n' + prefixed));
            }
            else {
                resolve(clean);
            }
        });
    });
}

module.exports = {
    DIST_CLI: DIST_CLI,
    DUMMY_DISTRIBUTION_ID: DUMMY_DISTRIBUTION_ID,
    buildEnv: buildEnv,
    prepareRoot: prepareRoot,
    removeRoot: removeRoot,
    killAll: killAll,
    runContributor: runContributor,
    stripAnsi: stripAnsi
};
