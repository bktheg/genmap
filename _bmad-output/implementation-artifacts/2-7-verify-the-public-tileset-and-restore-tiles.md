---
baseline_commit: 7b1fb8f
---

# Story 2.7: Verify the public tileset and restore tiles

Status: done

## Story

As the maintainer,
I want a consistency check of the whole public tileset and a way to put backed-up tiles back,
so that a damaged tile is found early and repaired quickly.

## Acceptance Criteria

1. **`genmap publish-verify` reports, changes nothing.** **Given** `genmap publish-verify`, **when** it runs, **then** it reads all public tiles (`tilesets/kataster1826/z/x/y.pbf`) and all manifests (`manifests/*/manifest.json`) and reports in German: (a) tiles that do not decode, (b) unknown layers, (c) `fid` duplicates, (d) features whose `gemeinde` (all layers except admin) or admin id (`type:id`, admin layer) belongs to no Kreis manifest, (e) features owned by two manifests, (f) tiles listed in a manifest but missing in the public tileset, and the reverse (public tile that no manifest lists), **and** it writes nothing (no PUT, no DELETE, no invalidation, no local file) and exits non-zero (`process.exitCode = 1`) if any problem was found, `0` if none.
2. **`publish-restore <run> [--dry-run]`.** **Given** a backup folder `KATASTER_PATH/out_backup/<run>` (written by Story 2.4, with `run.json`), **when** `genmap publish-restore <run> [--dry-run]` runs, **then** each backed-up tile is written back **only if the public tile still equals what that run wrote** (SHA-256 of the stored bytes equals `after` in `run.json`); otherwise it is listed and skipped, unless `--force`; **and** tiles that did not exist before that run (`before: null`) are deleted (same rule: only if they still equal `after`, unless `--force`).
3. **Conditional writes, prints what it did.** **Given** a restore, **when** it writes or deletes, **then** every write uses a conditional write (`IfMatch` with the ETag that was just read; `IfNoneMatch: '*'` when the tile is missing and is to be recreated), a lost race (412) is reported and the tile is skipped (not blindly retried), every written/deleted tile is verified afterwards by its SHA-256, **and** the command prints in German what it did: restored, deleted, already in the target state, skipped (with the reason), failed — and a closing line that tells the maintainer to re-publish (see AC 8).

Derived from the epic text and the existing system (the dev owns these, they are part of "working end to end"):

4. **Read-only guarantee, testable.** `publish-verify` and the dry run of `publish-restore` must call no S3 write command. The code of the check lives in `merge/` and gets its S3 access only through functions in `store/` that are read-only (list/get); a spec asserts that the new `merge/` check modules import no `Put*`/`Delete*`/`CreateInvalidation` command (the `merge` imports spec `mergeImports.spec.cjs` stays green, AD-3).
5. **Verify logic is pure and unit-tested.** The decision "what is wrong" is a pure function over decoded tiles + parsed manifests (+ the list of public tile names), without any S3 or fs access, in a `.cjs`-loadable file (no `#` imports, like `tileMerge.ts`/`tilejsonPlan.ts`). The I/O wrapper only lists, reads, decodes and feeds it.
6. **Output is bounded and stable.** Problems are grouped by kind, each group lists at most 20 entries (`… und N weitere`), sorted by tile order (`manifestDiff.byTile`) then by code unit, so two runs on the same store state print the same text. A summary line gives counts per kind. The success line is explicit ("Keine Probleme gefunden: N Kacheln, M Kreise geprüft.").
7. **Unreadable store state is not "no problem".** A 403/network error while listing or reading a tile aborts the verify with a German error naming the key (never counted as "tile missing"). Zero manifests found → the verify says so and exits non-zero (an empty bucket has nothing to verify; do not report "all fine"). A manifest that fails `parseManifest` is a problem of the verify run, listed by key, and the verify continues with the remaining manifests (its Kreis is then unknown for (d)/(e): say that the result of (d) is incomplete).
8. **Restore tells what it does not repair.** The manifests in the public bucket are **not** touched by `publish-restore` (not in the epic text; chosen so a restore can never make manifests lie in a new way). Consequence the command must print at the end: the manifests of the affected Kreise still hold the hashes of the run that was reverted, so a plain `genmap publish <kreis>` sees "unchanged" for those tiles and does not re-merge them; the maintainer has to prepare and publish the Kreis again (`publish-prepare`, then `publish`) after fixing the cause. The output names the Kreise from `run.json` (`kreise`).
9. **Safe by default, `--force` is narrow.** Without `--yes` and not `--dry-run`, `publish-restore` prints the plan (counts + lists) and asks once ("Diese Kacheln jetzt zurückschreiben?", default no); non-interactive without `--yes` aborts before any write (same rule and message as `publish`). `--force` only lifts the "public tile still equals what the run wrote" rule (AC 2); it never lifts the conditional write, never touches tiles that are not in `run.json`, and the plan output marks forced tiles ("überschrieben, obwohl seit dem Lauf verändert").
10. **Run folder validation.** The `<run>` argument is a folder name under `out_backup/` (pattern `^[0-9]{8}-[0-9]{6}(-[0-9]+)?$`, as produced by `publishRun.runName` + `createRunFolder`); anything else (path separators, `..`) is rejected with a German message before the file system is touched. A missing folder, a missing/invalid `run.json`, or a backup file that is missing for a tile with `before != null` aborts the whole restore **before anything is written** (all problems listed), because a partial restore of a damaged backup is worse than none.
11. **Docs and permissions.** `docs/publishing-access.md` gets the two commands (what they check/do, `--force`, the manifest hint of AC 8) and notes that `publish-restore` needs `s3:DeleteObject` on `tilesets/kataster1826/*` (the deletion of tiles that did not exist before) in addition to the write permission, and that `publish-verify` needs `s3:ListBucket` with prefix `tilesets/kataster1826/` (already allowed by the policy in the doc). `genmap publish-check` is **not** extended (it cannot probe delete without deleting; already stated in the doc).

