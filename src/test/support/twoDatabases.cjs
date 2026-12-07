// Database helpers for twoContributors.spec.cjs (no describe here). A test harness, not service code: it talks to Postgres with
// pg directly and never imports src/services/utils/database.ts (its singleton reads PGDATABASE once per process).
// It never creates or drops a database and deletes rows only in databases whose name starts with genmap_test_.
var fs = require('fs');
var path = require('path');
var pg = require('pg');
var dotenv = require('dotenv');

var TEST_PREFIX = 'genmap_test_';
// the only keys that may be taken from .env (never AWS_*, S3_*, SERVER_URL, OWNED_KREISE)
var CONNECTION_KEYS = ['PGUSER', 'PGPASSWORD', 'PGHOST', 'PGPORT', 'KATASTER_PATH'];

function creationCommands(names) {
    return [
        'Die Test-Datenbanken werden von Hand angelegt (siehe docs/zwei-mitwirkende-test.md), als Superuser, z. B. mit psql -U postgres,',
        'nachdem QGIS und "genmap preview" geschlossen sind (niemand darf mit pdo verbunden sein), alle in einem Zug:'
    ].concat(names.map(function (name) { return '  CREATE DATABASE ' + name + ' TEMPLATE pdo OWNER gis;'; })).join('\n');
}

// PGUSER, PGPASSWORD, PGHOST, PGPORT and KATASTER_PATH from the process environment; missing ones only from these keys of .env.
function connectionConfig(envFile) {
    var file = envFile || path.join(__dirname, '..', '..', '..', '.env');
    var fileValues = null;
    var result = {};
    CONNECTION_KEYS.forEach(function (key) {
        var value = process.env[key];
        if (value === undefined || value === '') {
            if (fileValues === null) {
                fileValues = fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {};
            }
            value = fileValues[key];
        }
        result[key] = value;
    });
    // an empty PGPASSWORD is legitimate (trust authentication), the others must have a value
    var missing = CONNECTION_KEYS.filter(function (key) { return key === 'PGPASSWORD' ? result[key] === undefined : !result[key]; });
    if (missing.length > 0) {
        throw new Error('Für den Test fehlen ' + missing.join(', ') + ' (weder im Computer noch in der .env-Datei gesetzt).');
    }
    if (!/^\d+$/.test(String(result.PGPORT))) {
        throw new Error('PGPORT ist keine Zahl: ' + result.PGPORT);
    }
    return result;
}

async function connect(config, database) {
    var client = new pg.Client({
        user: config.PGUSER,
        password: config.PGPASSWORD,
        host: config.PGHOST,
        port: Number(config.PGPORT),
        database: database,
        connectionTimeoutMillis: 10000
    });
    client.on('error', function () { /* a lost connection surfaces through the running query */ });
    try {
        await client.connect();
    }
    catch (e) {
        await client.end().catch(function () { });
        throw e;
    }
    return client;
}

async function withClient(config, database, fn) {
    var client = await connect(config, database);
    try {
        return await fn(client);
    }
    finally {
        await client.end();
    }
}

// Connects to each database once; a missing one fails with the creation commands.
async function requireDatabases(config, names) {
    var missing = [];
    for (var name of names) {
        try {
            await withClient(config, name, async function () { });
        }
        catch (e) {
            if (e && e.code === '3D000') {
                missing.push(name);
            }
            else {
                throw new Error('Verbindung zur Datenbank ' + name + ' fehlgeschlagen: ' + e.message);
            }
        }
    }
    if (missing.length > 0) {
        throw new Error('Folgende Test-Datenbanken fehlen: ' + missing.join(', ') + '\n' + creationCommands(names));
    }
}

function quoteIdentifier(name) {
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
        throw new Error('Ungültiger Tabellenname: ' + name);
    }
    return '"' + name + '"';
}

var GEMEINDEN_OF_KREIS = 'SELECT g.id FROM kataster_metadata_gemeinden g JOIN kataster_metadata_buergermeistereien b ON b.id = g.buergermeisterei WHERE b.kreis = $1';

