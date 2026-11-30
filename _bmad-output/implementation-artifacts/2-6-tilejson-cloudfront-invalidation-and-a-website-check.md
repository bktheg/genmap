---
baseline_commit: 3d5e9fe
---

# Story 2.6: tilejson, CloudFront invalidation and a website check

Status: done

## Story

As the maintainer,
I want the tilejson published and only the changed paths invalidated,
so that the website loads the new tileset directly and cost stays low.

## Acceptance Criteria

1. **tilejson after the tiles.** **Given** a successful tile publication (`genmap publish <kreise>`, real run), **when** the tilejson step runs, **then** `tilesets/kataster1826/tilejson.json` is written **after** the tiles and manifests, built by the same `buildTilejson(serverUrl, bounds)` (Story 1.6, `#kataster/tileLayers`) with the configured `SERVER_URL` (from `.env`, already stripped of a trailing `/`), the `vector_layers`, `minzoom` and `maxzoom` coming from the layer configuration in code, **and** `bounds` is the union of the bounding boxes in `manifests/*/manifest.json` of all Kreise in the public bucket, including the Kreise just published.
2. **Pure function of manifests and code.** **Given** two contributors with different Kreise, **when** each runs a publication on the same store state, **then** both produce a byte-identical `tilejson.json` (content depends only on the manifests, the code and `SERVER_URL`; no timestamps, no Kreis of the caller, no local data), **and** it is only uploaded when its content differs from the stored object (SHA-256 in object metadata, as for the metadata files).
3. **Invalidation of changed paths only.** **Given** a changed tilejson and/or changed metadata paths (`publishMetadata(...).changedPaths` from Story 2.5), **when** the invalidation step runs, **then** exactly these paths are invalidated in one request, never `/*`; with nothing changed nothing is invalidated.
4. **Tiles need none.** **Given** tiles carry a short `Cache-Control` (Story 2.4, `TILE_CACHE_SECONDS`), **when** they are published, **then** they are not invalidated.
5. **Website check.** **Given** the publication finished (real run with Kreise), **when** the check runs, **then** it fetches the tilejson and one published tile through the public URL (`SERVER_URL`), verifies status, gzip encoding and layer names, **and** reports in German whether the website will see the tileset.

Derived from the epic text and the existing system (the dev owns these, they are part of "working end to end"):

6. **`--dry-run`.** `genmap publish <kreise> --dry-run` additionally reports for the tilejson `neu` / `geändert` / `unverändert` (computed from the remote manifests, with the local manifests of the requested Kreise substituted, i.e. the state after a real run) and lists the paths that a real run would invalidate. It writes nothing, invalidates nothing, runs no website check. `publish --metadata --dry-run` lists the paths it would invalidate.
7. **Idempotent.** A second real run right after a successful one: tilejson `unverändert`, nothing invalidated (empty change list), the website check still runs (read-only).
8. **Safe write.** The tilejson is created with `IfNoneMatch: '*'` or replaced with `IfMatch` (ETag from the preceding `HeadObject`), like `writeMetadata`. On a conflict the whole step is **recomputed** (read the manifests again, compare, write), at most 3 attempts (the content is a pure function, so recomputing is safe and it is what AD-10 asks for); after the third conflict a German error names the key. A 403 on `HeadObject` is never treated as "missing" (see Pitfalls).
9. **Manifest validation.** Every manifest read for the bounds is parsed with `manifestDiff.parseManifest`; the `bbox` must be exactly four finite numbers with `west < east` and `south < north` (check the real order, see Dev Notes), else a German error naming the manifest key; nothing is written. A `manifests/<x>/` folder without a `manifest.json` is skipped with a German warning (not an error); a 403 on reading a manifest stops the run (`describeReadFailure`).
10. **Order and failure behaviour in the CLI.** `publish <kreise> [--metadata]` runs: tiles + manifests (2.4), tilejson, metadata (2.5), **one** invalidation for everything changed, website check. If a step throws, the invalidation still runs for the paths that were really written so far (metadata files written before an abort are collected, see Task 5) and the original error is then reported; the exit code is non-zero. An invalidation failure after successful writes is a German error that says the data **is published**, lists the paths, names the failing permission/problem and sets the exit code to 1 (nothing is rolled back, nothing is retried silently).
11. **Large changes stay cheap.** If more than 50 changed metadata paths belong to one file family (`parzellen_`, `mutterrollen_`, `haeuserbuch_`), that family is invalidated with one wildcard path (`/parzellen_*`), never `/*`. All other paths stay exact. (CloudFront charges per path above the free tier; the first real metadata upload changed 322 files.)
12. **Policy documented.** `docs/publishing-access.md`: the tilejson needs nothing new (it lives under `tilesets/kataster1826/*`); document that listing `manifests/` (`ListBucket` with prefix `manifests/`, already allowed by the condition `manifests/*`) is now used by `publish` and why, and add the new German messages worth explaining (website check result, invalidation failure).
13. **Tests.** Pure helpers have specs (union of bounds, bbox validation, invalidation path list incl. family wildcards, tilejson/tile evaluation of the website check); the I/O modules are exercised with a throw-away in-memory fake S3 + fake CloudFront + a local HTTP server standing in for `SERVER_URL`, run for real and reported honestly. `mergeImports.spec.cjs` keeps passing (AD-3).

## Tasks / Subtasks