## Tasks / Subtasks

- [x] Task 1: Object listing and run.json reading (AC: 1, 2, 7, 10)
  - [x] 1.1 `store/tileStore.ts` (or a new `store/tileListing.ts`): `listPublicTiles(store):Promise<string[]>` — `ListObjectsV2` with `Prefix: objectKeys.TILESET_PREFIX`, follow `IsTruncated`/`NextContinuationToken`, map `tilesets/kataster1826/z/x/y.pbf` → `z/x/y`, skip `tilejson.json` and anything not matching `^\d+/\d+/\d+\.pbf$` (collect those as "unerwartete Objekte" for the report, do not fail), sorted by `manifestDiff.byTile`. Errors → `accessCheck.describeReadFailure(prefix, e)` (German, names the prefix).
  - [x] 1.2 `objectKeys.ts`: add `tileNameFromKey(key):string|null` (inverse of `tileKey`; pure, in `objectKeys.spec.cjs`).
  - [x] 1.3 `merge/restorePlan.ts` (new, import-free): `parseRunInfo(text, source)` → `{ run, kreise, tiles:{[tile]:{before:string|null, after:string|null}} }`, validated like `parseManifest` (object, `run` string, `kreise` string[], tile names `^\d+/\d+/\d+$`, `before`/`after` null or 64-hex). German errors naming the file.
- [x] Task 2: Pure verify logic (AC: 1, 5, 6)
  - [x] 2.1 `merge/verifyPlan.ts` (new, import-free except `import type`): functions
    - `ownerIndex(manifests:{kreis,manifest}[])` → `{ gemeindeOwners:Map<string,string[]>, adminOwners:Map<string,string[]> }` (admin key = `type:id`, same format as `tileMerge.adminOwnerKey`; do not import `tileMerge` if that breaks `.cjs` loading — it does not, `tileMerge.ts` only has type imports; reuse `KNOWN_LAYERS`, `AREAS_LAYER`, `ADMIN_LAYER`, `adminOwnerKey`, `featureOwner`-style logic from it rather than re-implementing; add `ownerOf(layer, feature)` to `tileMerge.ts` if a shared helper is cleaner than a second copy of `isOwned`).
    - `verifyTile(tile, decoded, index, listedBy:string[])` → problems of one tile: unknown layer (b), duplicate `fid` in `kataster_areas_1826v2` (c; same rule as `checkMerged`, message lists up to 10 ids), feature with owner id in no manifest (d), feature owner id in ≥2 manifests (e), tile not listed by any manifest (f, reverse), feature whose owning Kreis does not list this tile in its manifest (f variant: report as "Objekte von Kreis X in Kachel T, die das Manifest von X nicht aufführt").
    - `verifyTileSet(listedTiles, manifests)` → (f) forward: tiles in a manifest but not in `listedTiles`, per Kreis.
    - `formatReport(problems, counts)` → German lines per AC 6.
  - [x] 2.2 Decide and document in code comments what "owned by two manifests" means exactly: the **same Gemeinde id (or admin key) appears in the `gemeinden`/`adminIds` of two manifests** (a data-level problem, reported once per id, independent of tiles) — report it per id, not per feature, so one wrong manifest does not print 50 000 lines. Same for (d): report per tile the distinct unknown ids (not per feature), with feature counts.
