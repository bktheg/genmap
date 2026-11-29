---
baseline_commit: b42c75b
---

# Story 2.4: Merge your features into the public tiles

Status: done

## Story

As the maintainer,
I want publishing to replace only my Kreise's features inside the public tiles,
so that the website sees one tileset although the data comes from different Kreise and nothing else is uploaded.

## Acceptance Criteria

1. **Merge.** **Given** a contribution with new, changed or removed tiles (per the manifest comparison of Story 2.3), **when** `genmap publish X` runs, **then** for each such tile the public tile `tilesets/kataster1826/z/x/y.pbf` is read, decoded, the features owned by X are removed (all layers except admin: `gemeinde` is one of X's Gemeinde ids; admin layer: the `type:id` of the feature is one of X's admin ids; the ids are the union of the previous manifest and the current contribution, so Gemeinden that left X are removed too), the contribution features are added, the layers are sorted canonically and re-encoded with `@maplibre/vt-pbf` **and** the result is written gzip-compressed with `Content-Type: application/vnd.mapbox-vector-tile`, `Content-Encoding: gzip` and `Cache-Control: public, max-age=<TILE_CACHE_SECONDS>` (default 3600, set in `.env`).
2. **Skip identical.** **Given** a merged tile with the same SHA-256 as the stored object (kept as object metadata), **when** the run continues, **then** it is not uploaded.
3. **Tile X leaves.** **Given** a tile that X no longer contributes to, **when** the merge runs, **then** it is rebuilt without X's features, or deleted if no feature remains.
4. **New tile.** **Given** a tile that does not exist publicly yet, **when** the merge runs, **then** it is created from the contribution alone.
5. **Manifest last.** **Given** the merge finished for all tiles, **when** the run ends, **then** `manifests/<kreis>/manifest.json` is uploaded last, so an aborted run can be repeated safely (merging the same contribution again is idempotent).
6. **Several Kreise.** **Given** several Kreise in one call, **when** the merge runs, **then** each public tile is read and written once, for the union of the touched tiles.
7. **Fixtures.** **Given** fixtures for two Kreise, **when** their contributions are merged into an empty tile set, **then** the result equals a direct render semantically, merging A then B equals merging B then A byte for byte, merging the same contribution twice leaves every tile unchanged byte for byte, and a clash of `fid` aborts naming tile and ids.
8. **Size cap.** **Given** a merged tile above 500 KB gzip, **when** the merge finishes, **then** the run lists all offenders and exits non-zero **before anything is published** (NFR2).
9. **Backup.** **Given** a public tile that will be overwritten or deleted, **when** the run is about to write it, **then** the original bytes are first saved to `KATASTER_PATH/out_backup/<run>/z/x/y.pbf` (the run folder name holds the start time) and the backup is kept until the maintainer deletes it.
10. **Invariant checks.** **Given** a merged tile, **when** it is checked before upload, **then** it must decode, contain only the seven known layers, keep every feature of the other Kreise unchanged (same count, same bytes per feature), contain exactly X's contribution features for X, and have unique `fid` values; **and** a failed check aborts the run before any upload, naming tile and reason, with a German message.
11. **Verify after writing.** **Given** the run wrote tiles, **when** it finishes, **then** every written object is verified against its SHA-256 and discrepancies are listed.
12. **AD-3.** **Given** the merge module, **when** a test inspects its imports, **then** it imports no database or `map/kataster` module.

## Tasks / Subtasks

- [x] Task 1: Dependencies and shared gzip helper (AC: 1, 12)
  - [x] `npm install @maplibre/vt-pbf@4.3.3 @mapbox/vector-tile@3.0.0 pbf@5.2.0` (exact versions, spike-verified; pbf 5.x is required by both). Check `npm ls pbf` shows a single 5.x. Check each package ships types; if not, add a minimal `declare module` file under `src/` (strictness is low, `noImplicitAny` off) rather than `@ts-ignore`.
  - [x] Merge must not import `#kataster/*` (the AD-3 spec forbids it), but needs `gzipTile` and the size limits. Move `TILE_WARN_BYTES`, `TILE_MAX_BYTES`, `gzipTile`, `classifyTileSize` from `src/services/map/kataster/tileExportHelpers.ts` to a new `src/services/utils/tileBytes.ts` (alias `#utils/tileBytes`, resolves `#utils*` → `services/utils*`; check how other files import `#utils/...`), and re-export them from `tileExportHelpers.ts` so `tileExportHelpers.spec.cjs` and `tileExporter.ts` stay unchanged. Do **not** copy the code: the normalised header (mtime 0, OS byte 3) is what keeps gzip bytes identical across Windows and Linux machines (AD-5).
- [x] Task 2: Pure tile codec `src/services/publish/merge/tileCodec.ts` (AC: 1, 7, 10)
  - [x] Imports only `@mapbox/vector-tile`, `pbf`, `@maplibre/vt-pbf`, `zlib` and `#utils/tileBytes` types/helpers; **no** `#`-alias import that a `.cjs` spec cannot load (see Testing standards: specs run `.ts` as ESM, so anything with `#` imports breaks; take helpers as arguments like `localContribution.ts` does, or keep the module self-contained and import `gzipTile` only from the file that wraps the I/O).
  - [x] `decodeTile(raw:Buffer):DecodedTile` → `{ [layer]: { extent, features:[{ id, type, properties, geometry }] } }` (geometry as plain nested `[x,y]` arrays; copy the `decode` of the spike `merge.mjs`).
  - [x] `encodeTile(tile:DecodedTile, layerOrder:string[]):Buffer` via `fromVectorTileJs`, layers emitted in the fixed order of `LAYERS` (`tileLayers.ts`: but see "Layer names" below, they must be passed in, not imported), version 2, extent 4096, empty layers omitted.
  - [x] `featureSignature(layerName, feature):string`: the spike's `sigOf` (`layer|id|type|sorted properties JSON|geometry JSON`). It is the canonical sort key **and** the "same bytes per feature" comparison. Compare strings with `<`/`>` on code units, never `localeCompare`.