- [x] Task 1: Pure helpers `src/services/publish/merge/tilejsonPlan.ts` (AC: 1, 2, 3, 6, 9, 11)
  - [x] No `#` imports (a `.cjs` spec cannot load them, see Testing). Functions:
    - `parseBbox(value:unknown, key:string):number[]` (validates, throws German error naming `key`).
    - `unionBounds(boxes:number[][], fallback:number[]):number[]` (min of the west/south values, max of the east/north values; empty list returns `fallback`, a copy). Rounding is **not** done here: the injected renderer rounds (`roundBounds`, 6 decimals) so the same rule as the export applies.
    - `invalidationPaths(input:{ tilejsonChanged:boolean, metadataPaths:string[] }):string[]` (tilejson path `'/' + TILEJSON_KEY`, metadata paths as given, family wildcard when more than `WILDCARD_THRESHOLD = 50` paths of one family changed, sorted by code unit `<`, no duplicates, never contains `/*`).
    - `formatTilejsonPlan(state:'new'|'changed'|'unchanged', verbose)` and `formatInvalidationPlan(paths:string[], dry:boolean):string[]` (German; the invalidation list shows the first 20 and "… und n weitere", like `metadataPlan.formatPlan`).
    - `evaluateTilejson(text:string, expected:{ serverUrl:string, layers:string[], text:string }):{ problems:string[], stale:boolean }`: JSON parse, `tiles[0]` starts with `serverUrl + '/tilesets/kataster1826/'`, `vector_layers[].id` equals the expected layer set, `stale = text !== expected.text` (only when no other problem).
    - `evaluateTile(response:{ status:number, contentEncoding:string|null, layerNames:string[]|null }, tile:string, knownLayers:string[]):string[]` (problems: status other than 200, `content-encoding` not `gzip`, no layer, a layer that is not in `knownLayers`).
  - [x] Reuse `metadataPlan.classify` for new/changed/unchanged (hash compare, remote without `sha256` is `changed`) and `metadataPlan.byCodeUnit`; do not copy them.
  - [x] Spec `src/test/tilejsonPlan.spec.cjs` (see Testing).
- [x] Task 2: Keys and store functions (AC: 1, 2, 8, 9)
  - [x] `objectKeys.ts`: add `TILEJSON_KEY = TILESET_PREFIX + 'tilejson.json'`; keys are built in this file only, never inline. Add a case to `objectKeys.spec.cjs`.
  - [x] `manifestStore.ts`: add `listRemoteManifests(store):Promise<{ kreis:string, manifest:ContributionManifest }[]>`: `ListObjectsV2Command` with `Prefix: 'manifests/'`, `Delimiter: '/'`, follow `NextContinuationToken`; for each `CommonPrefixes` entry take the Kreis id (validate with `^[a-z0-9_-]+$`, else skip with a German warning), read `manifestKey(kreis)` via the existing `readRemoteManifest` (`null` = no manifest: warn and skip). A 403 on `ListObjectsV2` or `GetObject` throws `describeReadFailure(…)`. Sorted by Kreis id (code unit). Read with `forEachLimit(…, 4, …)`.
  - [x] New `store/tilejsonStore.ts` (`#` imports allowed, thin): `headTilejson(store)` and `writeTilejson(store, bytes, sha256, etag|null)` as `metadataStore.headMetadata`/`writeMetadata`, but key `TILEJSON_KEY`, `ContentType: 'application/json'`, `CacheControl: 'no-cache'`, `Metadata:{sha256}`. Do not duplicate more than needed: if cleaner, generalise `metadataStore` to take a **key** instead of a file name (`headObject(store, key)`, `writeObject(store, key, …)`) and let the metadata and tilejson code call it; keep the exported signatures of `headMetadata`/`writeMetadata` working so 2.5 specs and `metadataRun` stay unchanged.
- [x] Task 3: Orchestration `src/services/publish/merge/tilejsonRun.ts` (AC: 1, 2, 6, 7, 8, 9)
  - [x] `publishTilejson(store, { dryRun, local, renderTilejson, worldBounds })` → `{ state:'new'|'changed'|'unchanged', written:boolean, bytes:Buffer, text:string }`.
    - `local`: the `ContributionManifest[]` of the requested Kreise, used **only** in dry run to replace the remote manifest of the same Kreis (state after a real run). In a real run it is ignored (the just-written manifests are read back from the bucket, which is also what the other contributor would see).
    - `renderTilejson(bounds:number[]):string` is **injected by `cli.ts`** (`tilejsonText(buildTilejson(serverUrl, roundBounds(bounds)))`): `merge/` must not import `#kataster/*` (AD-3, `mergeImports.spec.cjs`). `worldBounds` is passed in for the same reason (empty manifest list; should not happen after a publish, warn if it does).
    - Steps per attempt: `listRemoteManifests`, substitute locals (dry run), `unionBounds`, render, `sha256Of(Buffer.from(text))`, `headTilejson`, `classify`; dry run returns here; `unchanged` returns without writing; otherwise write conditionally; on `conflict` start the next attempt (max 3) and warn in German; after a write read the object back (`headTilejson`) and compare `sha256` and `contentLength`, else throw.
  - [x] Manifests are the only input of `bounds`. Do not read tile data or the local DB; do not use the local contribution manifests in a real run.
- [x] Task 4: Invalidation `src/services/publish/store/invalidation.ts` (AC: 3, 4, 10, 11)
  - [x] `invalidatePaths(store, paths:string[]):Promise<string|null>`: `CreateInvalidationCommand` on `store.config.distributionId`, `InvalidationBatch: { CallerReference: 'genmap-' + Date.now() + '-' + random hex, Paths: { Quantity, Items } }`; returns the invalidation id for the log (`consola.info`). `paths` empty returns `null` without a call. Every path must start with `/`, contain no `*` except as the last character, and not equal `/*` (throw otherwise: programming error guard).
  - [x] Failure: throw a German error from `accessCheck` (`classifyAwsError`/`problemMessage`, `denied` names `cloudfront:CreateInvalidation`); `NoSuchDistribution` -> "bitte AWS_CLOUDFRONT_DISTRIBUTION_ID prüfen" (same wording as `accessProbe.checkInvalidation`; reuse, do not copy the text).
  - [x] Use the Store's existing `cloudFront` client. No change to `s3Client.ts`.