- [x] Task 3: Verify run (AC: 1, 4, 7)
  - [x] 3.1 `merge/verifyRun.ts` (new; imports only `store/*`, `merge/*`, `#utils/concurrency`, `#utils/tileBytes`): `verifyPublic(store, { onProgress? })` → `{ problems:VerifyProblem[], tiles:number, kreise:number }`. Steps: `listRemoteManifests` (reuse from `manifestStore`; it already warns and skips folders without a manifest), `listPublicTiles`, then read/decode each tile with `forEachLimit(…, 8, …)` (`readPublicTile` + `gunzipTile` + `decodeTile`; a decode/gunzip failure is problem (a) for that tile, not an abort; a read error **is** an abort, AC 7). Progress line every 500 tiles via `consola.info` (copy the `progress` helper pattern of `publishRun.ts`; ~4400 tiles for dortmund).
  - [x] 3.2 Do **not** hold all decoded tiles in memory: verify each tile right after decoding and keep only the small per-tile result plus the global `fid` bookkeeping if any is needed (the `fid` rule is per tile, as in `checkMerged`; no cross-tile uniqueness, an area cut across tiles legitimately carries the same `fid` in each tile, AD-13).
  - [x] 3.3 Tile size: report tiles above `TILE_MAX_BYTES` as a problem and above `TILE_WARN_BYTES` as a warning line (not a failure), using `tileBytes.classifyTileSize` (AD-12). Not in the epic text, cheap, and the website needs it.
- [x] Task 4: Restore run (AC: 2, 3, 8, 9, 10)
  - [x] 4.1 `merge/restorePlan.ts`: pure `planRestore(runInfo, current:{[tile]:{sha256:string|null}}, backups:{[tile]:boolean}, force:boolean)` → per tile one of `restore` | `delete` | `already` (public tile already equals the pre-run state: `before` hash equals current, or `before === null` and the tile is missing) | `skip-changed` (current ≠ `after`, no `--force`) | `error-no-backup` (before ≠ null and no backup file). `after === null` (the run deleted the tile): current must be missing (`after` rule) else `skip-changed`; restore recreates with `IfNoneMatch: '*'`.
  - [x] 4.2 `merge/restoreRun.ts` (new): `restoreRun(store, { runDir, force, dryRun, confirm })`. Order: read+validate `run.json` → check backup files exist (read them, check `sha256Of(file) === before` for each: a backup that no longer matches `before` aborts, it was altered) → read the current state of every tile in `run.json` (`readPublicTile`, bounded concurrency, missing = null) → `planRestore` → print plan → (dry run: stop) → `confirm` → apply with `forEachLimit` 8. Apply: `writePublicTile(store, tile, backupBytes, before, currentEtag-or-null, cacheSeconds)` for restore, `deletePublicTile(store, tile, etag)` for delete; `'conflict'` → report "zwischenzeitlich verändert, übersprungen" and continue (no retry: someone else is publishing, the maintainer decides); then `verifyWritten` for each written tile (`expected = before` hash for restore, `null` for delete). Return counts + lists; `process.exitCode = 1` if any `conflict`, `error`, `skip-changed` (without `--force`) or verification mismatch remains, `0` otherwise.
  - [x] 4.3 Tile bytes written back are the **backup bytes unchanged** (they are the exact gzip bytes of the former public object); `Cache-Control` as for every tile (`publishConfig.readTileCacheSeconds(process.env)`), `Metadata.sha256` = `before`. Content-Type/Encoding come from `writePublicTile`.
  - [x] 4.4 Does not touch `run.json`, the backup folder, manifests or the tilejson. Restore never deletes backup files (the maintainer deletes the folder, AD-15).
- [x] Task 5: CLI wiring (AC: 1, 2, 8, 9, 10)
  - [x] 5.1 `src/cli.ts`: `.command('publish-verify', …)` and `.command('publish-restore <run>', …, options: --dry-run, --force, --yes)`, same skeleton as `publish`: `setLogLevel`, `warnAboutOverriddenVariables()`, `s3Client.getStore()`, `try/finally destroyStore()`, outer catch → `consola.error` + `process.exitCode = 1`, never `process.exit()`, no `database` import. Registered command descriptions in German like the neighbours. Resolve the run folder as `path.join(publishRun.defaultBackupRoot(), run)` after validating the name (AC 10).
  - [x] 5.2 Non-interactive without `--yes` and not `--dry-run` → abort before any write (reuse the `confirmWith` pattern of `publish`; it is a closure inside the `publish` handler: extract it to a small shared helper in `cli.ts` rather than copying the TTY text a third time).
