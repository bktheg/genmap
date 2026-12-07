---
baseline_commit: ae595772096b007bc746b7b274a0ccf89a96589d
---

# Story 3.4: Two contributors, two databases, one tileset

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As the maintainer,
I want proof that two contributors with separate databases produce the same tileset as one,
so that I can trust the multi-contributor setup before my colleague publishes for real.

## Acceptance Criteria

From the epic (`epics.md` Story 3.4):

1. **A then B equals one call.** **Given** two separate databases A and B with disjoint Kreise, each with its own `.env` and `OWNED_KREISE`, publishing to a test bucket, **when** A publishes, then B, **then** the final tiles are byte-identical to publishing both Kreise from one database in one call.
2. **B then A equals one call.** **Given** the reverse order (B, then A), **when** both have published, **then** the result is identical again.
3. **No upload without change.** **Given** unchanged data, **when** either contributor publishes again, **then** no object is uploaded.
4. **Restricted IAM user.** **Given** the first restricted IAM user (carried over from Story 2.1, Task 7.4), **when** `publish-check --kreis <id>` runs with a wrong key id, a wrong secret, and a user lacking one permission at a time (CloudFront, write on `manifests/<kreis>/`, write on `tilesets/kataster1826/`), **then** each case shows the matching German message, no object appears at the probe keys and no CloudFront invalidation is created.
5. **Border tile.** **Given** a tile on the border between the two Kreise, **when** it is decoded, **then** it contains the features of both.
6. **Docs.** **Given** the test setup, **when** it is documented in `docs/`, **then** it explains how to start the test endpoint, create the two databases and run the test.

Derived from the existing system (the dev owns these):

7. **Real data, two real Kreise.** The local database (`PGDATABASE=pdo`) has finished data for exactly two Kreise: `dortmund` (48 Gemeinden, 7 Bürgermeistereien) and `bochum` (1 Gemeinde, 1 Bürgermeisterei); both have done admin rows (`gemeinde`, `buergermeisterei`, `kreis`). Checked read-only on 2026-12-05. Contributor A owns `dortmund`, contributor B owns `bochum`. If `bochum` has no tile in common with `dortmund` at any zoom (unlikely: low zooms cover both), the test fails with a clear message instead of passing AC 5 vacuously.
8. **The databases really are separate and really are disjoint.** The maintainer creates three local databases **by hand** from the same snapshot of the source (decided 2026-12-05: `gis` has no `CREATEDB`, the maintainer prefers manual creation over granting it; the commands are in the docs, Task 7.1). The harness never creates, drops or touches the source database:
   - `genmap_test_ab`: unchanged copy (the "one database" reference),
   - `genmap_test_a`: copy with every row of `bochum` deleted,
   - `genmap_test_b`: copy with every row of `dortmund` deleted.
   "Every row of Kreis K" means: in each `kataster_tile_*` table of the seven layers (`tileLayers.LAYERS[].table`) the rows whose `gemeinde` belongs to K (gemeinde-scope layers) or whose `kreis = K` (admin layer); then the rows of K in `kataster_metadata_gemeinden` and `kataster_metadata_buergermeistereien`. Deleting (not just "not publishing") is the point: if a contribution secretly depended on a neighbour Kreis's data (AD-4 violated: aggregates across Kreise, thinning, bounds, admin geometry), A+B would differ from AB and the test catches it. The deletion is done by the harness with parameterised SQL against the copies `genmap_test_a`/`_b` only (idempotent, so every run may repeat it); the harness refuses to run any `DELETE` on a database whose name does not start with `genmap_test_` and never issues `CREATE DATABASE` or `DROP DATABASE`.
9. **Each contributor is isolated like a real second machine.** Every contributor run is a separate `node dist/cli.js …` child process with:
   - its own working directory (a fresh temp folder **without** `.env`, so dotenv loads nothing; dotenv ^6 never overrides set variables anyway),
   - its own `KATASTER_PATH`: a temp folder containing a copy of `<real KATASTER_PATH>/admin/` and `kulturarten.xlsx` plus an empty `flurbücher/` (what the CLI reads at load time since the Taxen commits). So `out_kreise/` and `out_backup/` of the test never touch the maintainer's real folders,
   - its own `PGDATABASE` (`genmap_test_a` / `_b` / `_ab`) and `OWNED_KREISE` (`dortmund` / `bochum` / `dortmund,bochum`),
   - an environment built **from scratch**: the parent environment minus every `AWS_*`, `S3_*`, `SERVER_URL`, `OWNED_KREISE`, `TILE_CACHE_SECONDS`, `PGDATABASE`, `KATASTER_PATH`, then the test values set explicitly (`S3_ENDPOINT`, `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` of the test endpoint, `AWS_REGION=us-east-1`, `AWS_PUBLIC_BUCKET=<test bucket>`, `AWS_CLOUDFRONT_DISTRIBUTION_ID=<format-valid dummy>`, `SERVER_URL=http://localhost/`-style dummy that passes `readPublishConfig`). A production value can therefore never reach a child.