- [x] Task 5: Collect partially written metadata paths (AC: 10)
  - [x] `metadataRun.ts`: add optional `writtenPaths?:string[]` to `MetadataOptions`; push `'/' + name` for every successfully written file (also when the run later throws). Existing behaviour and results unchanged; extend the throw-away script check, not the pure spec.
- [x] Task 6: Website check `src/services/publish/merge/siteCheck.ts` (AC: 5, 7)
  - [x] `checkSite(options:{ serverUrl, expectedTilejsonText, layers:string[], tile:string|null, timeoutMs?:number }):Promise<{ ok:boolean, stale:boolean, lines:string[] }>` using the global `fetch` (Node 24) with `AbortSignal.timeout(timeoutMs ?? 15000)` and header `Accept-Encoding: gzip`. No cookies, no credentials, plain `GET` of `serverUrl + '/' + TILEJSON_KEY` and `serverUrl + '/tilesets/kataster1826/' + tile + '.pbf'`.
  - [x] Note: `fetch` transparently decompresses; the **header** `content-encoding` is still visible and is the check for gzip, the body is then the raw tile, decode it with `tileCodec.decodeTile` (not `gunzipTile`) and take `Object.keys(...)` as layer names. A decode error is a problem ("Kachel nicht lesbar").
  - [x] Which tile: the first tile in `manifestDiff.byTile` order among the tiles written by this run at the highest zoom; if nothing was written, the same rule (highest zoom, first in tile order) over the tiles of all requested Kreise's local manifests; if no tile exists, skip the tile check with a German note. (Deterministic, no randomness.)
  - [x] Result text in German: `ok` -> "Die Webseite sieht das Kachelset: tilejson und Kachel <z/x/y> sind über <SERVER_URL> erreichbar (gzip, Ebenen: …)."; `stale` (tilejson reachable but still the old content) -> **warning**, exit code unchanged, with "Die Auffrischung der Auslieferung läuft möglicherweise noch, bitte in einigen Minuten erneut prüfen"; any other problem -> error lines and exit code 1. Network errors/timeouts name the URL.
  - [x] Never fails the already finished publication: the data is written; the check only reports. Exit code 1 for problems so the maintainer notices.
- [x] Task 7: CLI (AC: 1, 3, 6, 10)
  - [x] `src/cli.ts` `publish`: inside the tile block, after `publishRun.publishRun` (real run): `tilejsonRun.publishTilejson(store, { dryRun: false, local: [], renderTilejson, worldBounds })` where `renderTilejson = bounds => tilejsonText(buildTilejson(store.config.serverUrl, roundBounds(bounds)))` using `#kataster/tileLayers` and `#kataster/tileExportHelpers` (these imports live in `cli.ts` only). In the dry run (`dry`) call it with `dryRun: true, local: results.map(r => r.local)` and print the plan lines.
  - [x] Replace the info line "tilejson wird erst von einem späteren Schritt veröffentlicht, …" (it would now lie). Keep `Die Metadaten gehen mit --metadata.` only when `--metadata` is absent.
  - [x] Keep one `changed` collector: `tilejson.written` -> `/tilesets/kataster1826/tilejson.json`; metadata via `writtenPaths` (Task 5) and `metadata.changedPaths`. After the metadata part (also when something threw: use `try { … } finally { await invalidate… }` around the whole real run and rethrow the original error; if both the run and the invalidation fail, report the run error first and the invalidation error second), call `invalidation.invalidatePaths(store, tilejsonPlan.invalidationPaths(...))` once. In `--dry-run` print `formatInvalidationPlan(paths, true)` instead.
  - [x] After the invalidation (real run with Kreise only): `siteCheck.checkSite(...)`; print its lines with `consola.success`/`warn`/`error`, set `process.exitCode = 1` on problems.
  - [x] `publish --metadata` without Kreise: no tilejson step and no website check, but the invalidation of changed metadata paths runs (and the reminder of 2.5 stays).
  - [x] The existing `try`/`finally { s3Client.destroyStore() }` and the final `catch` stay; `process.exitCode`, never `process.exit()`.
- [x] Task 8: Docs (AC: 12)
  - [x] `docs/publishing-access.md`: short German addition under the policy hints (listing `manifests/` is used to compute the tilejson `bounds`; the tilejson needs no new statement; invalidation is `cloudfront:CreateInvalidation`, already in the policy, and `publish-check` probes it). Add a short "Was `publish` am Ende meldet" explanation (website check ok / still old / unreachable). Mention that the tilejson contains the real `SERVER_URL` (mapbox-gl does not substitute `{{SERVER_URL}}`) while `export-tiles` keeps the placeholder for local use.
  - [x] Check whether 2.4/2.5 documented `publish` elsewhere (`README.md`, `docs/`); extend that place, do not invent a new file.