- [x] Task 6: Tests (AC: 4, 5, 6, 9, 10)
  - [x] 6.1 `src/test/verifyPlan.spec.cjs` (pure): ok tile (no problem); unknown layer; `fid` duplicate (and same `fid` in two different tiles is **not** a problem); feature with a Gemeinde in no manifest; admin feature with unknown `type:id`; same id in two manifests (reported once per id); tile in manifest but not listed; listed tile in no manifest; feature of Kreis X in a tile X's manifest does not list; Gemeinde `"5"` vs number `5` (`String(props.gemeinde)` as in `isOwned`); report formatting: grouping, 20-entry cap with `… und N weitere`, stable order, counts, success line, German text.
  - [x] 6.2 `src/test/restorePlan.spec.cjs` (pure): `parseRunInfo` valid/invalid (missing `tiles`, bad hash, bad tile name, `before`/`after` both null), `planRestore` for every outcome incl. `--force`, `before: null` (delete), `after: null` (recreate), tile already restored, missing backup, run-name validation helper (`validRunName`: accepts `20261129-101500`, `20261129-101500-2`; rejects `../x`, `a/b`, empty, `20261129-1015`).
  - [x] 6.3 `objectKeys.spec.cjs`: `tileNameFromKey` round trip with `tileKey`; rejects `tilejson.json`, `tilesets/kataster1826/1/2.pbf`, other prefixes.
  - [x] 6.4 Extend `mergeImports.spec.cjs`-style check (new case in a new spec or the same file): the new `merge/verify*.ts`/`restore*.ts` files import no `Put*`/`Delete*`/`CreateInvalidation` S3 command and no `database`/`#kataster` module (AD-3). The deletes/puts happen only in `store/tileStore.ts` (already there), called from `restoreRun.ts`.
  - [x] 6.5 `npm run create` (build + all specs) green.
- [x] Task 7: Throw-away end-to-end check (not committed) — **read-only part against production is fine, writes need the maintainer's approval** (memory: live website). (AC: 1–3)
  - [x] 7.1 `publish-verify` against the real bucket (read-only: List/Get). Expect the 4364 dortmund tiles from 2.4 and no problems; if it reports problems, they are findings of this story: investigate, do not "fix" the check to be silent. Record counts and runtime (4400 GETs; if slower than a few minutes raise the concurrency, keep the S3 SlowDown risk in mind, see deferred 2.4).
  - [x] 7.2 Negative tests of the pure logic on the real data **without writing**: feed a decoded real tile plus a manifest set with the Kreis removed (→ (d)), and a duplicated manifest (→ (e)), in the throw-away script.
  - [x] 7.3 `publish-restore <existing run> --dry-run` against the real backup folder from 2.4 (read-only): expect "already"/"skip-changed" per tile depending on what happened since, never an error for a valid run. Check the output text.
  - [x] 7.4 **Ask the maintainer** before any real restore. Suggested safe write test on one tile with the maintainer's consent: pick one tile of a run, `publish-restore <run> --force`-free flow only works if the public tile still equals `after`; after 2.4/2.6 the maintainer's real run on production is the only run, restoring it would delete all 4364 tiles (they did not exist before) — **do not do that**. Instead test the write path against a scratch prefix is not possible (prefix is fixed in `objectKeys`); so the real write path is verified only with a mock `Store` (a small object implementing `s3.send` for the five S3 commands used, in the throw-away script) covering: restore, delete, conflict (412), verification mismatch. Say so in the completion notes.
- [x] Task 8: Docs (AC: 11)
  - [x] 8.1 `docs/publishing-access.md`: section for `publish-verify` / `publish-restore` in the style of the existing "Was `publish` am Ende meldet" table (message → meaning → what to do), the `s3:DeleteObject` note, the manifest hint, `--force`.
  - [x] 8.2 Bump `package.json` minor version only if a file format changed (it does not: no format change, no bump). Do not touch `docs/out_metadata-file-formats.md`.

### Review Findings

- [x] [Review][Patch] Stray non-tile objects (e.g. `.visibility-test.json`) are reported as a note only: no problem, no exit 1 (decision 1a, Task 1.1) [src/services/publish/merge/verifyRun.ts, src/cli.ts]
- [x] [Review][Patch] Broken manifest: suppress derived `unlistedTile`/`unknownOwner` findings and state that (d), (e) and (f) are incomplete (decision 2a) [src/services/publish/merge/verifyPlan.ts, verifyRun.ts]
- [x] [Review][Patch] `--dry-run` (or nothing to write) with `skip-changed` tiles prints "Nicht alle Kacheln konnten zurückgeschrieben werden" and sets exit code 1; `problems` should only reflect failed tiles [src/services/publish/merge/restoreRun.ts:645, src/cli.ts:105]
- [x] [Review][Patch] Size warnings are neither capped at 20 nor sorted by tile order (AC 6) [src/services/publish/merge/verifyRun.ts, src/cli.ts]
- [x] [Review][Patch] `confirmWrite` says "nichts veröffentlicht" and restore duplicates the non-TTY check with a different text; share one helper (Task 5.2) [src/cli.ts:134]
- [x] [Review][Patch] Closing re-publish hint / skip reasons are missing when nothing was executed, and the hint is not the last line (AC 3, AC 8) [src/services/publish/merge/restoreRun.ts, src/cli.ts]
- [x] [Review][Patch] `ownerOf` throws on null/undefined `properties` and turns `gemeinde: null` into "null"; the verify aborts instead of recording a problem [src/services/publish/merge/tileMerge.ts:62]
- [x] [Review][Patch] Verify reports "Keine Probleme gefunden: 0 Kacheln" (exit 0) when zero tiles were listed/read; treat an empty tileset as a problem like zero manifests (AC 7) [src/services/publish/merge/verifyRun.ts]
- [x] [Review][Patch] `run.json` `run` field is not checked against the `<run>` folder name [src/services/publish/merge/restorePlan.ts:423, restoreRun.ts]
- [x] [Review][Patch] `error-no-backup` plan action is dropped silently (neither in work nor outcome, no plan line); count it as failed [src/services/publish/merge/restoreRun.ts:640, restorePlan.ts]
- [x] [Review][Patch] `tileNameFromKey` accepts non-canonical names (`014/001/002.pbf`) that do not round-trip through `tileKey` [src/services/publish/store/objectKeys.ts]
- [x] [Review][Patch] Unknown layers are still owner-checked, producing extra `unknownOwner` noise [src/services/publish/merge/verifyPlan.ts:819]
- [x] [Review][Patch] `store/tileStore.ts` imports `merge/manifestDiff` (inverted layering); sort in `verifyRun` instead [src/services/publish/store/tileStore.ts:5]
- [x] [Review][Patch] Kreis folder without `manifest.json` is only warned about; count it as broken so `ownersIncomplete` is raised [src/services/publish/store/manifestStore.ts:214]
- [x] [Review][Patch] Docs: `publish-verify` also lists `manifests/` (delimiter); state the ListBucket prefix needed [docs/publishing-access.md]