10. **Commands exactly as a contributor types them.** Per contributor: `publish-prepare <kreise>` then `publish <kreise> --yes` (non-TTY needs `--yes`, `cli.ts` checks it). No `--metadata` (metadata files are whole files owned by one person until Epic 4, out of scope here; say so in the docs). With `S3_ENDPOINT` set the CLI already skips the CloudFront invalidation and the website check (Story 3.3 review) — assert that the child output contains the existing info line and no invalidation attempt.
11. **What "byte-identical" compares.** After each scenario, list the test bucket (paginate `ListObjectsV2`) under `tilesets/kataster1826/` and `manifests/`, read every object and build `key → sha256(bytes)`. Scenario `A→B` and `B→A` must equal scenario `AB` key for key (same key set, same hashes), including `tilejson.json` and both `manifests/<kreis>/manifest.json`. On a mismatch, report the first differing keys (max. 10) and, for tiles, which layers/features differ (decode with `tileCodec`, compare `tileMerge.featureSignature` sets) — a bare "not equal" is useless for debugging.
12. **One bucket per scenario.** Use three buckets on the test endpoint (`<prefix>-ab`, `<prefix>-a-b`, `<prefix>-b-a`, prefix `S3_TEST_BUCKET` default `genmap-two-contributors`), created if missing, and emptied (only `tilesets/kataster1826/` and `manifests/`) before the scenario. Prepare each contribution **once** (`publish-prepare` in A, B and AB) and reuse the folders for both orders; this keeps the run to a few minutes (dortmund's full pyramid ≈ 90 s, NFR8).
13. **No upload proof (AC 3).** After `A→B` (and again after `B→A`): snapshot `key → { ETag, LastModified, sha256 }` of the bucket, wait ≥ 1.1 s (LastModified has second precision), then contributor A runs `publish-prepare dortmund` **and** `publish dortmund --yes` again (re-render from the database must be byte-stable, AD-5), contributor B runs `publish bochum --yes` again. Assert: snapshot unchanged (no new key, no changed ETag/LastModified), and each child's summary line reports `0 Kacheln neu, 0 ersetzt, 0 gelöscht` and `Manifest geschrieben für: keinen Kreis (unverändert)`, and the tilejson line does not end with `(veröffentlicht)`. Match the messages as they exist in `cli.ts` today; do not change them for the test.
14. **Border tile (AC 5).** From the two published manifests take the tiles listed in both (`Object.keys(manifest.tiles)`), assert there is at least one, pick the one with the highest zoom (ties: lowest key in code-unit order), decode it from the `AB` bucket and assert: gemeinde-scope layers contain a `gemeinde` of each Kreis (from each manifest's `gemeinden[].id`), and the admin layer contains `kreis:dortmund` and `kreis:bochum` (`tileMerge.ownerOf`/`adminOwnerKey`) if both Kreis outlines touch that tile — at least assert the gemeinde part; report the tile key in the test output.
15. **Gated, never accidental.** New spec `src/test/twoContributors.spec.cjs`, skipped with a printed German reason unless **both** `S3_ENDPOINT` and `GENMAP_TWO_DB_TEST=1` are in the process environment (it changes local databases, so plain `npm test` with only `S3_ENDPOINT` set — the Story 3.3 recipe — must not trigger it). Safety, all before any request: `S3_ENDPOINT` passes `publishConfig.readS3Endpoint` (which refuses AWS hosts); the bucket prefix must not equal the production bucket; the three databases `genmap_test_ab`, `genmap_test_a`, `genmap_test_b` must exist (else fail with a German message that prints the creation commands from the docs). Same probe as `concurrentPublish.spec.cjs` is **not** needed (no concurrency here), but a missing endpoint/connection must fail with a clear message, not hang (set a timeout on the probe request).
16. **Database access in the harness.** The spec talks to Postgres with `pg` directly (it is a test harness, not service code; the "only through `database.getClient()`" rule binds `src/services`). Connection values `PGUSER`, `PGPASSWORD`, `PGHOST`, `PGPORT` and the real `KATASTER_PATH` come from the process environment; if one is missing, the spec may read **only these five keys** from `.env` via `dotenv.parse` (never `AWS_*`, `S3_*`, `SERVER_URL`, `OWNED_KREISE`). **Same snapshot check:** before deleting anything, compare per Kreis and per tile table a fingerprint (`count(*)` and `md5(string_agg(md5(t::text), '' ORDER BY md5(t::text)))` over the rows of that Kreis) between `genmap_test_ab` and the copy that keeps that Kreis (dortmund: `_ab` vs `_a`; bochum: `_ab` vs `_b`). A mismatch means the copies were made at different times from a changed source: fail with a German message asking to recreate all three together. Without this check a stale copy would show up as a misleading byte difference.
17. **Restricted IAM user, manual, with the maintainer (AC 4).** This part runs against **real AWS** (production bucket `dortmund1826.de`; see Dev Notes "Live website"). It is not automated. The dev prepares the material, **asks the maintainer before running anything against AWS**, and the maintainer creates the user and edits its policy in the AWS console. Cases and expected German messages are in Task 6. If the maintainer has not created the user, leave Task 6 unticked and say so plainly; do not simulate AWS responses.
18. **Build and tests green.** `npm run create` passes (388 passing, 2 pending before this story) with the new spec pending (skipped) in a plain run. No output format change → no version bump (stays 0.3.0).

## Tasks / Subtasks

- [x] Task 1: Shared endpoint helpers (AC 12, 15)
  - [x] 1.1 Move the reusable parts of `concurrentPublish.spec.cjs` (endpoint guard via `readS3Endpoint`, S3 client built through dist `s3Client.createS3Client`, ensure-bucket with `HeadBucket` → create only on 404, empty the two prefixes, paginated listing) into `src/test/support/publishFixtures.cjs` (or a new `src/test/support/testEndpoint.cjs`), and use them from both specs. `concurrentPublish.spec.cjs` behaviour must not change (run it against S3Mock afterwards, Task 5.2).
- [x] Task 2: Database helpers for the harness (AC 8, 16)
  - [x] 2.1 `src/test/support/twoDatabases.cjs` (no `describe`): `connectionConfig()` (env, whitelist fallback to `.env`), `requireDatabases(names)` (connects to each, German error with the creation commands if one is missing), `kreisFingerprint(dbName, kreis)` (AC 16), `deleteKreis(dbName, kreis)` (refuses names without `genmap_test_`) in one transaction: gemeinde-scope tile tables `WHERE gemeinde IN (SELECT g.id FROM kataster_metadata_gemeinden g JOIN kataster_metadata_buergermeistereien b ON b.id = g.buergermeisterei WHERE b.kreis = $1)`, admin table `WHERE kreis = $1`, then `kataster_metadata_gemeinden` of that Kreis, then `kataster_metadata_buergermeistereien WHERE kreis = $1`. Table names come from `tileLayers.LAYERS` (load from `dist`), never from input. Check foreign keys first (`\d` the tables); if a constraint blocks the order, adapt the order, do not drop constraints.
  - [x] 2.2 Run the same snapshot check (AC 16) before the deletes. After the deletes, assert disjointness: in A no row of `bochum`, in B no row of `dortmund`, in both the own Kreis still has done data (`count > 0`).
- [x] Task 3: Contributor runner (AC 9, 10)
  - [x] 3.1 `runContributor({ name, db, owned, bucket, katasterPath, cwd }, args)`: `child_process.spawn(process.execPath, [distCli, ...args])`, env built from scratch (AC 9), stdout+stderr captured, prefixed with the contributor name when echoed on failure, exit code checked (non-zero → test fails with the last 40 lines of output). Per-run timeout (e.g. 10 min).
  - [x] 3.2 Per contributor a temp root with `admin/` copied (`fs.cpSync(..., { recursive: true })`) — copy once, reuse for all runs of that contributor.
- [x] Task 4: `src/test/twoContributors.spec.cjs` (AC 1, 2, 3, 5, 11–15)
  - [x] 4.1 Gate and safety checks (AC 15); `this.timeout(45 * 60 * 1000)` on the suite.
  - [x] 4.2 `before`: check the three databases exist and come from one snapshot (AC 16), delete per AC 8, prepare: A `publish-prepare dortmund`, B `publish-prepare bochum`, AB `publish-prepare dortmund,bochum`.
  - [x] 4.3 Scenario `AB`: AB `publish dortmund,bochum --yes` into bucket `-ab`; hash snapshot.
  - [x] 4.4 Scenario `A→B` into `-a-b`: A publishes, then B; compare with `AB` (AC 11 diagnostics). Then the no-upload re-run (AC 13).
  - [x] 4.5 Scenario `B→A` into `-b-a`: same, reversed; compare; no-upload re-run.
  - [x] 4.6 Border tile (AC 14).
  - [x] 4.7 Also assert the clash check ran in B's (or A's) second publish with the other manifest present: the output contains the existing success line of `clashRun.checkClashes`, `Keine Id-Konflikte mit anderen Kreisen (1 andere(s) Manifest gelesen)` (at least 1 other manifest). That is the first real-data run of the Story 3.2 check with two Kreise.
  - [x] 4.8 `after`: remove temp folders; the databases stay (the maintainer drops them by hand when no longer needed, command in the docs); buckets stay on the test endpoint (harmless, emptied next run).
- [x] Task 5: Run it (AC 1–3, 5, 18). Honest reporting: tick only what ran.
  - [x] 5.1 `npm run create` without the gate: green, new spec pending; record counts.
  - [x] 5.2 S3Mock under Podman (recipe from 3.3, MinIO images are no longer downloadable): `podman machine start`; `podman run -d --name genmap-s3mock -p 9090:9090 docker.io/adobe/s3mock:latest`. Run in bash with the variables only for that command: `S3_ENDPOINT=http://localhost:9090 AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test GENMAP_TWO_DB_TEST=1 npx mocha -r ts-node/register src/test/twoContributors.spec.cjs` (plus `concurrentPublish.spec.cjs` once to prove Task 1 did not break it). Record duration, the border tile key, object counts per bucket. Afterwards `podman rm -f genmap-s3mock`. If S3Mock does not support something the CLI needs (e.g. `ListObjectsV2` with `Delimiter` on `manifests/`, user metadata `sha256`), say exactly what, and fix the harness, not production code.
  - [x] 5.3 Prove the test can fail: temporarily break AD-4 in a copy only (e.g. in `genmap_test_a` keep one `bochum` row in `kataster_tile_strassen`, or skip one delete) and show the comparison reports the differing keys; restore. Note it in the completion notes.
  - [x] 5.4 Closes the deferred item from 2.2 "Multi-Kreis isolation (tasks 6.3b, 6.4b) not verified against real data" — say so in the notes and mark it resolved in `deferred-work.md`.
- [ ] Task 6: Restricted IAM user against real AWS (AC 4, 17) — **ask the maintainer first**, every write-like probe goes to production
  - [ ] 6.1 Prepare (no AWS call): `genmap publish-policy wiedenbrueck` → base policy (decided 2026-12-05: the test user is for Kreis Wiedenbrück, the colleague's Kreis, so the user can later be handed to the colleague; id `wiedenbrueck` assumed, see open questions). Write three variants into the scratchpad with a small node script (not into the repo): (c1) without the statement `AuslieferungAuffrischen`; (c2) `EigeneKreisUebersicht` without `s3:PutObject`; (c3) `KachelsetLesenSchreibenLoeschen` without `s3:PutObject`. Give the maintainer step-by-step console instructions (create user, e.g. `genmap-wiedenbrueck`, inline policy = base, access key) — the maintainer does these steps, not the agent.
  - [ ] 6.2 Run each case from a scratch folder with its own scratch `.env` (copy of the real one with only `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` replaced; dotenv reads `.env` from the cwd; make sure no `AWS_*` is set in the shell, see 2.1 Task 7.3): `node <repo>/dist/cli.js publish-check --kreis wiedenbrueck`:
    - (a) wrong key id (`AKIA` + random) → German "Zugangsschlüssel unbekannt"-class message from `accessCheck` (record the exact text),
    - (b) right key id, wrong secret → signature/secret message,
    - (c1)–(c3) → exactly the one check fails (`Auffrischen der Auslieferung (CloudFront)`, `Schreiben der Kreis-Übersicht …`, `Schreiben im öffentlichen Kachelset`), the others OK, exit code 1,
    - base policy → all OK (also the success case for a restricted user, never seen before).
    Between cases the maintainer swaps the inline policy; IAM changes can take a few seconds to apply — wait and re-run once if a result looks stale, and note it.
  - [ ] 6.3 After all cases, with the maintainer's own credentials, read-only: `ListObjectsV2` of `tilesets/kataster1826/.publish-check` and `manifests/wiedenbrueck/.publish-check` → 0 objects; `ListInvalidations` → no invalidation newer than the start of 6.2. Record both.
  - [ ] 6.4 Read-only extras that the same user settles (deferred items): `publish-verify` with the restricted base policy (read-only, scans the public tileset) — does it work or which permission is missing (deferred 3.1 "policy may lack permissions for publish-verify/publish-restore"; restore is **not** run). And `publish dortmund --dry-run` with the restricted user (read-only; dortmund because Wiedenbrück has no local data or contribution yet; the dry run only reads `manifests/`, which the base policy allows for all Kreise) to check the `ListBucket` prefix condition is enough for listing `manifests/` (deferred 2.5). Record the outcome; fix `publishPolicy.ts` + its spec only if a missing permission is proven, otherwise leave as is.
  - [ ] 6.5 This is the colleague's real user (Wiedenbrück): at the end make sure the maintainer has put the **base policy** back (not a variant), and run `publish-check --kreis wiedenbrueck` once more → all OK. Ask the maintainer whether to rotate the access key before handing it to the colleague (the key was used on the maintainer's machine during the test).
  - [ ] 6.6 If the maintainer cannot do 6.1 now: leave Task 6 unticked, keep the deferred entry, say so in the completion notes. Do not tick on the basis of S3Mock results (S3Mock has no IAM).
- [x] Task 7: Docs (AC 6)
  - [x] 7.1 New `docs/zwei-mitwirkende-test.md` (German, like `docs/publishing-access.md`): purpose (what the test proves, AD-2/AD-4/AD-5/AD-15 in two sentences), prerequisites (Podman on Windows: `podman machine init` once, `podman machine start`; S3Mock container; the three databases created by hand, see below), the exact run command for bash **and** PowerShell (PowerShell: set `$env:` values, run, then `Remove-Item Env:…` so production `.env` values are never shadowed later), what the output shows, how long it takes, **manual database creation** as a superuser (e.g. `psql -U postgres`): close QGIS/`genmap preview` first (no session may be connected to `pdo`), then `CREATE DATABASE genmap_test_ab TEMPLATE pdo OWNER gis;` and the same for `genmap_test_a`, `genmap_test_b` — all three in one go so they share one snapshot; to refresh after data changes drop all three (`DROP DATABASE genmap_test_ab WITH (FORCE);` …) and recreate; fallback without template: `createdb -U postgres -O gis genmap_test_x` + `pg_dump -U gis pdo | psql -U gis genmap_test_x` (PostGIS must be installable in the target), cleanup (`podman rm -f`, drop the databases), and that `--metadata` is not part of the test.
  - [x] 7.2 Short section on the restricted IAM user procedure (Task 6) for the maintainer: how to make the policy variants and what each `publish-check` case must show. Put it in `docs/publishing-access.md` "Für den Betreuer" or link from there.
  - [x] 7.3 Replace the sentence in `docs/publishing-access.md` "Wie das bedingte Schreiben gegen einen lokalen Test-Speicher geprüft wird …" with a link to the new document.

### Review Findings

## Dev Notes

### What already exists (do not rebuild)

- **The whole publish flow** (Epics 2, 3.1–3.3): `publish-prepare` (`contribution.prepareContributions`, renders per Kreis from PostGIS into `KATASTER_PATH/out_kreise/<kreis>/` + `manifest.json`), `publish` (`dryRun.dryRun` → `clashRun.checkClashes` → `publishRun.publishRun` → `tilejsonRun.publishTilejson`), the ownership prompt (`OWNED_KREISE`, skipped when the Kreis is owned), conditional writes with re-merge, backups under `KATASTER_PATH/out_backup/<run>`. This story adds **no production feature**; it is a test harness, a manual AWS check and docs. If the harness finds a real bug (bytes differ), fix it in production code in this story and explain the cause; that is the purpose of the story.
- **`S3_ENDPOINT`** (3.3): optional, path-style, refuses AWS hosts, prints a warning, skips CloudFront invalidation and the website check. The child processes rely on exactly this.
- **Canonical merge** (AD-5, `tileMerge.mergeTile`): features per layer sorted by `featureSignature` in code-unit order, layer order from `tileLayers.LAYERS`, so A-then-B and B-then-A must give the same bytes. `publishRun` with two Kreise in one call merges every requested Kreis touching a tile in one step; the result must be the same bytes as two calls.
- **Spec patterns** (3.3): `.cjs` specs; modules with `#` imports are loaded from `dist/` via `loadDist` in `src/test/support/publishFixtures.cjs` ("bitte zuerst npm run build" if missing); gated endpoint spec `concurrentPublish.spec.cjs` (skip with reason, AWS host refusal, bucket creation only on 404, cleans only two prefixes).
- **`publish-check`** (2.1): `accessProbe.checkAccess` probes read, `GetObject`, write on `tilesets/kataster1826/.publish-check` and `manifests/<kreis>/.publish-check` with `IfMatch: '"publish-check"'` (never written), CloudFront `CreateInvalidation` with an invalid path (never created). Messages from `accessCheck.ts`. Success case and the IfMatch/invalid-batch "changes nothing" property were verified live in 2.1; the failure cases never ran.

### Why the copies must have rows deleted (AC 8)

Publishing only `dortmund` from a full copy would prove nothing about separation: the render could still read `bochum` rows (e.g. the merged layer, label thinning, the bounding box, admin outlines derived from neighbours). AD-2/AD-4 promise that a Kreis's tiles depend only on its own data; the only honest test is a database that does not contain the other Kreis. The metadata tables are deleted too because `kreisPredicate` and the zoom rules join `kataster_metadata_gemeinden`/`_buergermeistereien`.

### Why `KATASTER_PATH` is a temp folder with only `admin/`

`gemeindeType.ts` loads `KATASTER_PATH/admin/*.xlsx` at module load (Kreise list used by `checkKreisSelection`); the publish commands read nothing else from `KATASTER_PATH` but write `out_kreise/` and `out_backup/` there. A temp folder per contributor gives each one its own contribution and backup folders (like two machines) and keeps the maintainer's real `out_kreise/dortmund` (the contribution that is live on production) untouched. Both contributors share the same Gemeinde definitions: acceptable, the definitions are shared reference data; the data isolation is the database. Verify by `grep -rn KATASTER_PATH src/services` that nothing else is read at load time for the publish commands (other readers only store the string).

### Live website (memory rule, binding)

AWS in `.env` is **production** (`dortmund1826.de`). Specs and harness never read AWS values from `.env` and refuse AWS hosts. Task 6 runs `publish-check` against production on purpose: its probes are designed to change nothing (verified in 2.1), but it is still a write-shaped request to the live bucket and CloudFront → **ask the maintainer before Task 6.2 and 6.4**, run only `publish-check`, `publish-verify`, `--dry-run` and the listing reads, never a real `publish`/`publish-restore` against AWS.

### Files to touch

- `src/test/twoContributors.spec.cjs` (new), `src/test/support/twoDatabases.cjs` (new), `src/test/support/publishFixtures.cjs` and/or `src/test/support/testEndpoint.cjs` (shared endpoint helpers), `src/test/concurrentPublish.spec.cjs` (use the shared helpers, behaviour unchanged).
- `docs/zwei-mitwirkende-test.md` (new), `docs/publishing-access.md`.
- `_bmad-output/implementation-artifacts/deferred-work.md` (resolve 2.2 multi-Kreis isolation; 2.1 Task 7.4 failure cases if Task 6 ran; 2.5 ListBucket and 3.1 verify/restore findings).
- Production code only if the harness or Task 6 proves a bug (then also its spec).

Must be preserved: `mergeImports.spec.cjs` rules (merge layer imports no DB). The spec may import `pg` and `dist` modules; it must not import `src/services/utils/database.ts` (its singleton reads `PGDATABASE` once per process and would point at the wrong database).

### Testing notes and pitfalls

- For the docs: `CREATE DATABASE … TEMPLATE pdo` fails with "source database is being accessed by other users" (SQLSTATE `55006`) while QGIS, `genmap preview` or a `psql` session is connected to `pdo`. The harness itself never runs `CREATE DATABASE`.
- PostGIS must be in the copies: `TEMPLATE` copies extensions; the `pg_dump` fallback needs PostGIS installed in the target (`CREATE EXTENSION postgis` before restore).
- `publish-prepare` refuses a Kreis without done data; after the deletes, `publish-prepare bochum` in DB A would fail — that is expected and a good extra assertion (optional).
- `publish-prepare` writes `KATASTER_PATH/out_kreise/<kreis>.new` then swaps (`tileExporter.swapFolder`, blocking retries on Windows): temp folders on the same drive as `os.tmpdir()` are fine.
- The CLI prints via `consola`; when stdout is not a TTY consola uses its basic reporter: match substrings, not full lines with icons.
- Byte comparison must use the stored bytes from the endpoint (gzip), not the decoded tiles. The gzip in `tileBytes.gzipTile` is deterministic (fixed level, no mtime): if a difference appears only in gzip headers, that is a real AD-5 bug.
- `manifest.json` includes `genmapVersion`: all three contributors run the same `dist`, so it matches.
- S3Mock ETags are MD5 of the content: an unchanged re-upload keeps the ETag; that is why the no-upload check also compares `LastModified` (and why the 1.1 s wait).
- Ownership prompt: with `OWNED_KREISE` matching the requested Kreise no prompt appears; `--yes` is still required for the write confirmation in a non-TTY child.
- Duration: dortmund full pyramid ≈ 90 s, rendered twice in `before` (A and AB) plus once in the AC 13 re-run per order → ~6–8 min total. Fine for a gated spec; mention it in the docs.
- Windows paths: spawn `process.execPath` with the absolute path of `dist/cli.js`; no shell, no quoting issues.

### Architecture compliance

- AD-2 (Kreis is the ownership boundary), AD-4 (contributions independent per feature), AD-5 (byte-stable, canonical merge, A then B = B then A), AD-15 (merge in place, manifest last, idempotent re-publish) are exactly what this story proves. AD-11 (config only from `.env`, explicit clients, one IAM user per person) is what Task 6 proves for the failure cases. AD-10 conditional writes are exercised but not the focus (3.3).
- Consistency conventions: German messages for anything user-facing (skip reasons, harness errors printed to the maintainer may be German too), 4-space indent, `.cjs` only in `src/test`.

### Previous Story Intelligence

- **3.3** (`bfc6ca3`): established `S3_ENDPOINT`, `loadDist`, fake S3, gated endpoint spec; MinIO images can no longer be pulled (quay/docker hub deny), **S3Mock** (`docker.io/adobe/s3mock:latest`, port 9090, any credentials) works under Podman 5.8.3 and supports conditional writes. The 3.3 notes explicitly left the choice of the documented test endpoint to this story: document S3Mock. Review lessons: guard against AWS hosts properly (use `readS3Endpoint`/`isAwsHost`, not a hand-written suffix check); `HeadBucket` → create only on 404; a test that cannot prove something must skip or fail loudly, never pass.
- **3.2** (`6db6bef`): clash detection reads all manifests under `manifests/`; with two real Kreise this is its first real-data run (Task 4.7). Deferred: a Kreis folder without `manifest.json` is invisible to the check — not touched here.
- **3.1** (`74d3297`): `OWNED_KREISE`, `publish-policy` with statement Sids `KachelsetLesenSchreibenLoeschen`, `EigeneKreisUebersicht`, `UebersichtenAllerKreiseLesen`, `MetadatenSchreiben`, `AuflistenNurInDenBenutztenOrdnern`, `AuslieferungAuffrischen`; placeholders for account id must be replaced by the maintainer.
- **2.2**: `prepareContributions(kreise, baseDir)`; multi-Kreis isolation never verified against real data (only dortmund had done data then; bochum has now).
- **2.1**: dotenv ^6 does not override set variables (Task 7.3) — the child env must be built from scratch; explicit `endpoint` in the S3 client; Task 7.4 failure cases deferred to here. Review lesson: tick only what actually ran.

### Git Intelligence

One commit per story directly on `main` (memory: never branch), English message, `Co-Authored-By` trailer. Recent: `ae59577`, `094fab0` (Taxen features, unrelated), `bfc6ca3` (3.3), `6db6bef` (3.2), `74d3297` (3.1). Version stays 0.3.0.

### Latest Technical Information

- Node 24: `fs.cpSync(src, dst, { recursive: true })` is stable; `child_process.spawn` with `env` replaces the whole environment (pass the built object, include `PATH`/`SystemRoot` on Windows — keep them from the parent, only remove the listed keys).
- PostgreSQL: `CREATE DATABASE name TEMPLATE source` requires that no other session is connected to `source` (SQLSTATE `55006`) and the `CREATEDB` privilege (run by the maintainer as superuser, `OWNER gis` so `gis` can delete rows); `DROP DATABASE … WITH (FORCE)` (PG 13+) terminates leftover sessions of the copy.
- S3Mock (adobe/s3mock 3.x/4.x): path-style, port 9090 (HTTP), supports `ListObjectsV2`, user metadata, `If-Match`/`If-None-Match` on `PutObject` (probe passed in 3.3).
- IAM: inline policy changes are eventually consistent (seconds); access keys of a new user work after a short delay.

### Open questions for the maintainer (do not block the dev)

- Task 6 needs you to create the restricted IAM user in the AWS console (the agent will not). ~~Which Kreis?~~ Answered 2026-12-05: Kreis Wiedenbrück, the Kreis that is actually edited by another person (the future second contributor), so this is that contributor's real user. Wiedenbrück is not yet defined in the local Gemeinde definitions (`kataster_metadata_kreise` has only `bochum`, `dortmund`), which does not matter for `publish-policy`/`publish-check` (format check only). Id confirmed 2026-12-05: `KATASTER_PATH/admin/kreise.xlsx`, sheet `Kreise`, row `minden | wiedenbrueck | Wiedenbrück`.
- ~~Does the PostGIS user `gis` have `CREATEDB`?~~ Checked read-only 2026-12-05: **no** (`rolcreatedb = false`, not superuser). Decided 2026-12-05: the maintainer creates the three `genmap_test_*` databases by hand (no `ALTER ROLE`); the harness only checks, compares and deletes rows in the copies. The dev agent must not work around this (no superuser credentials, no `.env` changes). Before Task 5.2 ask the maintainer whether the databases exist.

### Project Structure Notes

- New spec helpers live in `src/test/support/` (loaded by the mocha glob, harmless without `describe`).
- No new runtime dependency (`pg`, `dotenv` and the AWS SDK are already dependencies).

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 3.4] ACs; FR6, NFR3, NFR4, NFR5, NFR8.
- [Source: _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-2, #AD-4, #AD-5, #AD-10, #AD-11, #AD-15]
- [Source: _bmad-output/implementation-artifacts/3-3-shared-objects-are-written-with-conditional-writes.md] `S3_ENDPOINT`, S3Mock recipe, spec patterns.
- [Source: _bmad-output/implementation-artifacts/2-1-publishing-access-configured-only-through-env.md#Task 7.4] deferred failure cases.
- [Source: _bmad-output/implementation-artifacts/deferred-work.md] 2.1 Task 7.4, 2.2 multi-Kreis isolation, 2.5 ListBucket, 3.1 verify/restore policy.
- [Source: src/cli.ts `publish-check`, `publish-prepare`, `publish`; src/services/publish/contribution/contribution.ts; src/services/publish/merge/{dryRun,publishRun,tilejsonRun,tileMerge,clashRun}.ts; src/services/publish/store/{publishConfig,publishPolicy,accessProbe,accessCheck,s3Client}.ts; src/services/map/kataster/{tileLayers,tileQuery,gemeindeType}.ts; src/test/concurrentPublish.spec.cjs; src/test/support/publishFixtures.cjs]

### Project Context Reference

All rules of `_bmad-output/project-context.md` apply: path aliases and namespace imports in `src` (the `.cjs` specs use `require`/`import()` as the existing specs do), `consola` with German messages in service code, ESM only in `src`, `strictNullChecks` off (guard `null` yourself), no `database.close()` in handlers, parameterised SQL (identifiers that cannot be parameterised are validated against a strict pattern and quoted).

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5 (claude-sonnet-5-5)

### Debug Log References

- First gated run failed in `before`: the child `publish-prepare` crashed at module load with `ENOENT …\kataster\kulturarten.xlsx`. The story's assumption "only `admin/` is read at load time" is outdated: `kulturartenReader` (Taxen commits `094fab0`/`ae59577`) reads `kulturarten.xlsx`, and `flurbuchReader.searchForFiles` scans `flurbücher/` (throws on a missing folder; only file names, never opened by the publish commands). Fixed in the harness (not production): the temp `KATASTER_PATH` gets copies of `admin/` and `kulturarten.xlsx` and an empty `flurbücher/`.
- That failed run had already done the deletes, so the green run logged `gelöscht: 0 Zeilen …` (idempotent deletes confirmed).
- S3Mock printed once `@smithy/node-http-handler - [WARN] a request has exceeded the configured 30000 ms requestTimeout`; harmless, all assertions passed. Documented.

### Completion Notes List

- Task 1: shared endpoint helpers in `src/test/support/testEndpoint.cjs` (endpoint guard via `isAwsHost`/`readS3Endpoint`, bucket-name guard incl. the production bucket name, store via dist `s3Client.createS3Client`, ensure-bucket HeadBucket → create only on 404, empty the two prefixes, paginated listing, `key → {sha256, etag, lastModified}` snapshot). `concurrentPublish.spec.cjs` uses them; ran against S3Mock afterwards: 2 passing.
- Task 2: `src/test/support/twoDatabases.cjs`. There are no foreign keys on the `kataster_tile_*`/`kataster_metadata_*` tables (checked in `pg_constraint`), so the delete order is simply tile tables → `kataster_metadata_gemeinden` → `kataster_metadata_buergermeistereien`, in one transaction, refused for databases not named `genmap_test_*`. Table names come from dist `tileLayers.LAYERS` and are checked against `^[a-z_][a-z0-9_]*$`. The same-snapshot fingerprint (count + md5 of sorted row md5s) runs before the deletes. Disjointness and own-data checks run after.
- Task 3: `src/test/support/contributorRunner.cjs`. Each run is `spawn(process.execPath, [dist/cli.js, …])` with an env built from the parent minus `AWS_*`, `S3_*`, `SERVER_URL`, `OWNED_KREISE`, `TILE_CACHE_SECONDS`, `PG*`, `KATASTER_PATH`, `INPUT_SPATIALITE`, then the test values (dummy distribution `ETESTDUMMY0000`, `SERVER_URL=http://localhost/`). Cwd is a temp folder without `.env`, there is a 10-minute timeout, and on failure the last 40 lines are prefixed `[A]`/`[B]`/`[AB]`.
- Task 4: `src/test/twoContributors.spec.cjs`, gated on `S3_ENDPOINT` **and** `GENMAP_TWO_DB_TEST=1` (German skip reason). The three contributors prepare once, in parallel. Scenarios run in buckets `-ab`, `-a-b`, `-b-a`. Comparison is key for key by sha256, with per-layer feature diagnostics for tiles. The no-upload re-run compares sha256 + ETag + LastModified after a 1.1 s wait and checks the summary lines. The clash-check line is asserted (0 for the first publisher, ≥ 1 for the second). Every child is asserted to show the S3_ENDPOINT warning and the "Webseite wird nicht geprüft" line, and to never print "Auffrischung der Auslieferung ausgelöst". The border-tile test additionally asserts that the merged tile has exactly the union of both local contribution tiles' features, per layer.
- Task 5.1: `npm run create` green: 407 passing, 6 pending (the 4 new ones + the 2 of 3.3). The story's "388 passing" predates the Taxen commits.
- Task 5.2 (S3Mock, Podman 5.8.3, real data): 4 passing in 22 min (`publish-prepare` A/B/AB parallel 216 s; AB 221 s; A→B incl. re-run 424 s; B→A incl. re-run 447 s). Each bucket has 4383 objects (4380 tiles + tilejson + 2 manifests); A→B and B→A are byte-identical to AB. The re-publish uploaded nothing in either order. The clash check of the second publisher read 1 other manifest, no conflicts (first real two-Kreis run of 3.2). Border tile `16/34101/21797` (38 shared tiles): Gemeinden dortmund `dortmund, luetgendortmund`, bochum `somborn`; admin `kreis:dortmund`, `kreis:bochum`, `buergermeisterei:luetgendortmund`, `buergermeisterei:witten`, `gemeinde:luetgendortmund`, `gemeinde:somborn`. **No production bug found** (AD-2/4/5/15 hold for real data). Container removed afterwards.
- Task 5.3: Proved the test can fail. Temporarily (spec edit reverted, file restored from a backup) one dortmund row in `genmap_test_a.kataster_tile_strassen` was renamed (`rid 1`, `Am Sunderholze` → `Am Sunderholze X`) after the snapshot check. Run `AB` + `A then B`: failed with "21 Objekte unterscheiden sich …", listing `manifests/dortmund/manifest.json` and tiles from z10 to z16, each with `kataster_strassen_1826: … 1 nur im Vergleich, 1 nur im Ergebnis` and both signatures. Row restored. The `_ab` vs `_a` fingerprint for dortmund matches again (checked).
- Task 5.4: deferred 2.2 "Multi-Kreis isolation not verified against real data" marked RESOLVED in `deferred-work.md`.
- **Task 6 NOT done** (restricted IAM user against real AWS): the maintainer decided on 2026-12-05 "not now, finish story". Nothing was run against AWS. The material from 6.1 is prepared outside the repo (scratchpad `iam/`: `policy-base.json` from `publish-policy wiedenbrueck` plus the three variants c1–c3; `<ACCOUNT_ID>` still a placeholder). The procedure is documented (7.2). Deferred items 2.1 Task 7.4, 2.5 ListBucket and 3.1 verify/restore stay open; AC 4 is unverified.
- Task 6 update 2026-12-07: the maintainer created the restricted user for Kreis Wiedenbrück with the base policy and ran `publish-check --kreis wiedenbrueck` from a scratch folder with a scratch `.env` (own run, pasted output): all five checks ✔, "Alles in Ordnung: Veröffentlichen ist möglich." This is the first success case with a restricted user (key `AKIA…MGZE`, region eu-west-1). The failure cases (wrong key id, wrong secret, c1–c3) were **not run**: the maintainer judged the manual effort (swapping the inline policy five times) too high for testing messages that unit tests (`accessCheck.spec.cjs`) already cover. Not verified against real AWS: the German messages for the failure cases, that no probe object/invalidation appears (6.3), `publish-verify` and `publish dortmund --dry-run` with the restricted user (6.4). Task 6 stays unticked, deferred items 2.1 Task 7.4, 2.5 ListBucket and 3.1 verify/restore stay open. The user is the colleague's real user: the base policy is attached (no variant was ever applied); rotating the key before handing it over was not discussed yet.
- Task 7: new `docs/zwei-mitwirkende-test.md` (German), new section "Einen eingeschränkten Zugang prüfen" in `docs/publishing-access.md` "Für den Betreuer", and the 3.3 sentence replaced by a link. The measured duration (~22 min) replaces the story's estimate of 6–8 min.
- No production code changed, no version bump (0.3.0).

### File List

- src/test/support/testEndpoint.cjs (new)
- src/test/support/twoDatabases.cjs (new)
- src/test/support/contributorRunner.cjs (new)
- src/test/twoContributors.spec.cjs (new)
- src/test/concurrentPublish.spec.cjs (modified: uses the shared endpoint helpers)
- docs/zwei-mitwirkende-test.md (new)
- docs/publishing-access.md (modified)
- _bmad-output/implementation-artifacts/deferred-work.md (modified)
- _bmad-output/implementation-artifacts/sprint-status.yaml (modified)
- _bmad-output/implementation-artifacts/3-4-two-contributors-two-databases-one-tileset.md (modified)

## Change Log

- 2026-12-05: Story created.
- 2026-12-05: Maintainer: the restricted IAM user of Task 6 is for Kreis Wiedenbrück (`wiedenbrueck`).
- 2026-12-05: Maintainer: the `genmap_test_*` databases are created by hand (`gis` has no `CREATEDB`); harness no longer creates or drops databases, adds a same-snapshot check. Id `wiedenbrueck` confirmed in `admin/kreise.xlsx`.
- 2026-12-05: Implemented harness, gated spec and docs; ran green against S3Mock with real data (Tasks 1–5, 7). Task 6 (restricted IAM user against AWS) postponed by the maintainer. Status → review.

### Review Findings

Code review 2026-12-07 (all patches applied the same day) (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 0 open decision-needed (3 resolved), 21 patch, 3 defer, 14 dismissed.

- [x] [Review][Decision→Defer] AC 4 / Task 6 (restricted IAM user, failure cases) postponed — resolved: story may be marked `done`, AC 4 carried into deferred work (maintainer, 2026-12-07).
- [x] [Review][Patch] Test keys always: the harness must never pick up `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` from the environment; use fixed test/test (or `S3_TEST_*` if set) for the test endpoint and children. Production keys stay in the env untouched [src/test/support/testEndpoint.cjs testCredentials, concurrentPublish.spec.cjs, contributorRunner.cjs buildEnv] (decision resolved by maintainer, 2026-12-07)
- [x] [Review][Patch] Child output is decoded per chunk, so a split umlaut becomes U+FFFD and flips German-text assertions — use `setEncoding('utf8')`; report `signal` instead of "Exit-Code null" [src/test/support/contributorRunner.cjs:95]
- [x] [Review][Patch] Failed `before` leaves running children and locked temp dirs — use `Promise.allSettled`, track live children and kill them in `after`, `rmSync` with retries inside try/catch [src/test/twoContributors.spec.cjs before/after, contributorRunner.cjs]
- [x] [Review][Patch] `prepareRoot` leaks its temp dir when the copy throws, and `after` can throw on a half-built contributor — clean up on failure, check `admin/` and `kulturarten.xlsx` exist with a German message [contributorRunner.cjs prepareRoot]
- [x] [Review][Patch] Row-isolation check is tautological: it counts with the same predicate that deleted — add an independent check (remaining rows per table equal own-Kreis rows, or distinct Kreis/Gemeinde values are only the own Kreis) [src/test/twoContributors.spec.cjs before, twoDatabases.cjs]
- [x] [Review][Patch] Only `kataster_tile_areas.count` is read; a renamed table throws TypeError, other layers can be empty unnoticed — report per table [twoContributors.spec.cjs before]
- [x] [Review][Patch] Border-tile pick (highest zoom shared tile) can be shared only through admin features and fail falsely — take the first shared tile where both Kreise contribute Gemeinde features [twoContributors.spec.cjs border test]
- [x] [Review][Patch] Border-tile admin assertion is silently skipped; null owners are ignored — log or assert that the admin branch ran, fail on null owner [twoContributors.spec.cjs border test]
- [x] [Review][Patch] `local()` reads `out_kreise/<kreis>/z/x/y.pbf` without an existence check — raw ENOENT after ~20 minutes; give a clear message or read before `publish` mutates it [twoContributors.spec.cjs border test]
- [x] [Review][Patch] `snapshots.ab` is set before test 1's assertions pass, so a failed test 1 leaves a wrong baseline for tests 2–4 — set it only after test 1 passes [twoContributors.spec.cjs]
- [x] [Review][Patch] `compareWith` diagnosis can throw on a corrupt tile and hide the real diff; `featureDifferences` is O(n²) and misleading for duplicate counts — wrap decode in try/catch, use count maps [twoContributors.spec.cjs]
- [x] [Review][Patch] Id-conflict assertion is `>= 1` although docs say exactly 1, and `null` gives an unclear failure — assert equal to 1 with an explicit message [twoContributors.spec.cjs]
- [x] [Review][Patch] AC 15 order: `ensureBucket` (creates buckets) runs before `requireDatabases` — check the databases first [twoContributors.spec.cjs:206-215]
- [x] [Review][Patch] `deleteKreis`/fingerprint: unknown `scope` falls into the Gemeinde branch; no `lock_timeout`; a failing `ROLLBACK` masks the original error; pg Client has no `error` listener and a failed `connect()` is not ended [twoDatabases.cjs]
- [x] [Review][Patch] `.env` handling: empty `PGPASSWORD` (trust auth) is rejected, `PGPORT` not validated [twoDatabases.cjs connectionConfig]
- [x] [Review][Patch] Child env isolation: also drop other `PG*` variables and `NODE_OPTIONS`; fail with "npm run build" if `dist/cli.js` is older than `src/**/*.ts` [contributorRunner.cjs]
- [x] [Review][Patch] `checkTestBuckets`: compare the production name case-insensitively, validate the bucket-name pattern and length incl. the `-a`/`-b` suffix, `e && e.name` in `ensureBucket` [testEndpoint.cjs]
- [x] [Review][Patch] `concurrentPublish.spec.cjs` was converted from LF to CRLF (whole file shows as rewritten) — restore LF; also mention the `'test'` credential fallback in the Change Log [src/test/concurrentPublish.spec.cjs]
- [x] [Review][Patch] Docs: `publishing-access.md` states expected messages for cases (a)/(b) that never ran — mark them "expected, not yet observed"; update the stale "Nur teilweise verifiziert" bullet with the 2026-12-07 success case; PowerShell 5.1 `>` writes a BOM/UTF-16 policy file; `DROP DATABASE … WITH (FORCE)` needs PostgreSQL 13+; `CREATE DATABASE … TEMPLATE pdo` hard-codes `pdo`; pin the `s3mock` image tag; story AC 9 / Dev Notes still say `admin/` only [docs/*.md, story file]
- [x] [Review][Defer] Snapshot and `emptyPrefixes` read and delete ~4400 objects one by one (`DeleteObjects` in batches, bounded parallel reads would shorten the 22-minute run) [src/test/support/testEndpoint.cjs] — deferred, performance only
- [x] [Review][Defer] CloudFront "no invalidation" assertion is indirect (log text only, not a client call) [twoContributors.spec.cjs checkNoProduction] — deferred, matches the AC wording
- 2026-12-07: Code review: 21 patches applied (fixed test keys, child cleanup, UTF-8 decoding, independent row-isolation check, border-tile selection, docs, LF endings of `concurrentPublish.spec.cjs`); AC 4 / Task 6 carried into deferred work. Status → done.