- [x] Task 3: Pure merge `src/services/publish/merge/tileMerge.ts` (AC: 1, 3, 4, 6, 7, 10)
  - [x] `ownerFilter`: `{ gemeinden:Set<string>, adminIds:Set<string> }` built from the **union** of the previous remote manifest (if any) and the local manifest of X (`gemeinden[].id`, `adminIds`).
  - [x] `isOwned(layer, feature, filter)`: layer `kataster_admin_1826v1` → `adminKey(type,id)` = `` `${properties.type}:${properties.id}` `` in `adminIds` (same format as `adminKey` in `contributionManifest.ts`: do not import it into merge if that breaks the pure-spec rule, write the one-line template in `tileMerge.ts` and add a spec line that pins it to the manifest format); all other layers → `properties.gemeinde` in `gemeinden`. A feature without the owner property is **not** owned and is kept (never silently drop unknown data).
  - [x] `mergeTile(publicTile|null, contributionTile|null, filter):DecodedTile|null`: remove owned features from the public tile, add the contribution's features (when `contributionTile` is null, AC 3: only removal), drop empty layers, sort each layer by `featureSignature`, return `null` when no feature is left (caller deletes the object).
  - [x] Result must be independent of the order of merging: A then B ≡ B then A. The sort key above makes that true because the final feature set is the same and sorting is total (identical signatures are identical features).
  - [x] `checkMerged(before:DecodedTile|null, merged:DecodedTile|null, contribution:DecodedTile|null, filter):string[]` returns German problem texts (empty = ok), implementing AC 10: only the seven known layer names; every not-owned feature of `before` is in `merged` with the same signature and the same count (multiset compare, sorted signature arrays); the owned features of `merged` equal the contribution's features exactly (same signature multiset); `fid` unique per tile over layer `kataster_areas_1826v2` (a clash message names the tile coordinates and the clashing ids, which is also the AC 7 clash check); features of the contribution that are not owned by X (a contribution carrying a foreign feature) are a problem too.
  - [x] The functions know nothing about tile coordinates beyond a label string passed in for messages.
- [x] Task 4: Public tile store `src/services/publish/store/tileStore.ts` (AC: 1, 2, 5, 9, 11)
  - [x] `readPublicTile(store, tile):{ bytes:Buffer, etag:string, sha256:string }|null`: `GetObjectCommand`, `Body.transformToByteArray()` → `Buffer`; `null` on `accessCheck.isNoSuchKey`; other errors → `Error(accessCheck.describeReadFailure(key, e))` (German, names the key). The bytes are the stored gzip bytes (Node does not decompress on its own: gunzip with `zlib.gunzipSync` in the caller; the SDK may expose `ContentEncoding` but does not act on it).
  - [x] `writePublicTile(store, tile, bytes, sha256, etag|null)`: `PutObjectCommand` with `IfMatch: etag` when the tile existed, `IfNoneMatch: '*'` when created, `Metadata: { sha256 }`, `ContentType`, `ContentEncoding: 'gzip'`, `CacheControl`. Return `'written' | 'conflict'` (HTTP 412, also `PreconditionFailed`; note `409 ConditionalRequestConflict` is also a retry case). Everything else is rethrown with the key.
  - [x] `deletePublicTile(store, tile, etag)`: `DeleteObjectCommand` with `IfMatch: etag` (supported for general purpose buckets in the installed SDK; confirmed in `DeleteObjectCommand.d.ts`). 412 → `'conflict'`.
  - [x] `writeManifest(store, kreis, text)`: unconditional `PutObjectCommand` of `manifestText` bytes (only X writes this key; `Content-Type: application/json`, `Cache-Control: no-cache`, `Metadata.sha256`). The manifest is written **byte-identical to the local `manifest.json` file** (read the file bytes, do not re-serialise).
  - [x] `verifyWritten(store, tile, expectedSha256)`: `HeadObjectCommand`, compare `Metadata.sha256` **and** `ContentLength`; for a stronger check re-read the object and hash it (AC 11 says "verified against its SHA-256": the metadata alone is what we wrote, not what S3 stored, so hash the downloaded bytes). One `GetObject` per written tile is acceptable (~4400 for the first publication); run them with limited concurrency.
  - [x] Add `TILE_CACHE_SECONDS` as an **optional** setting: `readTileCacheSeconds(env)` in `publishConfig.ts`; unset → 3600; not a non-negative integer → German error naming the variable. It must **not** be added to `PUBLISH_VARIABLES` (that list is the mandatory set and `missingVariables` would then block everyone). Add one commented line to `.env.example`.