- [x] Task 9: Verify for real (AC: 1–13)
  - [x] 9.1 `npm run create`; report the number of passing specs (248 after 2.5, plus the new ones).
  - [x] 9.2 Throw-away script in the scratchpad (not in the repo), against the built `dist/`, with an in-memory fake S3 (`HeadObject`, `GetObject`, `PutObject` with `IfMatch`/`IfNoneMatch`/metadata, `ListObjectsV2` with `Delimiter`/`CommonPrefixes`/pagination), a fake CloudFront (records `CreateInvalidation` batches) and a local `http.createServer` as `SERVER_URL` (serves gzip tile with `Content-Encoding: gzip`, the tilejson, optionally the old content or a 404). Checks: two Kreise in the store -> `bounds` is their union, byte-identical result when run from "contributor A" and "contributor B" views (different local data, same store); second run `unchanged`, no PUT, no invalidation call; changed manifest -> `changed`; remote tilejson without `sha256` -> `changed`; 412 on the first PUT -> recompute and succeed, three 412 -> German error naming the key; 403 on head -> abort, never `new`; manifest folder without `manifest.json` warns; invalid `bbox` aborts without writing; invalidation contains exactly tilejson + changed metadata paths, never `/*`; 60 changed `parzellen_*` files -> one `/parzellen_*`; invalidation failure (`AccessDenied`) -> German error, exit code 1, writes intact; metadata run that aborts after some writes still invalidates the written ones; website check: ok, stale tilejson (warning, not an error), missing `Content-Encoding: gzip` (error), unknown layer (error), 404 (error), unreachable (error with URL); `--dry-run` makes no PUT and no invalidation.
  - [x] 9.3 `genmap publish <kreis> --dry-run` against the real bucket (reads only: manifests, tiles, `HeadObject`): report tilejson state and the invalidation list. Do not run anything that writes or invalidates.
  - [x] 9.4 **Real write and real invalidation only after the maintainer's explicit go-ahead** (`.env` is production, memory `feedback_live_website`). The tilejson goes to a **new** key (`tilesets/kataster1826/tilejson.json`) that the website does not use yet (AD-9), so the risk is low, but the invalidation is a billed write on the live distribution: ask first, then run once with a metadata-free `publish <kreis>` (expect: tilejson `new`, one invalidation with exactly one path), then once more (expect: `unchanged`, no invalidation), then the website check result. Report what was and was not run.
  - [x] 9.5 Say in the completion notes: does `Cache-Control: no-cache` on the tilejson make a changed file visible at the edge without waiting for the invalidation (check by fetching twice through `SERVER_URL`)? How long did the check see the old copy, if at all?
- [x] Task 10: Housekeeping
  - [x] No version bump (no file format changes: the tilejson is new but derived; if the maintainer wants it versioned, note it). Update `deferred-work.md` only with real leftovers (see Dev Notes: `publish-verify` must ignore `tilejson.json`). Fill Dev Agent Record and File List honestly.

## Dev Notes

### Scope boundary (what this story does NOT do)

- No `publish-verify`, no `publish-restore` (2.7). No ownership/Kreis warning (3.1), no id-clash detection (3.2), no restricted-user proof (3.4). No fragments or new metadata format (Epic 4). No change to the tile merge, the contribution format, the manifests or `genmap metadata`. No new `.env` variable.
- No invalidation of tiles (AC 4), no `/*`, no standalone `invalidate` command, no retry of a failed invalidation (the maintainer gets the exact path list). No deletion of stale remote metadata files (deferred in 2.5).
- The frontend switch to the new tilejson URL is the maintainer's cutover (AD-9); this story only makes the tilejson available. The old Mapbox pipeline is untouched.

### Current state of the files you touch (read before editing)

- `src/cli.ts` `publish [kreise]` (lines ≈ 187–265): validates ids, `warnAboutOverriddenVariables()`, creates the store, `confirmWith(question)` closure, tile block (`dryRun.dryRun` -> `formatDiff` -> either "Trockenlauf beendet" or `publishRun.publishRun` -> success line -> backup info -> **the info line about the later tilejson step (replace)**), then the `metadataDir` block (`metadataRun.publishMetadata(...)`, `consola.debug` of `changedPaths`), `finally { s3Client.destroyStore() }`, outer `catch` -> `consola.error`, `process.exitCode = 1`. Preserve all behaviour of both parts. The 2.5 code logs `changedPaths` only in `debug`; they are now consumed by the invalidation.
- `src/services/publish/store/metadataStore.ts`: `headMetadata`, `writeMetadata` (conditional PutObject, `Cache-Control: no-cache`, `Metadata.sha256`, 403 never "missing", `describeReadFailure`/`describeWriteFailure`): the pattern to copy or generalise.
- `src/services/publish/store/manifestStore.ts`: `readRemoteManifest(store, kreis)` (null if missing, parsed with `manifestDiff.parseManifest`): extend with the list function.
- `src/services/publish/store/accessProbe.ts` `checkInvalidation`: shows how `CreateInvalidationCommand` is called and which error names mean what; its probe uses an invalid path on purpose. The real call must use valid paths.
- `src/services/publish/store/objectKeys.ts`: key builders only here.
- `src/services/publish/merge/metadataPlan.ts` (`classify`, `byCodeUnit`, `changedPaths`), `metadataRun.ts` (`publishMetadata`, `MetadataOptions`, `MetadataResult.changedPaths`), `publishRun.ts` (`RunResult` has counts, manifests written and `backupDir`, **not** the list of written tiles: add `writtenTiles:string[]` to `RunResult` — each written tile name is already collected as `writtenTiles` inside `publishRun`; return it, sorted by `manifestDiff.byTile`, for the website check; extend nothing else).
- `src/services/map/kataster/tileLayers.ts` `buildTilejson(serverUrl, bounds, tilePath='tilesets/kataster1826')` (`tiles: ['<serverUrl>/<tilePath>/{z}/{x}/{y}.pbf']`; layers and zoom range from `LAYERS`/`MAX_ZOOM`); `tileExportHelpers.ts` `tilejsonText(obj)` = `JSON.stringify(obj, null, 4) + '\n'`, `roundBounds` (6 decimals). **Same two functions as `export-tiles` and the preview, do not write a second tilejson builder.**
- `src/services/publish/merge/tileMerge.ts` `KNOWN_LAYERS` (seven layer names): the expected layer set of the website check. Check that it equals `LAYERS.map(l => l.name)`; add a spec case in the spec that may import both (the `.cjs` specs can load `tileLayers.ts`, it has no `#` imports) if it is cheap.
- `contributionManifest.ts`: `ContributionManifest.bbox:number[]` set from `tileExporter.tileDataBounds(kreis)` (contribution.ts line ≈ 93). **Verify the order and unit** (degrees `[west, south, east, north]` as in tilejson `bounds`, same helper as the export bounds) before writing `parseBbox`; if it differs, convert explicitly and say so in the notes.
- `docs/publishing-access.md`: policy and messages (add the new items, keep the style).