## Dev Notes

### Scope boundary (what this story does NOT do)

- No change to the merge, `publishRun`, the contribution format, the manifests, the tilejson or the metadata publication. `run.json` and the backup layout are **read** as written by Story 2.4 and must not be changed in format (a format change would break restores of existing runs; if something is missing, ask).
- No repair by re-merging (`publish --force` full comparison is a later option, Deferred in the architecture), no automatic fix of anything `publish-verify` finds, no restoring of manifests, tilejson or metadata files, no CloudFront invalidation (tiles carry `max-age` and are not invalidated, AC 4 of 2.6; after a restore the edge may serve the old tile up to `TILE_CACHE_SECONDS`: say so in the final restore line).
- No ownership warning (3.1), no id-clash detection between Kreise before publishing (3.2; `publish-verify` only *reports* an id that sits in two manifests), no conditional-write proof with two contributors (3.3/3.4), no extension of `publish-check`.

### Current state of the files you touch (read before editing)

- `src/cli.ts`: `publish-check`, `publish-prepare`, `publish [kreise]` (lines ≈ 140–330). The `publish` handler holds the `confirmWith(question)` closure and the TTY/`--yes` rule ("Keine interaktive Eingabe möglich. Mit --yes wird ohne Rückfrage geschrieben. Es wurde nichts veröffentlicht."). New commands follow the same skeleton (`setLogLevel(argv.verbose)`, `warnAboutOverriddenVariables()`, `s3Client.getStore()`, `finally { s3Client.destroyStore() }`, errors via `consola.error` + `process.exitCode = 1`). Preserve everything of the existing commands.
- `src/services/publish/store/tileStore.ts`: `readPublicTile` (bytes, etag, sha256; `null` if missing; 403 → German error, never "missing"), `writePublicTile(store, tile, bytes, sha256, etag|null, cacheSeconds)` → `'written'|'conflict'`, `deletePublicTile(store, tile, etag)`, `verifyWritten(store, tile, expectedSha256|null)`, `sha256Of`. **Reuse these; do not write a second S3 access path.** Hash = SHA-256 of the **stored (gzip) bytes**.
- `src/services/publish/store/manifestStore.ts`: `listRemoteManifests(store)` (sorted by Kreis id, folders without manifest skipped with a warning; **a manifest that does not parse throws** — for the verify, catch per Kreis or add a tolerant variant that returns the parse error per Kreis, AC 7), `readRemoteManifest`.
- `src/services/publish/merge/publishRun.ts`: exports `BACKUP_FOLDER = 'out_backup'`, `RUN_FILE = 'run.json'`, `defaultBackupRoot()`, `runName(now)`; `RunInfo` is **not exported** (`{ run, kreise, tiles:{[tile]:{before,after}} }`; written with 4-space JSON, tiles sorted by `byTile`). The backup file of a tile is `<runDir>/z/x/y.pbf` and exists **only** for tiles that existed before (`before != null`); for created tiles there is none (`removeBackup`). `run.json` lists **only tiles that were really written** (finally block), so a restore never touches tiles of an aborted run that were not written — but a tile that was written and then overwritten by a *later* run is covered by that later run's own folder, not this one.
- `src/services/publish/merge/tileMerge.ts`: `KNOWN_LAYERS`, `AREAS_LAYER`, `ADMIN_LAYER`, `adminOwnerKey(type, id)` (`"type:id"`), `isOwned`, `checkMerged` (its `fid` duplicate rule and message are the model for (c)). Import-free except types.
- `src/services/publish/merge/tileCodec.ts`: `gunzipTile`, `decodeTile` (a tile with an unknown/odd layer still decodes; names are the keys of `tile.layers`).
- `src/services/publish/contribution/contributionManifest.ts`: `ContributionManifest { manifestVersion, kreis, genmapVersion, gemeinden:{id,fidPrefix}[], adminIds:string[], bbox, tiles:{[z/x/y]:sha256} }`. `adminIds` entries are `"type:id"` keys (`adminKey`). A Kreis owns the tiles listed in `tiles`.
- `src/services/publish/store/objectKeys.ts`: `TILESET_PREFIX`, `tileKey(tile)` — add the inverse here only.
- `docs/publishing-access.md`: policy JSON and message tables (Story 2.5/2.6 additions) — extend, keep the style (German, "Was bedeutet das / Was tun").

