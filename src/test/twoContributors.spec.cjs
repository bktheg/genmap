var fs = require('fs');
var path = require('path');
var chai = require('chai');
var expect = chai.expect;
var fx = require('./support/publishFixtures.cjs');
var endpointFx = require('./support/testEndpoint.cjs');
var dbFx = require('./support/twoDatabases.cjs');
var runner = require('./support/contributorRunner.cjs');

// Story 3.4: two contributors with separate databases (Kreis dortmund in genmap_test_a, Kreis bochum in genmap_test_b) publish
// into a test endpoint, in both orders, and must produce exactly the bytes of one call from one database (genmap_test_ab).
// Changes the local test databases, so it runs only if S3_ENDPOINT and GENMAP_TWO_DB_TEST=1 are both set in the process environment.
// How to run it: docs/zwei-mitwirkende-test.md
describe('two contributors, two databases, one tileset (S3_ENDPOINT, GENMAP_TWO_DB_TEST=1)', function () {
    this.timeout(45 * 60 * 1000);
    var endpoint = (process.env.S3_ENDPOINT || '').trim();
    var gate = (process.env.GENMAP_TWO_DB_TEST || '').trim();
    var prefix = (process.env.S3_TEST_BUCKET || 'genmap-two-contributors').trim();
    var KREIS_A = 'dortmund';
    var KREIS_B = 'bochum';
    var DB_AB = 'genmap_test_ab';
    var DB_A = 'genmap_test_a';
    var DB_B = 'genmap_test_b';
    var BUCKETS = { ab: prefix + '-ab', ab2: prefix + '-a-b', ba: prefix + '-b-a' };
    var PROBE_TIMEOUT_MS = 20000;
    var MAX_LISTED = 10;
    var m;
    var tileLayers;
    var sdk;
    var s3;
    var connection;
    var endpointConfig;
    var contributors = {};
    var snapshots = {};
    var started = Date.now();
    var summary = [];

    function skipWith(context, reason) {
        console.log('      ' + reason);
        context.skip();
    }

    function log(line) {
        summary.push(line);
        console.log('      ' + line);
    }

    function withTimeout(promise, ms, message) {
        var timer;
        return Promise.race([
            promise,
            new Promise(function (resolve, reject) {
                timer = setTimeout(function () { reject(new Error(message)); }, ms);
            })
        ]).finally(function () { clearTimeout(timer); });
    }

    function contributor(name, db, owned, bucket) {
        var root = contributors[name].root;
        return { name: name, db: db, owned: owned, bucket: bucket, katasterPath: root.katasterPath, cwd: root.cwd };
    }

    async function run(name, bucket, args) {
        var c = contributors[name];
        var output = await runner.runContributor(contributor(name, c.db, c.owned, bucket), endpointConfig, connection, args);
        checkNoProduction(name, args, output);
        return output;
    }

    // With S3_ENDPOINT the CLI must warn, never invalidate CloudFront and never check the website.
    function checkNoProduction(name, args, output) {
        var label = name + ': genmap ' + args.join(' ');
        expect(output, label).to.not.contain('Auffrischung der Auslieferung ausgelöst');
        if (args[0] !== 'publish') { return; }
        expect(output, label).to.contain('S3_ENDPOINT ist gesetzt: es wird NICHT der echte Speicher verwendet');
        expect(output, label).to.contain('S3_ENDPOINT ist gesetzt: die Webseite wird nicht geprüft');
        if (/\(veröffentlicht\)\s*$/m.test(output)) {
            expect(output, label).to.contain('S3_ENDPOINT ist gesetzt: die Auslieferung (CloudFront) wird nicht aufgefrischt');
        }
    }

    function otherManifestsRead(output) {
        var match = /Keine Id-Konflikte mit anderen Kreisen \((\d+) andere\(s\) Manifest gelesen\)/.exec(output);
        return match ? Number(match[1]) : null;
    }

    function decode(bytes) {
        return m.tileCodec.decodeTile(m.tileCodec.gunzipTile(Buffer.from(bytes)));
    }

    function signatures(decoded) {
        var result = {};
        Object.keys(decoded || {}).forEach(function (layer) {
            result[layer] = decoded[layer].features.map(function (f) { return m.tileMerge.featureSignature(layer, f); });
        });
        return result;
    }

    function shorten(text) {
        return text.length > 160 ? text.substring(0, 160) + '…' : text;
    }

    // Per layer: features only in a, only in b.
    function featureDifferences(a, b) {
        var sa = signatures(a);
        var sb = signatures(b);
        var lines = [];
        function counts(list) {
            var result = new Map();
            list.forEach(function (s) { result.set(s, (result.get(s) || 0) + 1); });
            return result;
        }
        // signatures of x whose number is higher than in the other list
        function surplus(x, otherCounts) {
            var seen = new Map();
            return x.filter(function (s) {
                var n = (seen.get(s) || 0) + 1;
                seen.set(s, n);
                return n > (otherCounts.get(s) || 0);
            });
        }
        Object.keys(sa).concat(Object.keys(sb)).filter(function (l, i, all) { return all.indexOf(l) === i; }).forEach(function (layer) {
            var la = sa[layer] || [];
            var lb = sb[layer] || [];
            var onlyA = surplus(la, counts(lb));
            var onlyB = surplus(lb, counts(la));
            if (onlyA.length > 0 || onlyB.length > 0 || la.length !== lb.length) {
                lines.push('    ' + layer + ': ' + la.length + ' gegen ' + lb.length + ' Objekte, ' + onlyA.length + ' nur im Vergleich, ' + onlyB.length + ' nur im Ergebnis');
                onlyA.slice(0, 2).forEach(function (s) { lines.push('      nur im Vergleich: ' + shorten(s)); });
                onlyB.slice(0, 2).forEach(function (s) { lines.push('      nur im Ergebnis: ' + shorten(s)); });
            }
        });
        return lines;
    }

    // Empty if equal key for key, otherwise lines that describe the first differing keys (tiles decoded per layer).
    async function compareWith(expectedBucket, actualBucket) {
        var expected = snapshots[expectedBucket];
        var actual = snapshots[actualBucket];
        var keys = Array.from(new Set(Array.from(expected.keys()).concat(Array.from(actual.keys())))).sort();
        var differing = keys.filter(function (key) {
            var e = expected.get(key);
            var a = actual.get(key);
            return !e || !a || e.sha256 !== a.sha256;
        });
        if (differing.length === 0) { return []; }
        var lines = [differing.length + ' Objekte unterscheiden sich zwischen ' + expectedBucket + ' (Vergleich) und ' + actualBucket + ' (Ergebnis), die ersten ' + Math.min(MAX_LISTED, differing.length) + ':'];
        for (var key of differing.slice(0, MAX_LISTED)) {
            if (!expected.has(key)) { lines.push('  ' + key + ': fehlt im Vergleich'); continue; }
            if (!actual.has(key)) { lines.push('  ' + key + ': fehlt im Ergebnis'); continue; }
            lines.push('  ' + key + ': andere Bytes');
            if (m.objectKeys.tileNameFromKey(key) !== null) {
                try {
                    var e = decode(await endpointFx.readObject(sdk, s3, expectedBucket, key));
                    var a = decode(await endpointFx.readObject(sdk, s3, actualBucket, key));
                    var featureLines = featureDifferences(e, a);
                    lines = lines.concat(featureLines.length > 0 ? featureLines : ['    gleiche Objekte, andere Bytes (Reihenfolge oder Kodierung, AD-5)']);
                }
                catch (error) {
                    lines.push('    Kachel nicht dekodierbar: ' + error.message);
                }
            }
        }
        return lines;
    }

    // Stores the snapshot for compareWith unless store is false (the caller stores it after its own checks).
    async function takeSnapshot(bucket, store) {
        var snap = await endpointFx.snapshot(sdk, s3, bucket);
        if (store !== false) { snapshots[bucket] = snap; }
        var tiles = Array.from(snap.keys()).filter(function (k) { return m.objectKeys.tileNameFromKey(k) !== null; }).length;
        log(bucket + ': ' + snap.size + ' Objekte (' + tiles + ' Kacheln)');
        return snap;
    }

    function expectNoUpload(name, output) {
        expect(output, name).to.contain('0 Kacheln neu, 0 ersetzt, 0 gelöscht');
        expect(output, name).to.contain('Manifest geschrieben für: keinen Kreis (unverändert)');
        expect(/\(veröffentlicht\)\s*$/m.test(output), name + ': tilejson wurde neu geschrieben').to.equal(false);
    }

    // AC 3 / AC 13: publishing unchanged data again uploads nothing.
    async function expectNoUploadOnRepublish(bucket) {
        var before = await endpointFx.snapshot(sdk, s3, bucket);
        await new Promise(function (resolve) { setTimeout(resolve, 1100); });
        await run('A', bucket, ['publish-prepare', KREIS_A]);
        var outA = await run('A', bucket, ['publish', KREIS_A, '--yes']);
        var outB = await run('B', bucket, ['publish', KREIS_B, '--yes']);
        var after = await endpointFx.snapshot(sdk, s3, bucket);
        var changed = Array.from(new Set(Array.from(before.keys()).concat(Array.from(after.keys())))).sort().filter(function (key) {
            var b = before.get(key);
            var a = after.get(key);
            return !b || !a || b.sha256 !== a.sha256 || b.etag !== a.etag || b.lastModified !== a.lastModified;
        });
        expect(changed.slice(0, MAX_LISTED), 'Objekte wurden beim erneuten Veröffentlichen geschrieben (' + changed.length + ')').to.deep.equal([]);
        expectNoUpload('A', outA);
        expectNoUpload('B', outB);
    }

    async function publishInOrder(bucket, first, second) {
        await endpointFx.emptyPrefixes(sdk, s3, bucket);
        var kreis = { A: KREIS_A, B: KREIS_B };
        var out1 = await run(first, bucket, ['publish', kreis[first], '--yes']);
        var out2 = await run(second, bucket, ['publish', kreis[second], '--yes']);
        expect(otherManifestsRead(out1), first + ': Zeile der Id-Konflikt-Prüfung fehlt oder ist anders formuliert').to.not.equal(null);
        expect(otherManifestsRead(out1), first + ': Id-Konflikt-Prüfung').to.equal(0);
        var others = otherManifestsRead(out2);
        expect(others, second + ': Zeile der Id-Konflikt-Prüfung fehlt oder ist anders formuliert').to.not.equal(null);
        expect(others, second + ': Id-Konflikt-Prüfung mit dem Manifest von ' + first).to.equal(1);
        log(bucket + ': Id-Konflikt-Prüfung von ' + second + ' hat ' + others + ' andere(s) Manifest gelesen, keine Konflikte');
        await takeSnapshot(bucket);
        var differences = await compareWith(BUCKETS.ab, bucket);
        expect(differences, differences.join('\n')).to.deep.equal([]);
    }

    before(async function () {
        if (endpoint === '' || gate !== '1') {
            return skipWith(this, 'S3_ENDPOINT und GENMAP_TWO_DB_TEST=1 sind nicht beide gesetzt, der Test mit zwei Mitwirkenden und zwei Datenbanken wird übersprungen (er ändert lokale Test-Datenbanken, siehe docs/zwei-mitwirkende-test.md).');
        }
        m = await fx.loadModules();
        tileLayers = await fx.loadDist('services/map/kataster/tileLayers.js');
        var s3Endpoint = endpointFx.checkEndpoint(m, endpoint);
        endpointFx.checkTestBuckets([prefix, BUCKETS.ab, BUCKETS.ab2, BUCKETS.ba], 'S3_TEST_BUCKET');
        // all safety checks before the first request: the databases must exist before a bucket is created
        connection = dbFx.connectionConfig();
        await dbFx.requireDatabases(connection, [DB_AB, DB_A, DB_B]);
        var credentials = endpointFx.testCredentials();
        endpointConfig = { url: s3Endpoint, accessKeyId: credentials.accessKeyId, secretAccessKey: credentials.secretAccessKey };
        sdk = await import('@aws-sdk/client-s3');
        s3 = endpointFx.createStore(m, s3Endpoint, BUCKETS.ab).s3;
        for (var bucket of [BUCKETS.ab, BUCKETS.ab2, BUCKETS.ba]) {
            await withTimeout(endpointFx.ensureBucket(sdk, s3, bucket), PROBE_TIMEOUT_MS,
                'Der Test-Speicher ' + s3Endpoint + ' antwortet nicht innerhalb von ' + (PROBE_TIMEOUT_MS / 1000) + ' s. Läuft der Container (podman ps)?')
                .catch(function (e) {
                    throw new Error('Der Test-Speicher ' + s3Endpoint + ' ist nicht erreichbar (Bucket ' + bucket + '): ' + e.message);
                });
        }

        // the databases: one snapshot, then each copy without the other Kreis
        var layers = tileLayers.LAYERS;
        var pairs = [{ kreis: KREIS_A, copy: DB_A }, { kreis: KREIS_B, copy: DB_B }];
        for (var pair of pairs) {
            var reference = await dbFx.kreisFingerprint(connection, DB_AB, pair.kreis, layers);
            var copy = await dbFx.kreisFingerprint(connection, pair.copy, pair.kreis, layers);
            var differing = dbFx.fingerprintDifferences(reference, copy);
            if (differing.length > 0) {
                throw new Error('Die Daten von ' + pair.kreis + ' in ' + pair.copy + ' unterscheiden sich von ' + DB_AB + ' (' + differing.map(function (d) { return d.table; }).join(', ') + '). '
                    + 'Die Kopien stammen nicht aus demselben Stand. Bitte alle drei Test-Datenbanken löschen und in einem Zug neu anlegen:\n' + dbFx.creationCommands([DB_AB, DB_A, DB_B]));
            }
            if (!reference.kataster_tile_areas) {
                throw new Error('Die Tabelle kataster_tile_areas fehlt in den Ebenen (tileLayers.LAYERS), der Test muss angepasst werden.');
            }
            log(pair.kreis + ' in ' + DB_AB + ': ' + Object.keys(reference).map(function (t) { return t + ' ' + reference[t].count; }).join(', '));
            if (reference.kataster_tile_areas.count === 0) {
                throw new Error('Kreis ' + pair.kreis + ' hat in ' + DB_AB + ' keine Flächen, der Test braucht fertige Daten beider Kreise.');
            }
        }
        var totalsAB = await dbFx.tableTotals(connection, DB_AB, layers);
        var otherInAB = {};
        otherInAB[DB_A] = await dbFx.kreisRowCounts(connection, DB_AB, KREIS_B, layers);
        otherInAB[DB_B] = await dbFx.kreisRowCounts(connection, DB_AB, KREIS_A, layers);
        var deletedA = await dbFx.deleteKreis(connection, DB_A, KREIS_B, layers);
        var deletedB = await dbFx.deleteKreis(connection, DB_B, KREIS_A, layers);
        function total(counts) { return Object.keys(counts).reduce(function (sum, k) { return sum + counts[k]; }, 0); }
        log('gelöscht: ' + total(deletedA) + ' Zeilen von ' + KREIS_B + ' in ' + DB_A + ', ' + total(deletedB) + ' Zeilen von ' + KREIS_A + ' in ' + DB_B);
        for (var check of [{ db: DB_A, own: KREIS_A, other: KREIS_B }, { db: DB_B, own: KREIS_B, other: KREIS_A }]) {
            var otherCounts = await dbFx.kreisRowCounts(connection, check.db, check.other, layers);
            expect(total(otherCounts), check.db + ' enthält noch Zeilen von ' + check.other + ': ' + JSON.stringify(otherCounts)).to.equal(0);
            // independent of the delete predicate: the copy holds exactly the rows of AB minus the rows of the other Kreis, own rows unchanged
            var totals = await dbFx.tableTotals(connection, check.db, layers);
            Object.keys(totalsAB).forEach(function (table) {
                expect(totals[table], check.db + ': Zeilen in ' + table + ' (AB ' + totalsAB[table] + ' minus ' + check.other + ' ' + otherInAB[check.db][table] + ')').to.equal(totalsAB[table] - otherInAB[check.db][table]);
            });
            var ownDifferences = dbFx.fingerprintDifferences(await dbFx.kreisFingerprint(connection, DB_AB, check.own, layers), await dbFx.kreisFingerprint(connection, check.db, check.own, layers));
            expect(ownDifferences.map(function (d) { return d.table; }), check.db + ': Daten von ' + check.own + ' nach dem Löschen verändert').to.deep.equal([]);
            var ownCounts = await dbFx.kreisRowCounts(connection, check.db, check.own, layers);
            expect(ownCounts.kataster_tile_areas, check.db + ': Flächen von ' + check.own).to.be.above(0);
            expect(ownCounts.kataster_metadata_gemeinden, check.db + ': Gemeinden von ' + check.own).to.be.above(0);
        }

        // three contributors, each like its own machine; each prepares its contribution once
        contributors.A = { db: DB_A, owned: KREIS_A, root: runner.prepareRoot('a', connection.KATASTER_PATH) };
        contributors.B = { db: DB_B, owned: KREIS_B, root: runner.prepareRoot('b', connection.KATASTER_PATH) };
        contributors.AB = { db: DB_AB, owned: KREIS_A + ',' + KREIS_B, root: runner.prepareRoot('ab', connection.KATASTER_PATH) };
        var t = Date.now();
        var prepared = await Promise.allSettled([
            run('A', BUCKETS.ab2, ['publish-prepare', KREIS_A]),
            run('B', BUCKETS.ab2, ['publish-prepare', KREIS_B]),
            run('AB', BUCKETS.ab, ['publish-prepare', KREIS_A + ',' + KREIS_B])
        ]);
        var failed = prepared.filter(function (p) { return p.status === 'rejected'; });
        if (failed.length > 0) {
            runner.killAll();
            throw failed[0].reason;
        }
        log('publish-prepare (A, B, AB parallel): ' + Math.round((Date.now() - t) / 1000) + ' s');
    });

    after(function () {
        runner.killAll();
        Object.keys(contributors).forEach(function (name) {
            if (contributors[name].root) { runner.removeRoot(contributors[name].root.root); }
        });
        if (s3) { s3.destroy(); }
        if (summary.length > 0) {
            console.log('      Dauer insgesamt: ' + Math.round((Date.now() - started) / 1000) + ' s');
        }
    });

    it('AB: publishes both Kreise from one database in one call', async function () {
        await endpointFx.emptyPrefixes(sdk, s3, BUCKETS.ab);
        var output = await run('AB', BUCKETS.ab, ['publish', KREIS_A + ',' + KREIS_B, '--yes']);
        expect(otherManifestsRead(output)).to.equal(0);
        var snap = await takeSnapshot(BUCKETS.ab, false);
        expect(snap.has(m.objectKeys.manifestKey(KREIS_A))).to.equal(true);
        expect(snap.has(m.objectKeys.manifestKey(KREIS_B))).to.equal(true);
        expect(snap.has(m.objectKeys.TILEJSON_KEY)).to.equal(true);
        snapshots[BUCKETS.ab] = snap;
    });

    it('A then B: the same bytes as one call, and publishing again uploads nothing', async function () {
        expect(snapshots[BUCKETS.ab], 'Szenario AB fehlt').to.not.equal(undefined);
        await publishInOrder(BUCKETS.ab2, 'A', 'B');
        await expectNoUploadOnRepublish(BUCKETS.ab2);
    });

    it('B then A: the same bytes as one call, and publishing again uploads nothing', async function () {
        expect(snapshots[BUCKETS.ab], 'Szenario AB fehlt').to.not.equal(undefined);
        await publishInOrder(BUCKETS.ba, 'B', 'A');
        await expectNoUploadOnRepublish(BUCKETS.ba);
    });

    it('a tile on the border contains the features of both Kreise', async function () {
        expect(snapshots[BUCKETS.ab], 'Szenario AB fehlt').to.not.equal(undefined);
        async function manifest(kreis) {
            return JSON.parse((await endpointFx.readObject(sdk, s3, BUCKETS.ab, m.objectKeys.manifestKey(kreis))).toString('utf-8'));
        }
        var ma = await manifest(KREIS_A);
        var mb = await manifest(KREIS_B);
        var shared = Object.keys(ma.tiles).filter(function (t) { return mb.tiles[t] !== undefined; });
        expect(shared.length, 'Kreis ' + KREIS_A + ' und ' + KREIS_B + ' haben keine gemeinsame Kachel, der Grenz-Test ist so nicht möglich').to.be.above(0);
        shared.sort(function (a, b) {
            var za = Number(a.split('/')[0]);
            var zb = Number(b.split('/')[0]);
            return za !== zb ? zb - za : (a < b ? -1 : a > b ? 1 : 0);
        });
        var gemeindenA = ma.gemeinden.map(function (g) { return g.id; });
        var gemeindenB = mb.gemeinden.map(function (g) { return g.id; });
        function ownersOf(decoded) {
            var result = { gemeinde: [], admin: [], unowned: 0 };
            Object.keys(decoded).forEach(function (layer) {
                decoded[layer].features.forEach(function (f) {
                    var owner = m.tileMerge.ownerOf(layer, f);
                    if (!owner) { result.unowned++; return; }
                    var list = owner.admin ? result.admin : result.gemeinde;
                    if (list.indexOf(owner.id) < 0) { list.push(owner.id); }
                });
            });
            return result;
        }
        // the first shared tile (highest zoom first) in which Gemeinden of both Kreise contribute; a tile shared only through a Verwaltungsgrenze says nothing
        var tile = null;
        var merged = null;
        var owners = null;
        var fromA = [];
        var fromB = [];
        for (var candidate of shared) {
            var decoded = decode(await endpointFx.readObject(sdk, s3, BUCKETS.ab, m.objectKeys.tileKey(candidate)));
            var candidateOwners = ownersOf(decoded);
            var a = candidateOwners.gemeinde.filter(function (g) { return gemeindenA.indexOf(g) >= 0; });
            var b = candidateOwners.gemeinde.filter(function (g) { return gemeindenB.indexOf(g) >= 0; });
            if (a.length > 0 && b.length > 0) {
                tile = candidate; merged = decoded; owners = candidateOwners; fromA = a; fromB = b;
                break;
            }
        }
        expect(tile, 'keine gemeinsame Kachel, in der Gemeinden von ' + KREIS_A + ' und ' + KREIS_B + ' zusammen vorkommen (' + shared.length + ' gemeinsame Kacheln geprüft)').to.not.equal(null);
        expect(owners.unowned, 'Objekte ohne Besitzer in ' + tile).to.equal(0);
        function local(name, kreis) {
            var file = path.join(contributors[name].root.katasterPath, 'out_kreise', kreis, ...tile.split('/')) + '.pbf';
            expect(fs.existsSync(file), 'lokale Kachel fehlt: ' + file + ' (legt publish out_kreise anders ab?)').to.equal(true);
            return decode(fs.readFileSync(file));
        }
        log('Grenzkachel ' + tile + ' (' + shared.length + ' gemeinsame Kacheln): Gemeinden ' + KREIS_A + ' ' + fromA.join(', ') + ' | ' + KREIS_B + ' ' + fromB.join(', ') + '; Verwaltungsgrenzen: ' + owners.admin.sort().join(', '));
        expect(fromA.length, 'keine Gemeinde von ' + KREIS_A + ' in ' + tile).to.be.above(0);
        expect(fromB.length, 'keine Gemeinde von ' + KREIS_B + ' in ' + tile).to.be.above(0);
        var adminA = m.tileMerge.adminOwnerKey('kreis', KREIS_A);
        var adminB = m.tileMerge.adminOwnerKey('kreis', KREIS_B);
        var localA = local('A', KREIS_A);
        var localB = local('B', KREIS_B);
        function hasAdmin(decoded, key) {
            var layer = decoded[m.tileMerge.ADMIN_LAYER];
            return !!layer && layer.features.some(function (f) { var o = m.tileMerge.ownerOf(m.tileMerge.ADMIN_LAYER, f); return o && o.id === key; });
        }
        if (hasAdmin(localA, adminA) && hasAdmin(localB, adminB)) {
            expect(owners.admin).to.include.members([adminA, adminB]);
            log('Grenzkachel ' + tile + ': Verwaltungsgrenzen beider Kreise geprüft');
        }
        else {
            log('Grenzkachel ' + tile + ': Verwaltungsgrenzen nicht geprüft (nicht in beiden lokalen Beiträgen vorhanden)');
        }
        // the merged tile holds exactly the features of both contributions, nothing lost, nothing added
        var union = {};
        [localA, localB].forEach(function (decoded) {
            var s = signatures(decoded);
            Object.keys(s).forEach(function (layer) { union[layer] = (union[layer] || []).concat(s[layer]); });
        });
        var actual = signatures(merged);
        Object.keys(union).concat(Object.keys(actual)).forEach(function (layer) {
            expect((actual[layer] || []).slice().sort(), layer + ' in ' + tile).to.deep.equal((union[layer] || []).slice().sort());
        });
    });
});