### Design decisions already taken (do not re-open)

- **Real `SERVER_URL` in the published tilejson**, not `{{SERVER_URL}}` (confirmed by the maintainer 2026-11-29: the old upload script replaced the placeholder with `sed "s|{{SERVER_URL}}|$SERVER_URL|g"` before `aws s3 cp`, so the bucket always held the real URL; the placeholder was only a local/upload-time convention and is not needed in the bucket). The epic text says "with the configured `SERVER_URL`"; FR9 says the placeholder follows the "existing convention", but mapbox-gl loads a `url` source as is and substitutes nothing, so a placeholder would break the website that "loads the new tileset directly". `export-tiles` keeps the placeholder for local use. If two contributors have different `SERVER_URL` values the files differ and ping-pong; they must be equal (it is the public address). Mention this in the docs.
- **bounds from manifests only** (AD-15): the union of all bounding boxes in the public bucket, so the file is identical for every contributor. Not from the local DB, not from tiles.
- **`Cache-Control: no-cache` on the tilejson** (as manifests and metadata): browsers and CloudFront revalidate by ETag, the invalidation is belt and braces. See the verified facts below.
- **One invalidation request** per run for everything changed; a failed invalidation does not undo writes.
- **Conditional write + bounded recompute** for the tilejson (AD-10). Metadata files stay "abort on conflict" (3.3).
- **Website check is read-only and reports**; it never writes and never aborts the publication retroactively.

### Pitfalls

- `lib` is `es2017`: no `Object.fromEntries`, `flat`, `replaceAll`, no `Array.prototype.at`. `strictNullChecks` off, `noImplicitReturns` on. Path aliases only, namespace imports, `consola` with German messages, `process.exitCode`, never `process.exit()`. 4-space indent, no semicolons in `publish/` (except `contributionManifest.ts`). Global `fetch`/`AbortSignal.timeout` are fine on Node 24 but check `tsconfig` `lib`/`@types/node` (add the minimal local typing instead of changing `lib`).
- `.cjs` specs cannot load modules with `#` imports (`ERR_MODULE_NOT_FOUND`): `tilejsonPlan.ts` must be import-free (give it the constants it needs as parameters or local consts; `TILEJSON_KEY` is duplicated in the test only as a string literal check against `objectKeys`). `tilejsonStore.ts`, `tilejsonRun.ts`, `siteCheck.ts`, `invalidation.ts` are verified through the throw-away script. `mergeImports.spec.cjs` forbids `database`, `#kataster`, `publish/contribution/contribution'`, `tileExporter`, `gemeindeType` in `merge/` imports (also in `tilejsonRun.ts` and `siteCheck.ts`): inject instead of importing.
- `HeadObject`/`GetObject` of a missing key without `s3:ListBucket` returns **403**, not 404. The policy allows `ListBucket` for the prefixes `tilesets/kataster1826/*` and `manifests/*`, so for the tilejson key and the manifests a restricted user gets a proper 404; listing `manifests/` with `Prefix: 'manifests/'` satisfies the condition. Restricted-user behaviour cannot be proven now (Story 3.4); say so in the notes. A 403 must stop the run, never mean "new".
- `ListObjectsV2` with `Delimiter: '/'` returns Kreis folders in `CommonPrefixes` (`manifests/dortmund/`), plus possibly objects directly under `manifests/` (ignore them). Follow `IsTruncated`/`NextContinuationToken`.
- The manifests of Kreise that have **no** done data never appear (no manifest is written); a Kreis that was removed from the bucket by hand simply drops out of the union.
- `bounds` must be rounded exactly like in `export-tiles` (`roundBounds`), else the same data gives different bytes in `export-tiles` and `publish`.
- Byte stability: render with the same `JSON.stringify(…, null, 4) + '\n'` as `tilejsonText`; no `Date`, no key reordering. Hash the **bytes** that are uploaded.
- CloudFront invalidations are asynchronous (status `InProgress` for up to minutes): the website check right after may legitimately see the old copy of an invalidated file. That is why `stale` is a warning. CloudFront's **free** tier is 1000 paths per month; paths are charged per path, wildcard counts as one. A request holds at most 3000 paths.
- CloudFront invalidation paths are case-sensitive, must start with `/`, and a `*` is only allowed at the end. Our file names are limited to `[A-Za-z0-9_.-]` (2.5), no encoding needed. The CloudFront API is global (`us-east-1`, already configured in `createCloudFrontClient`).
- The distribution uses the managed cache policy `CachingOptimized` (min 1 s, default 24 h, max 1 year), `Compress` on, and the query string is **not** part of the cache key (live check in 2.5). So a tile with `max-age=3600` can be served up to an hour from the edge after it was overwritten: that is the accepted trade-off of AC 4 (deferred 2.4 note: "No CloudFront invalidation after overwriting tiles that carry max-age caching").
- `fetch` follows redirects by default; `redirect: 'manual'` is not needed, but report the final status. A CloudFront error page for a missing tile is a 403 or 404 depending on the origin setup: report the status text, do not guess.
- Windows/Dropbox: the throw-away script and `out_kreise`/`out_metadata` live in Dropbox folders; never move files, tolerate `EBUSY`/`EPERM` with a German message (existing helpers already do).
- Live website: `.env` is production. Dry runs, `HeadObject`, `GetObject`, `ListObjectsV2` and plain GETs of the public URL are read-only and fine. A `PutObject`, a `DeleteObject` and a `CreateInvalidation` are writes: ask before 9.4.
- `publish` without `--yes` already asks once per part (tiles, metadata); the tilejson and invalidation steps do **not** ask again (they are consequences of the confirmed tile publication). The paths to invalidate depend on what was really written, so print them after the writes (real run) and in the dry run (as a preview).