// The row selections of one Kreis, in delete order: the tile tables first (gemeinde-scope via the metadata), then the metadata.
function kreisSelections(layers) {
    var result = layers.map(function (layer) {
        var table = quoteIdentifier(layer.table);
        if (layer.scope === 'admin') {
            return { table: layer.table, from: table + ' t WHERE t.kreis = $1' };
        }
        if (layer.scope !== 'gemeinde') {
            throw new Error('Unbekannter Bereich (scope) der Ebene ' + layer.table + ': ' + layer.scope);
        }
        return { table: layer.table, from: table + ' t WHERE t.gemeinde IN (' + GEMEINDEN_OF_KREIS + ')' };
    });
    result.push({ table: 'kataster_metadata_gemeinden', from: 'kataster_metadata_gemeinden t WHERE t.buergermeisterei IN (SELECT b.id FROM kataster_metadata_buergermeistereien b WHERE b.kreis = $1)' });
    result.push({ table: 'kataster_metadata_buergermeistereien', from: 'kataster_metadata_buergermeistereien t WHERE t.kreis = $1' });
    return result;
}

// table -> { count, md5 } over the rows of the Kreis (order independent).
async function kreisFingerprint(config, database, kreis, layers) {
    return withClient(config, database, async function (client) {
        var result = {};
        for (var sel of kreisSelections(layers)) {
            var r = await client.query({
                text: "SELECT count(*)::int AS count, coalesce(md5(string_agg(md5(t::text), '' ORDER BY md5(t::text))), '') AS md5 FROM " + sel.from,
                values: [kreis]
            });
            result[sel.table] = { count: r.rows[0].count, md5: r.rows[0].md5 };
        }
        return result;
    });
}

// table -> row count of the Kreis.
async function kreisRowCounts(config, database, kreis, layers) {
    return withClient(config, database, async function (client) {
        var result = {};
        for (var sel of kreisSelections(layers)) {
            var r = await client.query({ text: 'SELECT count(*)::int AS count FROM ' + sel.from, values: [kreis] });
            result[sel.table] = r.rows[0].count;
        }
        return result;
    });
}

// Deletes every row of the Kreis in one transaction (idempotent). Only for databases named genmap_test_*.
async function deleteKreis(config, database, kreis, layers) {
    if (database.indexOf(TEST_PREFIX) !== 0) {
        throw new Error('Löschen verweigert: ' + database + ' ist keine Test-Datenbank (Name muss mit ' + TEST_PREFIX + ' beginnen).');
    }
    return withClient(config, database, async function (client) {
        var deleted = {};
        await client.query('BEGIN');
        try {
            await client.query("SET LOCAL lock_timeout = '30s'");
            for (var sel of kreisSelections(layers)) {
                var table = quoteIdentifier(sel.table);
                var r = await client.query({ text: 'DELETE FROM ' + table + ' WHERE ctid IN (SELECT t.ctid FROM ' + sel.from + ')', values: [kreis] });
                deleted[sel.table] = r.rowCount;
            }
            await client.query('COMMIT');
        }
        catch (e) {
            await client.query('ROLLBACK').catch(function () { });
            throw e;
        }
        return deleted;
    });
}

// table -> row count of the whole table (all Kreise), for the tables of kreisSelections.
async function tableTotals(config, database, layers) {
    return withClient(config, database, async function (client) {
        var result = {};
        for (var sel of kreisSelections(layers)) {
            var r = await client.query('SELECT count(*)::int AS count FROM ' + quoteIdentifier(sel.table));
            result[sel.table] = r.rows[0].count;
        }
        return result;
    });
}

// The tables whose fingerprint differs: [{ table, a, b }].
function fingerprintDifferences(a, b) {
    return Object.keys(a).filter(function (table) {
        return !b[table] || a[table].count !== b[table].count || a[table].md5 !== b[table].md5;
    }).map(function (table) { return { table: table, a: a[table], b: b[table] }; });
}

module.exports = {
    TEST_PREFIX: TEST_PREFIX,
    CONNECTION_KEYS: CONNECTION_KEYS,
    creationCommands: creationCommands,
    connectionConfig: connectionConfig,
    requireDatabases: requireDatabases,
    kreisSelections: kreisSelections,
    kreisFingerprint: kreisFingerprint,
    kreisRowCounts: kreisRowCounts,
    tableTotals: tableTotals,
    deleteKreis: deleteKreis,
    fingerprintDifferences: fingerprintDifferences
};