- [x] Task 5: Orchestration `src/services/publish/merge/publishRun.ts` (AC: 1–11)
  - [x] Input: the validated Kreis ids, `baseDir`, `store`, options. Steps:
    1. Read and validate every local contribution (`readLocalContribution`, reuse from 2.3), read every remote manifest (`readRemoteManifest`), `compareManifests`. Print the 2.3 summary (`formatDiff`) as the plan. A Kreis with nothing new/changed/removed and identical Gemeinde/admin id sets is skipped with a German note; the manifest is still re-uploaded when its bytes differ from the remote one (e.g. `genmapVersion` changed), otherwise left alone.
    2. Build the union of touched tiles across all requested Kreise (new ∪ changed ∪ removed), sorted numerically on z, x, y (same sort as `byTile` in `manifestDiff.ts`: export it, do not write a third one). For every tile: read the public tile once (with ETag), then fold **all** requested Kreise that touch it in a fixed order (sorted Kreis ids) into one merged tile. AC 6.
    3. **Phase 1, no writes:** compute all merged tiles in memory (`mergeTile`), gzip with `gzipTile`, run `checkMerged` and the size check (`classifyTileSize`: `warn` → `consola.warn`, `fail` → collected). After the loop: if any invariant problem or size offender exists, list **all** of them (tile and reason, German) and throw so the exit code is 1; **nothing has been written, no backup folder exists**. Memory is fine at the current size (4364 tiles, ~25 MB) but hold only gzip bytes and decode per tile; do not keep decoded tiles of the whole set.
    4. Classify each tile: `create` (no public tile), `replace` (bytes differ), `unchanged` (merged SHA-256 equals the SHA-256 of the fetched public bytes, AC 2), `delete` (merge result empty and a public tile exists), `nothing` (merge result empty and no public tile).
    5. **Phase 2, writes:** create `KATASTER_PATH/out_backup/<run>/` (run name = UTC start time `YYYYMMDD-HHmmss`; if the folder exists append `-2`, `-3`… instead of overwriting). Write `run.json` first (see below), then for each `replace`/`delete` tile save the original public bytes to `<run>/z/x/y.pbf` **before** that tile's write, then write conditionally. On `conflict` (412): re-read the public tile, redo merge + check + size for that one tile (AD-10), retry at most 5 times with the 412 count in the message, then abort naming the key. The backup of that tile is replaced by the re-read bytes before the retry.
    6. **Phase 3, verify:** `verifyWritten` for every written tile; list discrepancies in German; any discrepancy → exit 1 and **no manifest upload** (the run can be repeated).
    7. **Phase 4:** upload `manifests/<kreis>/manifest.json` per Kreis, last. Only after all tiles of all requested Kreise are written and verified.
  - [x] `run.json` (needed by Story 2.7 `publish-restore`, which must know what the run wrote and which tiles did not exist before): `{ "run": "<name>", "kreise": [...], "tiles": { "z/x/y": { "before": "<sha256 or null>", "after": "<sha256 or null>" } } }`. Written before the first tile write with the planned values, 4-space JSON, sorted tile keys (numeric), trailing newline, no other timestamp (the folder name carries the time). Update it only if a retry changed a `before`/`after`. No path under `KATASTER_PATH` is touched except `out_backup`.
  - [x] Abort rules: any thrown error stops the run with a German message naming the key or tile, `process.exitCode = 1`, no stack trace at normal log level. A run aborted after phase 2 started leaves tiles merged but no manifest; repeating it must succeed and change nothing for the tiles already written (they classify as `unchanged`).
  - [x] Progress: `consola.info` every ~500 tiles in each phase (the first publication reads and writes ~4364 tiles; a silent two-minute run looks hung to a non-technical contributor).
  - [x] Concurrency: modest and bounded (e.g. 8 parallel requests via a tiny helper, no new dependency); the order of phase-2 writes may vary but the outcome must not. Keep `maxAttempts 3` of the client as is.
- [x] Task 6: CLI (AC: 1, 5)
  - [x] Replace the guard in `publish <kreise>` in `src/cli.ts`: without `--dry-run` the real run starts after the plan was printed. Keep `--dry-run` exactly as in 2.3 (no write, no backup folder, no manifest upload). Update the command description (it says "bisher nur mit --dry-run").
  - [x] **Confirmation:** a real run lists the plan (counts per Kreis, number of tiles that will be created/replaced/deleted) and asks nothing interactive (no TTY assumption, no `readline`; contributors run it from a script as well). The safety is the dry run and the backup, as decided in AD-11. Add `--yes`? **No.** Do not add flags beyond the epic.
  - [x] Same pattern as the dry run: `setLogLevel`, `warnAboutOverriddenVariables()`, `s3Client.getStore()` in `try`, `finally { s3Client.destroyStore() }`, `process.exitCode`, `database.close()` untouched (publish opens no DB; check that `cli.ts` does not connect before the command).
  - [x] Final German success line: number of tiles written, deleted, unchanged, backup folder path, and the reminder that tilejson and metadata are published by later steps (2.5/2.6) so the website does not yet use the tileset.