### Architecture requirements

- AD-3 (merge imports no DB/`map/kataster` module: inject renderer), AD-5 (byte-stable, delta by hash of stored bytes), AD-9 (new paths only, Mapbox untouched), AD-10 (conditional writes, recompute on 412), AD-11 (one command, German, `.env` only), AD-15 (the manifests carry the bounding boxes, `bounds` is their union; manifest uploaded last, tilejson after it), FR9, FR13, NFR3, NFR4 (no new permissions needed), NFR6.
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.6, #Story 1.6; architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-3, #AD-5, #AD-10, #AD-15, Deferred "Cache and invalidation"; docs/publishing-access.md]

### Testing standards

- Mocha + Chai `expect`, specs `src/test/*.spec.cjs` requiring TypeScript through `ts-node/register`. New spec `tilejsonPlan.spec.cjs`: `parseBbox` (valid, wrong length, `NaN`/string/`Infinity`, `west >= east`, `south >= north`, error text names the key), `unionBounds` (single box, several, empty -> fallback copy, order independence), `invalidationPaths` (tilejson only, metadata only, both, duplicates removed, sorted by code unit, 50 vs 51 files of one family -> exact vs wildcard, other families untouched, never `/*`, `admin.json` etc. stay exact), `evaluateTilejson` (ok, wrong `tiles` prefix, missing layer, extra layer, stale vs problem precedence), `evaluateTile` (200+gzip+known layers ok; 404; no `gzip`; no layers; unknown layer), `formatInvalidationPlan` truncation. Extend `objectKeys.spec.cjs` (`TILEJSON_KEY`) and, if cheap, a case that `KNOWN_LAYERS` equals the names in `LAYERS`.
- No mocking framework, no new test dependency. Deterministic, independent of locale, `KATASTER_PATH` and network. `npm run create` (build + test) is the gate; 248 specs passed after 2.5.
- [Source: project-context.md#Testing Rules]

### Project Structure Notes

- New: `merge/tilejsonPlan.ts`, `merge/tilejsonRun.ts`, `merge/siteCheck.ts`, `store/tilejsonStore.ts` (or the generalised `metadataStore`), `store/invalidation.ts`, spec `tilejsonPlan.spec.cjs`. Modified: `cli.ts`, `objectKeys.ts`, `manifestStore.ts`, `metadataRun.ts` (collector), `publishRun.ts` (`RunResult.writtenTiles`), `docs/publishing-access.md`, specs `objectKeys.spec.cjs`.
- No variance from the architecture layers (`merge/`, `store/`, CLI wiring only in `cli.ts`).

### Previous Story Intelligence

- **2.5** (commit `3d5e9fe`): `metadataStore`/`metadataRun` are the template (hash first, conditional write, read-back verification, German key-naming errors, plan -> confirm -> write -> verify). Review findings to avoid repeating: check the confirm/TTY conditions **before** anything is written (already in `cli.ts`); keep the plan output honest about every category; run the byte-stability check (the review found `eigentuemer.json` flipping between runs; fixed in `metadataJsonWriter`); do not tick tasks that the completion notes contradict; run the throw-away script for real. `changedPaths` is documented as "available to the invalidation step of Story 2.6" and is **only logged at debug level today**: this story consumes it.
- **2.4** (`85b8783`): `publishRun` phases and the manifest-last rule; `RunResult`; `forEachLimit` stops after the first failure; no SlowDown backoff (deferred); tiles carry `Cache-Control: max-age=<TILE_CACHE_SECONDS>`.
- **2.3:** `.cjs` specs cannot load `#` imports; use `Object.prototype.hasOwnProperty.call` for name-keyed lookups; validate remote data; throw German errors naming the key outside generic `try/catch` wrappers; 403 vs 404 without `ListBucket`.
- **2.1:** only `.env` credentials; `publish-check` already probes `cloudfront:CreateInvalidation` (invalid path on purpose) and write access under `tilesets/kataster1826/`; no new probe needed for the tilejson (same prefix). Unproven: that CloudFront authorises before validating, `NoSuchDistribution` shows as `AccessDenied` for restricted users (Story 3.4).

### Git Intelligence

Recent commits are small, English, direct to `main`: `3d5e9fe` (2.5: `publish --metadata`, `metadataPlan`/`Run`/`Store`), `85b8783` (2.4: tile merge and `publishRun`), `b42c75b` (dry run), `6b15c91`, `b4b6a64`. Follow the style of `3d5e9fe`: one commit for the story with the `Co-Authored-By` trailer, committed to `main` only.

### Latest Technical Information

- `@aws-sdk/client-cloudfront` ^3.1179.0 (already a dependency): `CreateInvalidationCommand({ DistributionId, InvalidationBatch: { CallerReference, Paths: { Quantity, Items } } })` -> `{ Invalidation: { Id, Status } }`. `CallerReference` must be unique per request, otherwise a repeated request with a different batch is rejected (`InvalidationBatchAlreadyExists`/`BatchAlreadyExists`).
- `@aws-sdk/client-s3` ^3.1179.0: `ListObjectsV2Command({ Bucket, Prefix, Delimiter, ContinuationToken })` -> `{ CommonPrefixes:[{Prefix}], Contents, IsTruncated, NextContinuationToken }`.
- Node 24: global `fetch` (undici) decompresses `gzip`/`br` bodies and keeps the `content-encoding` header readable; `AbortSignal.timeout(ms)` available.

### Verified facts about the live setup (from 2.5, 2026-11-29)

- Objects uploaded by the old script have no `Cache-Control`; the 2.5 upload replaced the metadata files with `Cache-Control: no-cache`, `Metadata.sha256`.
- Distribution uses `CachingOptimized` (`658327ea-f89d-4fab-a63d-7e88639e58f6`: min 1 s, default 24 h, max 1 year), `Compress` on, the query string is not in the cache key. With `no-cache` on the object CloudFront keeps it only for the 1 s minimum, so a new upload is visible almost at once even without an invalidation. Task 9.5 confirms this for the tilejson.
- Not checked yet (do it read-only in 9.3): whether `manifests/<kreis>/manifest.json` objects exist in the live bucket at all (they exist only after a real tile publication of Story 2.4; if the maintainer has not published tiles for real, the union is empty and the dry run says so: report it, do not invent bounds).

### Open questions for the maintainer (do not block the dev)

- Failed invalidation: chosen to exit with code 1 and print the paths; no automatic retry or separate command. A `publish-invalidate <paths>` command can be added later if it ever happens.

### Project Context Reference

All rules of `_bmad-output/project-context.md` apply: path aliases (no `../`), namespace imports, `consola` with German messages, no `database.close()` in handlers, ESM only (the `.cjs` specs are the existing exception), no relative imports between source files, no `console.log`, parameterised SQL (not needed here, no DB access in this story).

### Review Findings

- [x] [Review][Decision] Website-check fallback tile — resolved (a) 2026-11-30: highest zoom stays (only there all layers can occur); the spec wording "first tile in order" is corrected, see the patch below.
- [x] [Review][Decision] Task 9.2 / 9.5 ticked although the notes contradict them — decided (b): run read-only checks. Done 2026-11-30: `publish --metadata --dry-run` and `publish dortmund --dry-run` (exit 0, nothing written/invalidated, tilejson `unverändert`, "nichts zu tun"). Still open and not read-only (needs the maintainer's OK or a mock): invalidation failure gives exit 1 with writes intact, metadata abort still invalidates written paths, 9.5 visibility without waiting. Completed later the same day with the maintainer's OK: the CLI failure paths against a local mock, 9.5 with a test object on the live bucket (see Completion Notes).
- [x] [Review][Patch] Correct the spec wording for the fallback tile (Task 6 "which tile"): highest zoom, first in tile order, also for the fallback [story file]
- [x] [Review][Patch] Tilejson written but the read-back check throws, so it is never invalidated [src/services/publish/merge/tilejsonRun.ts:55, src/cli.ts:~284] — `tilejsonChanged` is set only after `publishTilejson` returns. After a successful PUT followed by a mismatch, the CDN keeps the old tilejson without a warning (AC 10). Report the write through an out-parameter like `writtenPaths`.
- [x] [Review][Patch] `pickCheckTile` uses `Math.max.apply` over all candidate tiles [src/services/publish/merge/tilejsonPlan.ts:~85] — with a very large tile list (fallback `Object.keys(results[0].local.tiles)`) this throws `RangeError: Maximum call stack size exceeded` after the tilejson is written and skips the metadata step. Use a loop/reduce; also drop NaN zooms and return null for an empty result.
- [x] [Review][Patch] Website-check fallback only looks at `results[0]` [src/cli.ts:~290] — if the first Kreis has no tiles but others do, the tile check is skipped. Flatten the tile keys of all `results`.
- [x] [Review][Patch] "ok" line claims gzip when no tile was checked [src/services/publish/merge/siteCheck.ts:~100] — with `tile === null` gzip is never verified, and the "no tile" note is glued onto the success line. State it as a separate note without the gzip claim (AC 5).
- [x] [Review][Patch] Site check after a failed invalidation says "Auffrischung läuft möglicherweise noch" [src/cli.ts:~326] — when `invalidationError` is set the invalidation never started; use a different message or skip the stale hint.
- [x] [Review][Patch] Invalidation paths are not URL-encoded [src/services/publish/store/invalidation.ts] — a metadata file name with a space or non-ASCII character is sent as-is; CloudFront expects encoded paths. Apply `encodeURI` per path (keep a trailing `*`).
- [x] [Review][Patch] `entry.Prefix` may be undefined [src/services/publish/store/manifestStore.ts:~265] — add `if( !entry.Prefix ) continue`.
- [x] [Review][Patch] Style slips [src/cli.ts] — body of the new `try {` is not indented (4-space rule); unused `i` in `check.lines.forEach((line, i)`.
- [x] [Review][Defer] More than 3000 invalidation paths in one request are not chunked [src/services/publish/merge/tilejsonPlan.ts:56] — deferred, only the three metadata families are wildcarded; realistic volume is ~322 paths.
- [x] [Review][Defer] Site check follows redirects silently and does not report `br` vs missing encoding separately [src/services/publish/merge/siteCheck.ts] — deferred, low risk.
- [x] [Review][Defer] Site check is skipped whenever an earlier step threw [src/cli.ts] — deferred, spec is silent.
- [x] [Review][Defer] I/O paths (`publishTilejson` retry loop, `listRemoteManifests`, `invalidatePaths`, `checkSite`) have no unit tests; `pickCheckTile` duplicates `byTile` ordering [src/test/tilejsonPlan.spec.cjs] — deferred.

## Dev Agent Record

### Agent Model Used

claude-sonnet-5-5

### Debug Log References

- Throw-away script `check26.mjs` (scratchpad, not in the repo) against `dist/`: 45 checks, all passed.

### Completion Notes List

- `npm run create`: build ok, **271 specs passing** (248 before, 23 new in `tilejsonPlan.spec.cjs` plus one case in `objectKeys.spec.cjs`). `mergeImports.spec.cjs` keeps passing; `KNOWN_LAYERS` equals `LAYERS` names (new spec case).
- Implemented: `tilejsonPlan.ts` (pure, import-free; also `pickCheckTile`), `tilejsonRun.ts` (recompute up to 3 attempts, conditional write, read-back check), `siteCheck.ts`, `invalidation.ts` (one request, `/*` and malformed paths rejected, German errors), `manifestStore.listRemoteManifests`, `metadataStore.headObject/writeObject` (generalised, `headMetadata/writeMetadata` unchanged), `TILEJSON_KEY`, `RunResult.writtenTiles`, `MetadataOptions.writtenPaths`, CLI wiring (tiles, tilejson, metadata, one invalidation in all cases also after an error, website check), docs.
- bbox order verified: `tileDataBounds` returns `[west, south, east, north]` in degrees, same as tilejson `bounds`; no conversion needed. `tileExporter.WORLD_BOUNDS` is now exported for the CLI.
- Throw-away script (fake S3 incl. pagination/412/403, fake CloudFront, local HTTP server as `SERVER_URL`): union of three manifests, byte-identical result for a second contributor, second run `unchanged` without PUT, changed manifest, remote without sha256 -> changed, one 412 recovered, three 412 -> German error naming the key, 403 on head and on listing aborts, invalid bbox aborts without writing, empty store -> world bounds with warning, folder without manifest skipped, invalidation exact paths / 60 files -> `/parzellen_*` / `/*` and bad paths rejected / `AccessDenied` and `NoSuchDistribution` German errors, metadata abort after two writes keeps `writtenPaths`, website check ok / stale (warning) / no gzip / unknown layer / 404 tile / 404 tilejson / unreachable with URL.
- **CLI flow checked afterwards (review, 2026-11-30):** the built CLI was run with a preload that replaces `S3Client.send` and `CloudFrontClient.send` by an in-memory fake (unknown commands and buckets throw), fake credentials, a `.env` in an own working directory and a local HTTP server as `SERVER_URL` (throw-away, scratchpad, removed afterwards). `publish dortmund --metadata --yes`: (a) `CreateInvalidation` answers `AccessDenied` -> German error "Die Daten sind veröffentlicht, aber die Auffrischung … fehlgeschlagen" with all four paths, **exit 1**, writes intact (4369 PUTs), website check still ran ok; (b) a metadata PUT fails with HTTP 500 after two were written -> the invalidation still ran for exactly the two written metadata files plus the tilejson, then the German abort message, **exit 1**, no website check; (c) normal run -> one invalidation with 4 exact paths, exit 0, website check ok; (d) `--metadata --dry-run` against the empty fake store -> 0 PUTs, 0 invalidations, lists the 4 paths, exit 0. Restricted-user behaviour (403 vs 404 for listing) is still unproven until Story 3.4.
- 9.3 real dry run (read-only): `publish dortmund --dry-run` -> 4364 tiles unchanged, `tilejson: neu`, would invalidate `/tilesets/kataster1826/tilejson.json`. `publish --metadata --dry-run` -> 36 changed, 286 unchanged, would invalidate 36 exact paths (below the wildcard threshold).
- 9.4 real run, with the maintainer's go-ahead (2026-11-29): `genmap publish dortmund --yes` wrote the new `tilesets/kataster1826/tilejson.json`, one invalidation with exactly one path (`IBCKVT89WVAQBXOIJP4S719BX4`), website check ok via `https://dortmund1826.de` (tile 16/34085/21780, gzip, layers `kataster_areas_1826v2`, `kataster_admin_1826v1`). Second run: `tilejson: unverändert`, no invalidation, website check ok again. Metadata was not published (`--metadata` not used). Union of manifests currently has only Kreis `dortmund` in the bucket, so `bounds` equals its bbox.
- 9.5 (checked 2026-11-30 with the maintainer's OK): wrote a test object `tilesets/kataster1826/.visibility-test.json` (same headers as the tilejson: `Cache-Control: no-cache`, `application/json`, no invalidation) to the live bucket, fetched it twice through `SERVER_URL` (first `Miss from cloudfront`, then `Hit from cloudfront`, so it was cached), overwrote it with different content and fetched again: the **first read after the write already returned the new content** (`Miss from cloudfront`, 141 ms after the PUT returned, 0 stale reads). So a changed tilejson is visible at the edge without waiting for an invalidation (consistent with the 1 s minimum TTL of `CachingOptimized`); the invalidation is a safety net. The test object still exists in the bucket (genmap has no delete permission by design); remove it by hand if wanted.
- No version bump (no format change). No `deferred-work.md` entry written; leftover for 2.7: `publish-verify` must ignore `tilejson.json`.
- Line endings: the repo mixes LF and CRLF files; edited files keep their original endings.

### File List

- src/services/publish/merge/tilejsonPlan.ts (new)
- src/services/publish/merge/tilejsonRun.ts (new)
- src/services/publish/merge/siteCheck.ts (new)
- src/services/publish/store/invalidation.ts (new)
- src/test/tilejsonPlan.spec.cjs (new)
- src/cli.ts
- src/services/map/kataster/tileExporter.ts (export `WORLD_BOUNDS`)
- src/services/publish/merge/metadataRun.ts (`writtenPaths`)
- src/services/publish/merge/publishRun.ts (`RunResult.writtenTiles`)
- src/services/publish/store/accessProbe.ts (export `NO_SUCH_DISTRIBUTION`)
- src/services/publish/store/manifestStore.ts (`listRemoteManifests`)
- src/services/publish/store/metadataStore.ts (`headObject`, `writeObject`)
- src/services/publish/store/objectKeys.ts (`TILEJSON_KEY`)
- src/test/objectKeys.spec.cjs
- docs/publishing-access.md
- _bmad-output/implementation-artifacts/sprint-status.yaml

### Change Log

- 2026-11-29: Story created (ready-for-dev).
- 2026-11-29: Implemented tilejson publication, one-request invalidation, website check, CLI wiring, docs and specs; real run on dortmund done (status review).