### Design decisions already taken (do not re-open)

- **Verify reads every public tile** (epic text) instead of sampling or using ETags only; ~4400 objects today. It is a maintainer tool, not part of `publish`. Per-tile verification, no cross-tile `fid` rule (AD-13: a cut polygon carries the same `fid` in each tile; `checkMerged` also checks per tile).
- **Ownership comes from the manifests only** (AD-2/AD-15): the Gemeinde ids and `type:id` admin keys of all manifests are the index. A feature whose owner is in no manifest is a problem ((d)); an id in two manifests is a problem ((e)). The layer rule is the one of `isOwned`: `gemeinde` for all layers except admin, `type:id` for the admin layer.
- **Restore conditions are decided by hash, not by time**: "public tile still equals what that run wrote" = `sha256(stored bytes) == after` of `run.json`. A tile that equals `before` already is in the target state (idempotent: running restore twice is safe and the second run says "bereits im Zustand vor dem Lauf").
- **Restore never retries a 412**: it means someone published meanwhile; the maintainer must look. It continues with the other tiles and reports the skipped ones (non-zero exit).
- **Manifests are not restored** (AC 8). Rationale: the manifests only describe the contribution of a Kreis, not the public tile; after a restore they are "ahead" of the tiles, which is exactly what makes `publish` skip. The hint tells the maintainer what to do. If the maintainer later wants `publish-restore` to also reset manifests, that is a separate decision.
- **German user messages, English identifiers**, `consola` levels per project context; `console.log` forbidden, the report lines go through `consola.log` as in the other commands.

### Pitfalls

- `lib` is `es2017`: no `Object.fromEntries`, `flat`, `replaceAll`, `Array.prototype.at`. `strictNullChecks` off, `noImplicitReturns` on. Path aliases only (`#services/…`, `#utils/…`), namespace imports, no `../`. 4-space indent, no semicolons in `publish/` (except `contributionManifest.ts`). `process.exitCode`, never `process.exit()`.
- `.cjs` specs cannot load modules that contain `#` imports (`ERR_MODULE_NOT_FOUND`): `verifyPlan.ts` and `restorePlan.ts` must have only `import type` lines (type-only imports are erased) — look at how `tileMerge.ts` does it. `tileStore.ts`, `manifestStore.ts`, `verifyRun.ts`, `restoreRun.ts` are covered by the throw-away script, not by specs (known gap, deferred since 2.4/2.6).
- `mergeImports.spec.cjs` forbids `database`, `#kataster`, `publish/contribution/contribution'`, `tileExporter`, `gemeindeType` in **every** `merge/*.ts` import line. `defaultBackupRoot()` lives in `publishRun.ts` (merge/): fine to import there. Do **not** import `tileLayers` for the layer list; use `KNOWN_LAYERS` (a spec already pins both against each other).
- `ListObjectsV2` returns at most 1000 keys per call: the tileset has thousands — follow `NextContinuationToken`. Without `s3:ListBucket` the list fails with 403 (the policy grants it for `tilesets/kataster1826/*`, check the exact `s3:prefix` condition: the existing doc condition uses `tilesets/kataster1826/*`, so `Prefix: 'tilesets/kataster1826/'` satisfies it).
- A missing public tile in `readPublicTile` is `null` only for a real "no such key"; a 403 is an error with the key named (without `ListBucket` S3 returns 403 for missing keys, see 2.6 pitfalls). The restore reads current state with this function, so a restricted user without `ListBucket` must get a clear abort, not a silent "missing".
- `gunzipTile`/`decodeTile` throw on corrupt data: catch per tile and report (a), never let one corrupt tile abort the whole verify; but a *read* error aborts (AC 7).
- Big memory: never collect decoded tiles of the whole tileset; decode → verify → drop.
- Windows/Dropbox: `KATASTER_PATH/out_backup` is in Dropbox; reading is fine, never move or delete backup files; tolerate `ENOENT` with a German message naming the file.
- Live website: `.env` is production. `publish-verify` and `--dry-run` are read-only and fine against it. A real `publish-restore` is a write: **ask the maintainer first** (and note that restoring the only existing run would delete all tiles that run created, see Task 7.4).
- Windows paths in `run.json` do not appear (tile names only); build file paths with `path.join(runDir, ...tile.split('/')) + '.pbf'` as `publishRun.writeBackup` does.
- CloudFront may serve a restored tile's old copy for up to `TILE_CACHE_SECONDS`; print that, do not invalidate tiles.