- [x] Task 7: Specs (AC: 2, 3, 4, 6, 7, 10, 12)
  - [x] `src/test/tileMerge.spec.cjs` and `tileCodec.spec.cjs`: build small tiles with `@maplibre/vt-pbf` `fromGeojsonVt`/`fromVectorTileJs` in the spec itself (no files, no DB). Cases: A then B equals B then A **byte for byte** (encode + `gzipTile`); same contribution merged twice → identical bytes; merge of two Kreise into an empty set equals the semantic whole (signature multiset); removal of a Gemeinde that only the previous manifest knew; a tile X no longer contributes to (contribution null) → rebuilt without X; all features owned → `null`; admin layer owned by `type:id` while a different type with the same id is kept; a foreign feature without `gemeinde` is kept; `fid` clash (same `fid` in two features) → message with tile label and ids; an unknown layer name → problem; a foreign feature missing after the merge (simulated) → problem; contribution with a foreign feature → problem; encode/decode round trip keeps number property types (integers stay integers, e.g. `flur`, `typ`: the renderer's `numberColumns`).
  - [x] Mock-free store spec with a hand-made fake `send` (as in 2.3's `manifestStore` check): `writePublicTile` sends `IfNoneMatch: '*'` for a new tile and `IfMatch` for an existing one; a 412 error object is mapped to `'conflict'`; a 403 is rethrown with the key. Since `tileStore.ts` has `#` imports and so cannot be `require`d by a spec (see 2.3 Debug Log), take its collaborators as arguments or test it by a one-off script and say so in the Completion Notes.
  - [x] `mergeImports.spec.cjs` (AD-3) already covers every `.ts` in `merge/`; extend its forbidden pattern if needed but do **not** weaken it. `tileMerge.ts`/`tileCodec.ts` must pass it unchanged (they import neither database nor `#kataster`).
  - [x] `publishConfig.spec.cjs`: `readTileCacheSeconds` default, valid, invalid.
- [x] Task 8: Manual verification (AC: 1–11). **The AWS account in `.env` is production (memory `feedback_live_website`): every step that writes needs the maintainer's explicit go-ahead first, per step.**
  - [x] 8.1 Local fixtures end to end without AWS: a script (kept out of `src/`, in the scratchpad) with a fake store backed by a folder (`send` handles `Get/Put/Delete/Head` in memory) that merges the real `dortmund` contribution into an empty tile set, then merges a copy relabelled as a second Kreis (manifest `kreis` edited, tile `gemeinde` property renamed by decode/encode so there is no overlap), and compares with the direct union: semantic equality, order independence, idempotence, `unchanged` on the second run. Report the numbers.
  - [x] 8.2 `publish dortmund --dry-run` still behaves exactly as in 2.3 (counts, no write, no `out_backup` folder created).
  - [x] 8.3 **Ask the maintainer**, then run the first real publication of `dortmund` against production (new path `tilesets/kataster1826/`, no existing user-visible object is overwritten, tilejson is not yet published so the website does not use it): expected 4364 tiles created, backup folder with `run.json` only (nothing existed before), verification passes, manifest written last. Then run it again: all `unchanged`, no write, manifest unchanged.
  - [x] 8.4 **Ask the maintainer**, then, on one non-critical tile under a throwaway `tilesets/kataster1826/` key range if the policy allows it (otherwise skip and say so), confirm that a stale `IfMatch` ETag really gives 412 and `IfNoneMatch: '*'` on an existing key gives 412. This closes the "unproven: `IfMatch` is honoured" item of the 2.1 review (deferred-work.md). Do not run a test write on a real tile.
  - [x] 8.5 Interrupt a run (Ctrl+C) during phase 2 on the local fake store, repeat it, and show that the repeat completes and ends with the same bytes (AC 5).
  - [x] 8.6 `npm run create` is green (build + all specs).

### Review Findings

Code review 2026-11-29 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 0 decision-needed (resolved), 14 patch, 3 defer, 18 dismissed.

- [x] [Review][Decision→Dismiss] Phase 3 verification stays strict (single maintainer; abort and repeat) — decided 2026-11-29
- [x] [Review][Patch] Print the plan (created/replaced/deleted counts) before phase 2 and ask for confirmation (interactive prompt or `--yes` flag) before writing to production [cli.ts, publishRun.ts] — decided 2026-11-29
- [x] [Review][Patch] AC10: "must decode" is checked on the in-memory tile, not on the encoded bytes — decode `plan.bytes` (gunzip + decode) and run `checkMerged` on that, so encoder defects (property kinds, ids, geometry) are caught [publishRun.ts computeTile]
- [x] [Review][Patch] AC10: foreign-feature check uses the union filter, so a contribution feature of a Gemeinde/admin id that X no longer claims is accepted — check the contribution against the local manifest's ids only [tileMerge.ts checkMerged]
- [x] [Review][Patch] AC11: the manifest upload is not verified (no read-back/hash) [publishRun.ts phase 4, tileStore.ts writeManifest]
- [x] [Review][Patch] Task 5.1: no skip with a German note for a Kreis without new/changed/removed tiles and identical id sets; remote manifest is compared re-serialised, not by raw stored bytes [publishRun.ts]
- [x] [Review][Patch] Task 6: `--dry-run` must stay as in 2.3; `readTileCacheSeconds` is called before the dry-run branch, so an invalid optional `TILE_CACHE_SECONDS` breaks the dry run [cli.ts:~230]
- [x] [Review][Patch] Missing ETag turns the conditional write/delete into an unconditional one (`IfMatch: undefined`) — fail in `readPublicTile` and guard `etag` in `writePublicTile`/`deletePublicTile` [tileStore.ts]
- [x] [Review][Patch] Contribution tile bytes are not checked against the SHA-256 in the manifest (edited/truncated .pbf still decodes and is published) [publishRun.ts]
- [x] [Review][Patch] Extent mismatch between public tile and contribution layer is silently merged without rescaling — report a problem naming the layer [tileMerge.ts mergeTile/checkMerged]
- [x] [Review][Patch] `run.json` stays stale/wrong when phase 2 aborts (entries changed by a 412 retry, tiles never written) and a stale backup file stays when a retry turns the plan into create/unchanged — write `run.json` in a `finally` and mark entries as written [publishRun.ts phase 2]
- [x] [Review][Patch] A manifest write failure for a later Kreis hides which manifests are already live — rethrow with the list of written manifests [publishRun.ts phase 4]
- [x] [Review][Patch] `TILE_CACHE_SECONDS` has no upper bound (e.g. 31536000) [publishConfig.ts readTileCacheSeconds]
- [x] [Review][Patch] Retry message hard-codes "412" although 409/NoSuchKey also count as conflict [publishRun.ts, accessCheck.isConflict]
- [x] [Review][Patch] (partly: store spec not feasible, tileStore uses # aliases that .cjs specs cannot load; codec/merge specs added) Task 7: no store spec with a fake `send` (IfNoneMatch/IfMatch, 412 → conflict, 403 rethrown with key); `tileCodec.spec.cjs` is not separate (acceptable) [src/test]
- [x] [Review][Defer] `forEachLimit` keeps only the first error and lets started work finish [concurrency.ts] — deferred, pre-existing pattern
- [x] [Review][Defer] No retry/backoff for S3 `SlowDown`/503 beyond SDK defaults [tileStore.ts] — deferred, pre-existing
- [x] [Review][Defer] No CloudFront invalidation after overwriting tiles with `max-age` caching [publishRun.ts] — deferred, out of story scope

## Dev Notes

### Scope boundary (what this story does NOT do)

- No tilejson (2.6), no CloudFront invalidation (2.6), no metadata files (2.5), no `publish-verify` / `publish-restore` commands (2.7: this story only writes the backup and `run.json` they need), no ownership warning (3.1), no cross-Kreis `fidPrefix` clash detection beyond the per-tile `fid` uniqueness check (3.2), no change to the conditional-write retry design beyond what AD-10 says (3.3 deepens it and proves it with two contributors).
- No change to the contribution format, the renderer, `publish-prepare`, `publish-check`, or the manifest format. No version bump (no format changes).
- No `--force` full re-merge (deferred in the spine), no interactive prompt, no new flags beyond the existing `--dry-run`.

### Current state of the files you touch (read before editing)

- `src/cli.ts` `publish <kreise>` (line ~187): validates ids (`publishConfig.validateKreisIds`), refuses without `--dry-run` (the guard you replace), then `dryRun.defaultBaseDir()`, `warnAboutOverriddenVariables()`, `s3Client.getStore()`, `dryRun.dryRun(store, kreise, baseDir)`, prints `manifestDiff.formatDiff` per Kreis plus the `fidPrefixChanged` warning, summary line, `finally { destroyStore() }`, error → `consola.error(e.message)`, `process.exitCode = 1`. Preserve all of this for `--dry-run`; the real run should reuse `dryRun.dryRun` for the plan (it already reads local + remote manifests) so both modes share one comparison.
- `src/services/publish/merge/dryRun.ts`: `dryRun(store, requested, baseDir)` returns `[{ kreis, diff }]` but **not** the manifests themselves. The merge needs the local and remote manifests (owned ids, tile hashes). Extend it (e.g. return `{ kreis, local, remote, diff }`) rather than reading them a second time; the 2.3 callers/specs must still pass.
- `src/services/publish/merge/manifestDiff.ts`: `parseManifest`, `compareManifests(local, remote)` → `{ firstPublication, tiles:{new,changed,unchanged,removed}, gemeinden:{added,removed}, adminIds:{added,removed}, fidPrefixChanged }`, `summarize`, `formatDiff`. Tile lists are sorted numerically by an internal `byTile`: export it for reuse. `compareManifests` already tells which tiles are `changed` by contribution hash (AD-15), **not** by the public tile bytes.
- `src/services/publish/merge/localContribution.ts`: `readLocalContribution(baseDir, kreis, tools)` validates the folder against its manifest (hash of every tile, stray files) and returns the manifest; it takes `LocalTools` so it stays pure. Tile files live at `<baseDir>/<kreis>/<z>/<x>/<y>.pbf` (gzip).
- `src/services/publish/store/manifestStore.ts`: `readRemoteManifest(store, kreis)` → manifest or `null`. Add the write beside it or in `tileStore.ts`.
- `src/services/publish/store/accessCheck.ts`: `isNoSuchKey`, `describeReadFailure(key, e)` (German; 403 vs network vs region). Extend with a `describeWriteFailure` in the same style (403 → missing write permission naming the key; network; 412 is handled before).
- `src/services/publish/store/accessProbe.ts` `checkWrite` already sends `PutObject` with `IfMatch: '"publish-check"'` and treats 412 as "permission ok": the same 412 handling shape applies here.
- `src/services/publish/store/objectKeys.ts`: `TILESET_PREFIX`, `MANIFEST_PREFIX`, `manifestKey(kreis)`, `tileKey("z/x/y")`. Use these, never build keys inline.
- `src/services/publish/store/s3Client.ts`: `getStore()` → `{ config, s3, cloudFront }`, region/endpoint fixed from `.env`, `maxAttempts 3`. Do not change.
- `src/services/publish/contribution/contributionManifest.ts`: pure; `ContributionManifest`, `manifestText`, `adminKey(type,id)` = `` `${type}:${id}` ``, `sha256Hex`, `CONTRIBUTION_FOLDER`, `MANIFEST_FILE`. `merge/` may import only this file from `contribution/` (the spec forbids `contribution/contribution'`).
- `src/services/map/kataster/tileLayers.ts`: the authority on the seven layer names and their attributes (see below). **merge must not import it** (`#kataster` is forbidden); copy the seven names into one exported constant `KNOWN_LAYERS` in `merge/tileMerge.ts` and add a spec that fails if `tileLayers.ts` and that constant diverge (the spec may read `tileLayers.ts` through `ts-node`, it has no `#` imports; check this, otherwise compare against a regex over the file text).
- `src/services/map/kataster/tileExportHelpers.ts`: `gzipTile` (level 9, mtime zeroed, OS byte 3), `TILE_WARN_BYTES` 200 KB, `TILE_MAX_BYTES` 500 KB, `classifyTileSize`. Moved by Task 1.

### Layer names and ownership attributes (from `tileLayers.ts`, state at `b42c75b`)

| Layer | Owner attribute | Notes |
| --- | --- | --- |
| `kataster_areas_1826v2` | `gemeinde` | feature id = `fid` (must be unique per tile) |
| `kataster_areas_merged_1826` | `gemeinde` | |
| `kataster_buildings_1826` | `gemeinde` | |
| `kataster_strassen_1826` | `gemeinde` | |
| `kataster_bezeichnungen_1826v3` | `gemeinde` | |
| `kataster_orte_1826v1` | `gemeinde` | |
| `kataster_admin_1826v1` | `type` + `id` | properties `id`, `type`, `name`; no feature id. Ownership string is `type:id`, same as the manifest `adminIds` |

Numeric attributes (`flur`, `typ`) must survive decode/encode as numbers: a `Number` attribute turning into a string would break the frontend styles silently and the signature compare would also flag it.

### Design decisions already taken (do not re-open)

- **The delta is the manifest comparison** (AD-15): a tile is touched when the contribution hash differs from the hash in the remote manifest of X, or when the remote manifest lists it and the contribution does not. The public tile's own bytes decide only whether a write is skipped (AC 2).
- **Merged public tiles are re-encoded by vt-pbf, not copied from the contribution.** Therefore the public tile's SHA-256 never equals the contribution's SHA-256 in the manifest. That is expected; the manifest hash is the contribution's, the object metadata `sha256` is the public tile's.
- **Canonical order is the signature sort** of the spike (layer by `LAYERS` order, features by `featureSignature`). It is what makes A+B equal B+A byte for byte and the second merge a no-op.
- **Nothing is uploaded until every tile passed all checks** (phase 1), because there is no private copy and a bad write is only repairable per owner (AD-15 accepted downside).
- **Manifest last** and idempotent re-run is the only recovery mechanism of the run itself; the backup is the safety net for damaged tiles.
- **412 means re-read and re-merge, never overwrite** (AD-10). Retries are bounded (5) and name the key when exhausted.
- **Backup before overwrite/delete**, kept until the maintainer deletes it; folder name holds the start time, files none (AD-5 spirit).
- **No interactive confirmation.** The dry run is the safety step (AD-11).

### Pitfalls

- `lib` is `es2017`: no `Object.fromEntries`, `Array.prototype.flat`, `replaceAll`, `Array.prototype.at`, no `??=`-style assumptions about the target (check `tsconfig.json`; the spike used newer syntax freely and cannot be pasted as is). `strictNullChecks` is off, `noImplicitReturns` is on.
- The SDK returns tile bytes **still gzip-compressed**; the contribution file on disk is gzip too. Decode = `zlib.gunzipSync` then `PbfReader`. Never hash the decoded bytes.
- vt-pbf details from the spike: use `fromVectorTileJs({ layers })` with objects providing `version, name, extent, length, feature(i)`, where `feature(i)` returns `{ id, type, properties, loadGeometry() }` and `loadGeometry()` returns rings of `{x,y}`. Keep `type` as decoded (1/2/3) and `id` as decoded (`undefined` for layers without ids; do not turn it into `0`). Integer properties are written as integers, other numbers as doubles: the round trip must not change a value's kind (spec it).
- Sorting by `featureSignature` for large tiles builds a long string per feature; compute the signature once per feature (decorate-sort-undecorate), not inside the comparator. Fine at current sizes, easy to get O(n log n) string builds wrong.
- A decoded tile with zero features in a layer must not emit the layer (empty layer ≠ missing layer would change bytes).
- Windows paths: `path.join`, `/` only inside S3 keys and tile labels. Dropbox may block `rename` or hold files (`EPERM`/`EBUSY` as in 2.2): the backup is plain `mkdirSync({recursive})` + `writeFileSync`, no rename. A write failure of the backup aborts the run **before** the tile is written.
- `GetObject` of a missing key without `s3:ListBucket` is 403, not 404 (2.3). The policy in `docs/publishing-access.md` grants `ListBucket` for `tilesets/kataster1826/*`; a hand-made policy may not. A 403 on read must stop the run (never treated as "tile does not exist"; that would overwrite another Kreis's features with `IfNoneMatch: '*'`, which would fail with 412 but the principle stays).
- `PutObject` with `IfNoneMatch: '*'` on an existing key gives 412; with `IfMatch` on a missing key gives 404 `NoSuchKey` (also treat as conflict → re-read, it was deleted by someone else).
- `process.exitCode`, never `process.exit()`. `consola` only, German messages, domain terms untranslated (`Kreis`, `Gemeinde`, `Kachel`, `Beitrag`).
- Do not read all contribution tiles at once; stream per tile. Hash file by file.
- The `out_backup` folder grows by the size of the replaced tiles on every run: say its path and size in the final message so it can be deleted.
- Live website (memory `feedback_live_website`): `.env` points at production. Dry run and reads are free; every write (Task 8.3, 8.4) needs the maintainer's explicit go-ahead. A first publication under the new path `tilesets/kataster1826/` is not user-visible until the tilejson exists (2.6), but still ask.

### Architecture requirements

- AD-2 ownership (`gemeinde` / admin `type:id`), AD-3 no DB in merge, AD-4 independent features (so removal by ownership is exact), AD-5 byte-stable and canonical merged tiles, AD-6 seven layers and schema, AD-10 conditional writes + 412 retry, AD-11 one command + dry run, AD-12 size budget (warn > 200 KB, fail > 500 KB), AD-13 `fid` unique per tile, AD-14 re-encode with `@maplibre/vt-pbf`, AD-15 merge in place, manifest last, backup + invariant checks + post-write verification.
- Consistency conventions: errors name the object key; network/412 failures retry a bounded number of times, then abort; a half-finished publish is safe to re-run; `consola`, German.
- [Source: ARCHITECTURE-SPINE.md#AD-2, #AD-3, #AD-5, #AD-10, #AD-11, #AD-12, #AD-13, #AD-14, #AD-15, #Consistency Conventions; epics.md#Story 2.4; spike/merge.mjs]

### Testing standards

- Mocha + Chai `expect`, specs `src/test/*.spec.cjs` requiring TypeScript modules through `ts-node/register`. As found in 2.3, a spec that requires a `.ts` module runs it as ESM, so **any `#` alias import in the module under test breaks the spec**: keep `tileCodec.ts` and `tileMerge.ts` free of `#` imports (take collaborators such as `gzipTile` as arguments, like `localContribution.ts` takes `LocalTools`), and let the I/O modules (`tileStore.ts`, `publishRun.ts`) be thin and verified through the folder-backed fake of Task 8.1.
- No mocking framework, no DB harness, no new test dependency beyond the three runtime libraries. Tests are deterministic and independent of locale, `KATASTER_PATH` and network.
- Encode test tiles with the same library the production code uses; never commit binary fixtures.
- [Source: project-context.md#Testing Rules; deferred-work.md "no DB test harness"]

### Project Structure Notes

- New: `src/services/utils/tileBytes.ts`, `src/services/publish/merge/tileCodec.ts`, `tileMerge.ts`, `publishRun.ts`, `src/services/publish/store/tileStore.ts`; specs `tileCodec`, `tileMerge`, extended `publishConfig`, `accessCheck`.
- Modified: `src/cli.ts` (`publish`), `src/services/map/kataster/tileExportHelpers.ts` (re-export), `src/services/publish/merge/dryRun.ts` (return manifests), `manifestDiff.ts` (export `byTile`), `store/accessCheck.ts` (`describeWriteFailure`), `store/publishConfig.ts` (`readTileCacheSeconds`), `.env.example`, `package.json` / `package-lock.json`.
- Path aliases only (`#services/…`, `#utils/…`), namespace imports for project modules, 4-space indent; follow each file's own style (`contributionManifest.ts` uses semicolons, the rest of `publish/` does not).
- Variance: the epic says "feature id" for the admin layer; the admin layer has no feature id, ownership is `type:id` from the properties (decided in 2.2: `adminIds` are `type:id`).

### Previous Story Intelligence

- **2.3:** the pure/impure split (`.cjs` specs cannot load `#` imports) is the dominant constraint; the 2.3 review found six patch-level bugs, all in input validation and error text (unvalidated remote JSON elements, unguarded `readdirSync`, errors wrapped by a generic `catch`, `hasOwnProperty` for tile-keyed objects, duplicate Kreis ids). Apply the same care: use `Object.prototype.hasOwnProperty.call` for tile-keyed lookups, dedupe Kreis ids (already done in `dryRun`), throw German errors that name the key outside generic `try/catch` wrappers. Dry-run 7.2 (first publication of `dortmund`: 4364 tiles new, 20 listed per category) is the baseline the first real run continues from.
- **2.3 completion notes:** `changed`, `unchanged`, `removed` were only checked with a fake store; the first real check of the changed path is **this** story (8.1/8.3). A multi-Kreis run was never run end to end (only dortmund has done data locally): 8.1 builds the second Kreis synthetically.
- **2.2:** the contribution tiles are byte-stable and verified; admin ids are `type:id`; `fid` prefixes are in the manifest. `out_kreise` is in the Dropbox folder, which blocks renames: keep local writes simple.
- **2.1:** `IfMatch` honouring by S3 is **unproven** (deferred item); this story is where it matters. Write failures must not be mistaken for success (the same principle as 403 vs 404). No permission errors against production (deferred to 3.4).
- **1.x/2.x reviews** repeatedly found runtime-only bugs and tasks ticked that contradicted the notes: run 8.1, 8.3 and 8.5 for real and report what was and was not run.

### Git Intelligence

Recent commits are small, English, direct to `main`, with the `Co-Authored-By` trailer: `b42c75b` (dry run: `dryRun`, `manifestDiff`, `localContribution`, `manifestStore`, `objectKeys`, `cli.ts` `publish`), `6b15c91` (closed 1.6/2.1), `b4b6a64` (`publish-prepare`, contribution, manifest), `2fa51df`, `674e520` (store, `accessCheck`, `accessProbe`). The new code extends the style of `b42c75b`. HEAD at story creation: `b42c75b`.

### Latest Technical Information

- `@aws-sdk/client-s3` ^3.1179.0 installed. Conditional writes: `PutObjectCommand` accepts `IfMatch` and `IfNoneMatch`; `DeleteObjectCommand` accepts `IfMatch` for general purpose buckets (verified in `DeleteObjectCommand.d.ts`). 412 → `PreconditionFailed`; a concurrent conflicting request can also yield 409 `ConditionalRequestConflict` (retry like a 412). `GetObject` returns `ETag` with quotes; pass it back unchanged. `Body.transformToByteArray()` for binary. `HeadObject` returns `Metadata` with lower-case keys (`sha256`).
- `@maplibre/vt-pbf` 4.3.3, `@mapbox/vector-tile` 3.0.0, `pbf` 5.2.0 (named exports `PbfReader`/`PbfWriter`; both libraries need pbf 5.x). Spike usage: `new VectorTile(new PbfReader(buf))`, `layer.feature(i)`, `feature.loadGeometry()` (points `{x,y}`), `fromVectorTileJs({ layers })`. Re-check that vt-pbf 4.x really exports `fromVectorTileJs` (the spike did) and how it types numbers.
- Node 24 locally; `zlib` and `crypto` suffice for gzip and hashing.

### Project Context Reference

All rules of `_bmad-output/project-context.md` apply: path aliases (no `../`), namespace imports, `consola` with German messages, no `database.close()` in handlers, ESM only (no `require()` in `src/`; the `.cjs` specs are the existing exception), no relative imports between source files, no `console.log`.

### Open questions for the maintainer (do not block the dev)

- Is a non-interactive real run (plan printed, then writes, backup as safety net) acceptable, or should a `y/N` prompt guard the first publication? (Chosen: no prompt, per AD-11.)
- `out_backup/<run>/run.json` is an addition not in the epic text (Story 2.7 needs it to restore and to delete tiles that did not exist before). Acceptable? (Chosen: yes.)
- Concurrency of 8 parallel S3 requests: acceptable for the maintainer's connection and the AWS cost? (Chosen: yes; a request count is ~2 per touched tile plus ~1 verification read.)

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5

### Debug Log References

- Re-exporting `gzipTile` & co. from `tileExportHelpers.ts` via `#utils/tileBytes` broke `tileExportHelpers.spec.cjs` (`ERR_MODULE_NOT_FOUND`, `#` alias in a module a `.cjs` spec loads). Changed: no re-export; `tileExporter.ts` imports from `#utils/tileBytes` directly and the spec reads `gzipTile`/`classifyTileSize` from `tileBytes` (spec line edited, not the cases).
- `featureSignature` lives in `tileMerge.ts` (not `tileCodec.ts`) so that `tileMerge.ts` has no runtime project import and the `.cjs` spec can load it.
- Python text-mode edits changed line endings of one file (`manifestDiff.ts`); restored from git and redone with `sed`.

### Completion Notes List

- Phase design as in the story: phase 1 computes and checks all merged tiles in memory (invariants, `fid` clash, size cap, listing all problems, nothing written, no backup folder), phase 2 writes `out_backup/<run>/run.json`, backs up originals and writes with `IfMatch`/`IfNoneMatch` (412 → re-read, re-merge, max 5 attempts), phase 3 re-downloads and hashes every written tile, phase 4 uploads manifests last (byte-identical to the local file; skipped when the remote manifest text already equals it).
- New: `src/services/utils/tileBytes.ts`, `src/services/utils/concurrency.ts` (`forEachLimit`, 8 parallel), `merge/tileCodec.ts`, `merge/tileMerge.ts`, `merge/publishRun.ts`, `store/tileStore.ts`; `accessCheck.isConflict`/`describeWriteFailure`; `publishConfig.readTileCacheSeconds` (optional `TILE_CACHE_SECONDS`, default 3600, `.env.example`); `dryRun` returns `local`/`remote` manifests; `manifestDiff.byTile` exported; `publish` in `cli.ts` runs for real without `--dry-run`, the dry run is unchanged.
- Dependencies pinned: `@maplibre/vt-pbf` 4.3.3, `@mapbox/vector-tile` 3.0.0, `pbf` 5.2.0 (single pbf 5.2.0 in `npm ls`), all ship their own types.
- Specs: `tileMerge.spec.cjs` (codec round trip incl. integer vs double, merge cases, order independence and idempotence byte for byte, removal via previous manifest, admin `type:id`, `fid` clash, invariants, `KNOWN_LAYERS` vs `tileLayers.ts`, admin key vs `adminKey`), `publishConfig` (cache seconds), `accessCheck` (`isConflict`, `describeWriteFailure`). `mergeImports.spec.cjs` (AD-3) passes unchanged. `npm run create`: build ok, 239 passing.
- `tileStore.ts` and `publishRun.ts` use `#` imports and cannot be loaded by a `.cjs` spec; they were exercised with two throw-away scripts (scratchpad, not in the repo) against an in-memory fake S3 that honours `IfMatch`/`IfNoneMatch` (412/404), against the built `dist/`:
  - 8.1 with the real `dortmund` contribution (4364 tiles) plus a synthetic second Kreis `copyb` (relabelled Gemeinden/admin ids, `fid` + 2^45): A→B, B→A and both in one call give 4364 tiles, 4364/4364 byte-identical across the three orders, 4364/4364 semantically equal to the direct union; repeating the publication writes nothing and creates no backup folder; one call with both Kreise writes 4364 tiles + 2 manifests (4366 puts, each tile read/written once).
  - Small fixtures: a removed tile is deleted and a changed tile replaced, original bytes are in `<run>/z/x/y.pbf`, `run.json` has `before`/`after`; a concurrent change between read and write gives a 412, re-read and re-merge keep the foreign features; a `fid` clash aborts naming tile and id with no backup folder and no write; last feature of a Kreis gone → tile deleted.
  - 8.5 interrupted run (store fails after 1000 puts, no manifest written): the repeat reports 1000 unchanged + 3364 created and ends byte-identical to a clean run.
- 8.2 `publish dortmund --dry-run` against the real bucket (reads only): same result as 2.3 (4364 tiles new, first publication), no `out_backup` folder.
- 8.3 (maintainer approved, production): `genmap publish dortmund` created 4364 tiles under `tilesets/kataster1826/` in one run, verification of all 4364 passed, `manifests/dortmund/manifest.json` was written last; backup folder `out_backup/20261129-163214/` holds only `run.json` (nothing existed before). The second run reported "neu 0, geändert 0, unverändert 4364", read and wrote no tile and uploaded no manifest. The website does not use the tiles yet (no tilejson).
- 8.4 (maintainer approved, production, throwaway key `tilesets/kataster1826/9999/9999/9999.pbf` with the real `tileStore` functions, removed afterwards): `IfNoneMatch: '*'` on a new key writes, on an existing key gives 412 (`conflict`); a stale `IfMatch` gives 412 and leaves the content untouched; the correct `IfMatch` writes; `DeleteObject` with a stale `IfMatch` gives 412, with the right one deletes; `verifyWritten` accepts the right hash and an absent key. This closes the "unproven: `IfMatch` is honoured" item of the 2.1 review (deferred-work.md).
- Not checked: the 403 rethrow path of `tileStore` against real AWS (only covered by the `accessCheck` message specs); the final line of a no-op run says "0 unverändert" because unchanged tiles are already filtered by the manifest comparison (cosmetic).
- Warnings seen with the real data: tiles 9/266/170 (290 KB), 10/533/340 (355 KB), 11/1066/680 (225 KB) are over the 200 KB warn level (none above the 500 KB cap).

### File List

- package.json (modified), package-lock.json (modified)
- .env.example (modified)
- src/cli.ts (modified)
- src/services/utils/tileBytes.ts (new)
- src/services/utils/concurrency.ts (new)
- src/services/map/kataster/tileExportHelpers.ts (modified)
- src/services/map/kataster/tileExporter.ts (modified)
- src/services/publish/merge/tileCodec.ts (new)
- src/services/publish/merge/tileMerge.ts (new)
- src/services/publish/merge/publishRun.ts (new)
- src/services/publish/merge/dryRun.ts (modified)
- src/services/publish/merge/manifestDiff.ts (modified)
- src/services/publish/store/tileStore.ts (new)
- src/services/publish/store/accessCheck.ts (modified)
- src/services/publish/store/publishConfig.ts (modified)
- src/test/tileMerge.spec.cjs (new)
- src/test/accessCheck.spec.cjs (modified)
- src/test/publishConfig.spec.cjs (modified)
- src/test/tileExportHelpers.spec.cjs (modified)

### Change Log

- 2026-11-29: Story 2.4 implemented; first publication of dortmund and the IfMatch/IfNoneMatch check done against production with the maintainer's approval. Status: review.