### Architecture requirements

- AD-3 (merge: no DB / `map/kataster`), AD-5 (hash of stored bytes), AD-10 (conditional writes for restore), AD-12 (tile size budget, reported by verify), AD-13 (`fid` unique per tile), AD-15 (safety net item 4: `publish-verify` scans the public tileset for consistency, `publish-restore <run>` writes the backed-up tiles back with a conditional write; ownership via manifests), FR/NFR as listed in the epic (NFR2 size, NFR6 German messages).
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.7, #Story 2.4; _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-2, #AD-5, #AD-10, #AD-12, #AD-13, #AD-15; docs/publishing-access.md]

### Testing standards

- Mocha + Chai `expect`, specs `src/test/*.spec.cjs` requiring TypeScript through `ts-node/register`. No mocking framework, no new test dependency; deterministic, independent of locale, `KATASTER_PATH` and network. Build tile fixtures with `tileCodec.encodeTile` as `tileMerge.spec.cjs` does (`area()`, `building()`, `admin()` helpers; copy the pattern, not the file).
- `npm run create` (build + test) is the gate; run it before the commit.
- [Source: project-context.md#Testing Rules]

### Project Structure Notes

- New: `merge/verifyPlan.ts`, `merge/verifyRun.ts`, `merge/restorePlan.ts`, `merge/restoreRun.ts`, specs `verifyPlan.spec.cjs`, `restorePlan.spec.cjs`. Modified: `cli.ts`, `store/objectKeys.ts`, `store/tileStore.ts` (listing, unless put in a new `store/tileListing.ts`), `store/manifestStore.ts` (tolerant listing), `docs/publishing-access.md`, specs `objectKeys.spec.cjs`, `mergeImports.spec.cjs`.
- No variance from the architecture layers (`merge/` pure + orchestration, `store/` S3 access, CLI wiring only in `cli.ts`).

### Previous Story Intelligence

- **2.6** (commits `ae3a5c2`, `807b0ed`): `siteCheck.ts`/`tilejsonRun.ts` are templates for a read-only check with injected I/O; its review found that new I/O paths were left without unit tests and that "403 treated as missing" is the recurring bug class — keep the pure/impure split strict and test the pure part thoroughly. German error texts always name the object key.
- **2.5:** report every category honestly (neu/geändert/unverändert), verify after writing, do not tick tasks the completion notes contradict, run the throw-away script for real.
- **2.4** (`85b8783`): `publishRun` phases, backup layout, `run.json` (written *for this story*), `verifyWritten`, `forEachLimit` stops after the first failure (deferred: keeps only the first error — acceptable for the verify because read errors abort anyway, but the restore wants to continue after a `conflict`; `conflict` is a *return value*, not a throw, so `forEachLimit` is fine; real errors still abort).
- **2.3:** use `Object.prototype.hasOwnProperty.call` for name-keyed lookups (tile names as object keys), validate remote data before use.

### Git Intelligence

Recent commits are small, English, direct to `main`: `7b1fb8f`/`d35abea`/`e030667` (metadata/format fixes, 0.3.0), `76e615d` (tile tables), `ae3a5c2` (2.6). One commit for this story with the `Co-Authored-By` trailer, committed to `main` only. No format change → no version bump.

### Latest Technical Information

- `@aws-sdk/client-s3` ^3.1179.0 (already a dependency): `ListObjectsV2Command({ Bucket, Prefix, ContinuationToken })` → `{ Contents:[{Key}], IsTruncated, NextContinuationToken }`; `DeleteObjectCommand({ Bucket, Key, IfMatch })` and `PutObjectCommand({ IfMatch | IfNoneMatch:'*' })` are already used in `tileStore.ts` (412 → `accessCheck.isConflict`).
- `@mapbox/vector-tile` 3.0.0 / `pbf` 5.2.0 / `@maplibre/vt-pbf` 4.3.3 as pinned in the architecture; only `decodeTile` is needed.

### Verified facts about the live setup (from 2.4–2.6)

- The maintainer ran the first real publication of `dortmund` on production (2.4, task 8.3): 4364 tiles created under `tilesets/kataster1826/`, manifest written, tilejson published (2.6). The only existing backup run therefore holds `before: null` for all tiles: a real restore of that run would delete the whole public tileset. Treat this as the main safety case in the plan output (the count of deletions is printed prominently before the confirmation, e.g. "4364 Kacheln werden gelöscht").
- Distribution caches tiles per `TILE_CACHE_SECONDS`; no invalidation for tiles.

### Open questions for the maintainer (do not block the dev)

- Should `publish-restore` also reset the manifests of the run's Kreise? Chosen: no, print the hint (AC 8). Revisit if it turns out to be error-prone in practice.
- Should `publish-verify` additionally compare each public tile with the contribution hash of its Kreis? Not possible without the contribution (it is only local), and a merged tile is shared between Kreise; not done.

### Project Context Reference

All rules of `_bmad-output/project-context.md` apply: path aliases (no `../`), namespace imports, `consola` with German messages, no `database.close()` in handlers, ESM only (the `.cjs` specs are the existing exception), no `console.log`, no DB access in this story.

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5 (claude-sonnet-5-5)

### Debug Log References

- `npm run create`: build green, 320 specs passing.
- Throw-away scripts (not committed, in the session scratchpad): `mock.mjs` (mock S3 store against `dist/`).

### Completion Notes List

- Pure logic: `merge/verifyPlan.ts` and `merge/restorePlan.ts` (only `import type`, spec-loadable). Because `.cjs` specs cannot resolve `#` aliases, `verifyPlan` gets the layer list, the owner rule and the tile order as a `VerifyRules` object (built in `verifyRun.ts` from `tileMerge`/`manifestDiff`); `tileMerge.ownerOf` was added as the shared owner rule.
- I/O: `store/tileStore.listPublicTiles` (paginated, collects non-tile keys as "unexpected"), `store/manifestStore.listRemoteManifestsTolerant` (a manifest that does not parse is reported, read errors abort), `store/objectKeys.tileNameFromKey`, `merge/verifyRun.ts`, `merge/restoreRun.ts`. All writes go through the existing `tileStore.writePublicTile`/`deletePublicTile`/`verifyWritten`. The modules in `merge/` import no S3 command (spec added to `mergeImports.spec.cjs`).
- CLI: `publish-verify`, `publish-restore <run> [--dry-run] [--force] [--yes]`; the TTY/`--yes` rule was extracted to `confirmWrite` in `cli.ts` and is used by `publish` too.
- Decisions: a stray non-tile object under `tilesets/kataster1826/` counts as a problem (exit 1); a feature without `gemeinde` (or `type`/`id` in admin) is reported as "no owner"; in restore a real error (not a 412) stops starting new tiles, the rest is listed as failed ("nicht bearbeitet").
- 7.1 Real run of `publish-verify` against production (read-only): 4364 tiles, 1 Kreis, 54 s with concurrency 8. Result: **1 problem, a real finding**: `tilesets/kataster1826/.visibility-test.json`, the test object from Story 2.6 task 9.5 that genmap cannot delete (no delete in the story, left by design). Three tiles are above the 200 KB warning (9/266/170 290 KB, 10/533/340 355 KB, 11/1066/680 225 KB), none above the 500 KB limit. Not hidden: the object has to be removed by hand (or the check should ignore it, maintainer's choice).
- 7.2 Negative cases of the verify (unknown owner (d), id in two manifests (e), undecodable tile, tile missing in the tileset and tile not listed by any manifest (f), unparseable manifest + "incomplete" note, zero manifests aborts) run against a mock store with real encoded tiles: all reported as expected, no write command issued.
- 7.3 `publish-restore 20261129-163214 --dry-run` against the real backup folder and production (read-only): plan "0 zurückschreiben, 4364 löschen, 0 bereits, 0 übersprungen", nothing written. `publish-restore ../x` is rejected before the file system is touched.
- 7.4 No real restore was run (it would delete the whole production tileset, and I was not asked to write). The write path (restore, delete, recreate with `IfNoneMatch`, 412 conflict, silent lost write detected by the verification, already-restored, changed-since-run skip, missing backup aborts before any S3 call, dry run issues only GetObject) was verified with a mock `Store` implementing the S3 commands incl. conditional writes. It is not verified against real S3 conditional deletes (`DeleteObject` with `IfMatch`).
- No format change, no version bump. `publish-check` not extended.

### File List

- src/cli.ts (modified)
- src/services/publish/merge/tileMerge.ts (modified: `ownerOf`)
- src/services/publish/merge/verifyPlan.ts (new)
- src/services/publish/merge/verifyRun.ts (new)
- src/services/publish/merge/restorePlan.ts (new)
- src/services/publish/merge/restoreRun.ts (new)
- src/services/publish/store/objectKeys.ts (modified: `tileNameFromKey`)
- src/services/publish/store/tileStore.ts (modified: `listPublicTiles`)
- src/services/publish/store/manifestStore.ts (modified: `listRemoteManifestsTolerant`)
- src/test/verifyPlan.spec.cjs (new)
- src/test/restorePlan.spec.cjs (new)
- src/test/objectKeys.spec.cjs (modified)
- src/test/mergeImports.spec.cjs (modified)
- docs/publishing-access.md (modified)
- _bmad-output/implementation-artifacts/sprint-status.yaml (modified)

### Change Log

- 2026-12-01: Story created (ready-for-dev).
- 2026-12-01: Implemented `publish-verify` and `publish-restore`, specs, docs; status review.
