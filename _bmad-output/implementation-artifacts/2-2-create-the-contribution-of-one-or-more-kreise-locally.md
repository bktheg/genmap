---
baseline_commit: 2fa51df56ad007f95cf1729d3d9e6066c4cd3e25
---

# Story 2.2: Create the contribution of one or more Kreise locally

Status: done

## Story

As the maintainer,
I want `genmap publish-prepare <kreis>[,<kreis>…]` to render the tiles of my Kreise into a local folder,
so that I can inspect exactly what will be merged into the public tiles.

## Acceptance Criteria

1. **Given** a comma-separated list of Kreis ids, **when** the command starts, **then** every id is validated (it exists in the Gemeinde definitions and has at least one done Gemeinde) before anything is rendered or written, **and** an unknown id aborts with a German message listing the known ids.
2. **Given** valid Kreise, **when** the command runs, **then** for each Kreis it writes `KATASTER_PATH/out_kreise/<kreis>/<z>/<x>/<y>.pbf` (gzip) for every non-empty tile, holding only the features of that Kreis's done Gemeinden, using the renderer of Story 1.5 with a Kreis filter, **and** the admin layer contains the borders of its Gemeinden, Bürgermeistereien and the Kreis.
3. **Given** the same data, **when** the command runs twice, **then** all tile files and `manifest.json` are byte-identical, **and** `manifest.json` lists every tile with the SHA-256 of its gzip bytes, plus Kreis id, genmap version, the Gemeinde ids, the ids of the admin features, the `fid` prefixes and the bounding box of the Kreis, and contains no timestamp (AD-5).
4. **Given** a contribution tile above 500 KB gzip, **when** the command finishes, **then** it exits non-zero after listing the offenders (NFR2).

## Tasks / Subtasks

- [x] Task 0: Safety baseline before touching `tileExporter.ts` (AC: 2, 3)
  - [x] Story 1.6 is still `in-progress` and its export is the reference for correct tiles. Before any refactor, run `npm run build` and `node dist/cli.js export-tiles --out <scratchpad>/baseline_export` on the real DB (about 140 s, 4380 tiles) and keep the folder. After Task 2 the same command must give a folder for which `diff -r` against the baseline reports no difference (only valid if the tile tables are not rebuilt in between).
- [x] Task 1: Pure module `src/services/publish/contribution/contributionManifest.ts` (AC: 1, 3)
  - [x] No `#` imports and no database/SDK import, so a `.cjs` spec can `require` it (same pattern as `publishConfig.ts`, `tileExportHelpers.ts`).
  - [x] `export function sha256Hex(bytes:Buffer):string` (Node `crypto`, lowercase hex).
  - [x] `export function checkKreisSelection(requested:string[], known:{ id:string, hasDoneData:boolean }[]):void` throws a German `Error`: an id not in `known` → `Unbekannter Kreis "<id>". Bekannte Kreise: a, b, c` (sorted); a known id with `hasDoneData == false` → `Kreis "<id>" hat keine fertigen Daten (keine Gemeinde mit fertiger Flur in den Tile-Tabellen); bitte "genmap generate" bzw. "genmap metadata" ausführen`. Collect **all** problems into one message, not just the first. Never partial: the caller renders nothing if this throws.
  - [x] `export interface ContributionManifest` with exactly these keys **in this order** (insertion order is the serialised order, AD-5): `manifestVersion` (the number `1`, so Story 2.4 and later formats can tell versions apart), `kreis`, `genmapVersion`, `gemeinden` (array of `{ id, fidPrefix }` sorted by `id`), `adminIds` (sorted string array of `"<type>:<id>"` keys, see the maintainer decision in the Dev Agent Record), `bbox` (`[west, south, east, north]` in EPSG:4326, rounded by the existing `roundBounds`), `tiles` (object `"z/x/y"` → SHA-256 hex of the gzip bytes).
  - [x] `export function buildManifest(input):ContributionManifest` takes unsorted input and does the sorting itself: `gemeinden` and `adminIds` with plain `<`/`>` string comparison (code-unit order, equals `COLLATE "C"` for the ASCII ids; **not** `localeCompare`, which differs between machines), `tiles` keys ordered by numeric z, then x, then y.
  - [x] `export function manifestText(m):string` = `JSON.stringify(m, null, 4) + '\n'` (same shape as `tilejsonText`). No timestamp, no run id, no absolute path, no host name anywhere in the manifest.
  - [x] The manifest must not grow keys by accident: `buildManifest` copies only the named inputs.
- [x] Task 2: Make the tile walk reusable and Kreis-aware in `tileExporter.ts` (AC: 2, 4)
  - [x] Read `src/services/map/kataster/tileExporter.ts` completely first (see "Current state" below). The quadtree walk with 4 worker clients, gzip, size classification and folder swap exist there for the whole tileset. Do **not** copy that code into the new module; extract the parts both commands need and keep `exportTiles(outDir)` behaving exactly as before.
  - [x] Extract (names are suggestions): the walk as `renderTileTree(targetDir:string, kreis:string|null):Promise<TreeResult>` where `TreeResult` holds `tiles`, `perZoom`, `warnings`, `failures`, `largest`, `descendedEmpty`, `totalBytes` **and** the list of `{ z, x, y, sha256 }` of every written tile (hash `r.gz` where it is written, do not re-read files); the output-folder guard `checkOutDir` generalised with the "previous export" marker file as a parameter (`tilejson.json` for the export, `manifest.json` for a contribution); the `.new` → `.old` swap as its own function. `exportTiles` calls these with `kreis = null` and its old marker.
  - [x] `renderTile(t[0], t[1], t[2], kreis, client, true)` in the walk (`doneOnly = true`, the Kreis id is the existing 4th parameter; it is `null` for the full export).
  - [x] `hasGeometry(client, z, x, y)` also needs the Kreis variant, otherwise the walk descends through every tile that holds data of *other* Kreise and renders them empty one by one (correct but slow, one round trip each). For the six Gemeinde tables add the same Kreis predicate the renderer uses, for `kataster_tile_admin` add `kreis = $4`. The predicate currently lives as an inline string in `tileQuery.ts` (`t.gemeinde IN (SELECT g2.id FROM kataster_metadata_gemeinden g2 JOIN kataster_metadata_buergermeistereien b ON b.id = g2.buergermeisterei WHERE b.kreis = $n)`); move it into one exported pure function there and use it from both places, so the two can never drift apart. `tileQuery.spec.cjs` already covers the SQL builder: extend it for the extracted function and keep its existing expectations green.
  - [x] `tileDataBounds()` gets an optional `kreis` parameter: same SQL, with `WHERE kreis = $1` on `kataster_tile_admin` when given. Same rounding (`roundBounds`), same "no rows" handling (for a Kreis with no admin rows this is an error here, not the world extent: the manifest bbox of a Kreis must not silently be the whole world, because Story 2.6 takes the union of bboxes as tilejson `bounds`).
  - [x] `MAX_PRINTED_WARNINGS`, the German messages and `reportSizes` stay shared. For a contribution prefix the log lines with the Kreis id (`Kreis dortmund: z14: 235 Kacheln`).
- [x] Task 3: Contribution creation `src/services/publish/contribution/contribution.ts` (AC: 1, 2, 3, 4)
  - [x] Imports `#kataster/tileExporter`, `#kataster/tileLayers`, `#kataster/gemeindeType`, `#kataster/areaFid`, `#utils/database` and the pure module with namespace imports (contribution may import `map/kataster`, AD-3 only forbids that for `merge`). No import from `publish/merge`, and no import of `publish/store` except `publishConfig` if needed (it needs none: **this command must not require any AWS variable and must not call `getStore()`**).
  - [x] `export async function prepareContributions(kreise:string[], baseDir?:string):Promise<{ failures:{ kreis:string, tile:TileSize }[] }>` (`baseDir` defaults to `KATASTER_PATH/out_kreise`; files are written and swapped in even when tiles exceed 500 KB, the exit code is then 1:
    1. Collect `known` from `gemeindeType.KREISE` and `hasDoneData` per Kreis **from the database**, because the contribution must describe what the tile tables really hold, not what the Excel definitions claim: `SELECT DISTINCT kreis FROM kataster_tile_admin WHERE done` is not enough (admin rows exist for undone Gemeinden, see Dev Notes), so use done rows of the Gemeinde tables joined to the Kreis, e.g. `SELECT DISTINCT b.kreis FROM kataster_tile_areas t JOIN kataster_metadata_gemeinden g ON g.id = t.gemeinde JOIN kataster_metadata_buergermeistereien b ON b.id = g.buergermeisterei WHERE t.done`. Catch SQLSTATE `42P01` and throw `MISSING_TABLE_HINT` from `tileRenderer.ts` (existing pattern in `tileDataBounds`).
    2. Call `checkKreisSelection`; abort before creating any folder.
    3. For each Kreis (in the order given after de-duplication, sequentially; the DB pool already parallelises inside a Kreis): render the tree into `<baseDir>/<kreis>.new`, build the manifest, write `manifest.json` **into the `.new` folder before the swap** so the folder is replaced as one unit, then swap into `<baseDir>/<kreis>`.
    4. Gemeinde ids of the manifest: `SELECT DISTINCT t.gemeinde` over **the six Gemeinde tile tables** (`UNION`) `WHERE t.done` restricted to the Kreis by the shared predicate. These are exactly the Gemeinden that own at least one rendered feature. `fidPrefix` = `areaFid.gemeindePrefix(id)` (Story 1.1; do not re-implement the hash).
    5. `adminIds`: `SELECT id, type FROM kataster_tile_admin WHERE kreis = $1 AND done`, written as `"<type>:<id>"` (maintainer decision: the same id may exist for different types; only a repeat of the same type and id aborts with a German error).
    6. `bbox` from `tileDataBounds(kreis)`; `genmapVersion` from `package.json` (see Dev Notes).
  - [x] After all Kreise: print one summary per Kreis (tile counts per zoom, total MB gzip, largest tile, number of warnings/failures) and, if **any** tile of any Kreis is above 500 KB, list all offenders with Kreis id and coordinates, then set a non-zero result (the CLI sets `process.exitCode = 1`, as `export-tiles` does). The files are still written, as in the export.
  - [x] Output guard: `baseDir` is `KATASTER_PATH/out_kreise` (throw the existing German `KATASTER_PATH ist nicht gesetzt` if unset). The Kreis folder must resolve **inside** `out_kreise` (use the `isInside` helper; the ids come from `gemeindeType.KREISE`, which are lowercase without `-`, but check anyway) and must never be or lie inside `KATASTER_PATH/tilesets` (the old upload script syncs that folder with `--delete`, see `checkOutDir`). An existing `<kreis>` folder without `manifest.json` that is not empty is refused, like the export's missing-`tilejson.json` rule.
  - [x] An aborted run leaves `<kreis>.new` behind; the next run removes it first (same as `exportTiles`). On any error inside a Kreis the `.new` folder is removed and the previous `<kreis>` folder stays untouched.
- [x] Task 4: CLI command `publish-prepare` (AC: 1, 4)
  - [x] `src/cli.ts`: after `publish-check`, before the global `.option('verbose', …)`: `.command('publish-prepare <kreise>', 'Erzeugt die Kacheln eines oder mehrerer Kreise lokal (Standard: KATASTER_PATH/out_kreise/<kreis>)', yargs => yargs.positional('kreise', { type: 'string', describe: 'Kreis-Id(s), kommagetrennt' }), async argv => { … })` using the same handler shape as `export-tiles`: `setLogLevel(argv.verbose)`, `consola.start('Erzeuge Beitrag …')`, `process.exitCode = 1` when failures exist, **no** `process.exit`, **no** `database.close()` (the CLI wrapper does it).
  - [x] Split the argument on `,`, trim, drop duplicates, reject empty entries (`dortmund,,bochum`) with a German message **before** any database or file access. Reuse `publishConfig.validateKreisIds(argv.kreise)` for the syntax and de-duplication (it already rejects empty segments and returns unique ids), but note it rejects uppercase/other characters with a "format" message: that is fine because Kreis ids are lowercase by `validateId`.
  - [x] The command does not read any AWS variable and must work with only the database `.env` values.
- [x] Task 5: Tests (AC: 1, 3)
  - [x] New `src/test/contributionManifest.spec.cjs`: `sha256Hex(Buffer.from('abc'))` equals `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`; `buildManifest` with shuffled input gives the same `manifestText` as with sorted input (byte equal); `tiles` key order is numeric (`2/…` before `10/…`, `14/9/…` before `14/10/…`), which a string sort would get wrong; ids sorted by code-unit order (`'a' < 'b'`, `'Z'` before `'a'` is irrelevant, but assert no `localeCompare` behaviour with an input pair like `'ä'` vs `'z'` if you include one); key order of the manifest object equals the specified list; no key whose name contains `time`, `date` or `run`, and no value matching an ISO timestamp; `manifestText` ends with a single `\n`; `checkKreisSelection` accepts valid input, rejects unknown ids (message contains the id and the sorted list of known ids), rejects a Kreis without done data, reports several problems in one message, and does not throw for an empty request list (the CLI forbids an empty list earlier).
  - [x] Extend `src/test/tileQuery.spec.cjs` for the extracted Kreis predicate (parameter number is respected; admin variant uses `kreis =`).
  - [x] `npm run create` is green (148 tests before this story; record the new count).
- [x] Task 6: Manual verification against the real database (AC: 1–4). Honest reporting is part of the task: tick only what ran; list what did not.
  - [x] 6.1 Validation: `publish-prepare nonsense` → German error with the list of known Kreise, nothing written under `out_kreise`; `publish-prepare dortmund,,x` → format error, nothing written; a Kreis defined in the Excel but with no done data (pick one from `KREISE` whose `isPartsDone()` is false, if the DB has one) → "keine fertigen Daten" message.
  - [x] 6.2 Run for one real Kreis; show tile counts per zoom, the number of files (`find out_kreise/<kreis> -name '*.pbf' | wc -l` equals the manifest's `tiles` count), `manifest.json` content (head), and that no file outside `out_kreise/<kreis>` was created (`git status` clean for the repo; `KATASTER_PATH/tilesets` untouched).
  - [x] 6.3 Determinism (AC 3): run it twice **without** rebuilding the tile tables in between; `diff -r` of the two folders is empty (compare a copy of the first run). **Ran:** twice, `diff -r` empty (second run replaced the existing folder).
  - [ ] 6.3b Run once for two Kreise in one call and confirm the per-Kreis folders equal the single-Kreis runs. **NOT RUN:** only `dortmund` has done data in the local DB (all other Kreise are rejected with "keine fertigen Daten"), so a two-Kreise call cannot be made without altering the tile tables.
  - [x] 6.4 Filter correctness (AC 2): for ≥ 20 tiles sampled over z≥9 of the real Kreis, gunzip the file and compare its bytes with `renderTile(z, x, y, '<kreis>', undefined, true)` from a scratch script outside the repo. **Ran:** 43 tiles (z9, 13, 14, 15, 16), all byte-equal.
  - [ ] 6.4b Show that the tiles of Kreis A contain no feature of a Gemeinde of Kreis B. **NOT RUN:** the real DB holds one Kreis with done data and the worker clients cannot join a rolled-back transaction, so the 1.5 set-up is not reusable here. The Kreis predicate itself is the one verified in 1.5 and is now shared via `kreisPredicate` (unit-tested to be what `buildLayerSql` uses).
  - [x] 6.5 Size guard (AC 4): lower the limit in `dist` only (as Story 1.6 did, rebuild afterwards) so one tile exceeds it: exit code 1, offenders listed with Kreis id and coordinates, files still written. Restore the build.
  - [x] 6.6 Regression of Task 0: `export-tiles` after the refactor is identical to the baseline (`diff -r`), and `genmap preview` still serves a tile (`/tiles/14/…`), because `tileQuery.ts` is shared with the preview.
  - [x] 6.8 Version: `package.json` and `package-lock.json` say `0.1.0`, and the generated `manifest.json` shows `"genmapVersion": "0.1.0"` (rebuild first; the value comes from the file, not from code).
  - [x] 6.7 Measure the wall time for the biggest Kreis and record it (NFR8: a few minutes).

## Dev Notes

### Scope boundary (what this story does NOT do)

- No S3, no CloudFront, no AWS variable, no `genmap publish` (that is 2.3/2.4). The contribution is a local folder only.
- No comparison with the public manifest (2.3), no merge (2.4), no ownership warning (3.1), no id-clash detection (3.2; the manifest only *carries* the data it needs).
- No metadata files (Story 2.5 and Epic 4), no tilejson in the contribution (the tilejson is built from manifests in 2.6).
- The `fid` of areas and the tile contract are fixed (AD-6, AD-13); do not change the renderer's output. `publish-prepare` for all Kreise at once ("`publish` without argument") is explicitly deferred.

### Current state of the files you touch (read before editing)

- `src/services/map/kataster/tileExporter.ts` (242 lines). `exportTiles(outDir)`: `checkOutDir` (refuses `KATASTER_PATH/tilesets`, a folder containing it, a non-empty folder without `tilejson.json`), writes into `<out>.new`, walks z0–z16 level by level with `WORKERS = 4` clients from `database.getWorkerClients`, `renderTile(z,x,y,null,client,true)`, `gzipTile`, `classifyTileSize` (warn > 200 KB, fail > 500 KB), descends when the tile is non-empty or `hasGeometry` (unfiltered, `WHERE done`) says deeper data exists, writes `tilejson.json` via `buildTilejson('{{SERVER_URL}}', bounds)`, swaps `.new` → `.old` → final and removes `.old`, closes workers in `finally`. `tileDataBounds()` reads the extent of `kataster_tile_admin` (all rows, all Kreise). **Preserve:** every one of those behaviours for the export, including the German messages and the byte-identical output (tile order inside a level is the level array order; results are evaluated in tile order, not completion order). **Changes:** pass a Kreis through the walk and into `hasGeometry`/`tileDataBounds`; make the marker file and the tilejson write parameters of the shared parts.
- `src/services/map/kataster/tileRenderer.ts`: `renderTile(z, x, y, kreis?, client?, doneOnly = false)`, one combined statement for all seven layers; with a Kreis it appends the Kreis parameter per layer. `doneOnly = true` is what export and publication need; the preview uses `false`. Do not change its signature. It throws German `Ungültige Kachel …`, `MISSING_TABLE_HINT` on SQLSTATE `42P01`, and logs a German error before rethrowing.
- `src/services/map/kataster/tileQuery.ts`: pure SQL builder. The Kreis predicate for the six Gemeinde tables is an inline string; for admin it is `t.kreis = $n` (`layer.scope == 'admin'`). Extract, do not duplicate.
- `src/services/map/kataster/tileTables.ts`: the tile tables and their `done` column. **Facts the manifest depends on:** all tile rows carry `done`; `rebuildKreis` inserts the admin rows for **all** Gemeinden/Bürgermeistereien of the Kreis found in `kataster_gen_admin` with the column default `done = true`, so the admin layer's "only done Gemeinden" rule of Story 1.4 depends on what `kataster_gen_admin` contains. After Task 3 look at the real data: if an admin Gemeinde id appears in `adminIds` that is **not** in `gemeinden` (a Gemeinde without any done feature), do not paper over it: log a German warning naming the ids and report it in the Completion Notes, because Story 2.4 removes features by these ids and Story 3.2 uses them for clash detection.
- `src/services/map/kataster/areaFid.ts`: `gemeindePrefix(gemeindeId)`, `findPrefixClashes(ids)`. Use `gemeindePrefix`. Two Gemeinden of the same Kreis with the same prefix would already break `fid` uniqueness: call `findPrefixClashes` over the manifest's Gemeinde ids and abort with a German message if it finds one (cheap and local).
- `src/services/utils/database.ts`: `getClient()`, `getWorkerClients(n)`, `closeWorkerClients()`; `close()` also closes the workers. Always `finally { await database.closeWorkerClients() }` around the walk, as `exportTiles` does.
- `src/services/map/kataster/gemeindeType.ts`: `KREISE` (loaded from the admin Excel at import), `Kreis.getId()`, `Kreis.isPartsDone()`, `kreisById(id)` (throws `Unknown kreis id`, English: do not use it for the user-facing check, use `KREISE` and your own German message). Kreis ids are validated lowercase and without `-` when loaded.
- `src/cli.ts` (209 lines): `setup()` calls `dotenv.config()` before the imports; commands chain on yargs; `publish-check` is the last command before `.option('verbose', …)`. `parsedArgs.then(() => database.close())` closes the DB.
- `src/services/publish/store/*` exists from Story 2.1 (`publishConfig.ts`, `s3Client.ts`, `accessCheck.ts`, `accessProbe.ts`). Nothing exists yet under `publish/contribution/` or `publish/merge/`: create `contribution/` only.

### Design decisions already taken (do not re-open)

- **One folder per Kreis** `out_kreise/<kreis>/` (AD-15, epic AC), containing the tiles under `<z>/<x>/<y>.pbf` and `manifest.json` at the folder root. A tile path can never collide with `manifest.json`.
- **The manifest is public later** (Story 2.4 uploads it to `manifests/<kreis>/manifest.json`): it carries ids, hashes, a bounding box and the version only. No local paths, no user or host names.
- **Contribution = the output of the shared renderer with the Kreis filter**, not a post-processed export. The union of the contributions of all Kreise equals the full export semantically (Story 1.5 verified this for the renderer); do not try to make the bytes equal, features inside a layer are ordered per Kreis.
- **Hashes are over the gzip bytes** (AD-5: "SHA-256 of the stored bytes"); gzip output is normalised by `gzipTile` (header mtime zeroed, OS byte fixed). It holds per Node/zlib version: a Node upgrade can change deflate output and make every hash differ once. State this in the Completion Notes, nothing to fix here.
- **The Gemeinde list comes from the database, not from the Excel definitions**, because the manifest must describe what is in the tiles (Story 2.4 removes features by exactly these ids).

### Pitfalls

- `Array.prototype.sort()` default and `<` compare UTF-16 code units, which for the ASCII ids equals `COLLATE "C"`; `localeCompare` and `Intl.Collator` depend on the machine's locale and break byte-identity between contributors.
- Object keys that look like integers are re-ordered by JavaScript, but `"14/8500/5600"` is not an integer index, so insertion order is preserved: still build the `tiles` object in the sorted order, do not rely on `JSON.stringify` sorting (it does not sort).
- `lib` is `es2017`: no `Object.fromEntries`, `Array.prototype.flat`, `replaceAll`. `strictNullChecks` is off, `noImplicitReturns` is on.
- `hasGeometry` runs one `EXISTS` over seven tables per empty tile. With the Kreis predicate each subselect adds a join; it is still index-friendly because `geom &&` comes first, but check the timing in 6.7. If a Kreis walk is clearly slower than the full export per tile, compute the Kreis's Gemeinde ids once and pass them as a `text[]` parameter (`t.gemeinde = ANY($4)`), but **only** in `hasGeometry`; the renderer's SQL stays as is.
- Do not leave a half-written `manifest.json`: it is written into the `.new` folder, which is swapped in only after everything succeeded. A folder with tiles but no manifest must never exist as a result.
- `process.exitCode`, never `process.exit()` (the CLI wrapper must still close the pool).
- Windows: `path.join`/`path.resolve`, forward slashes only in the manifest keys (`tileFilePath` already does that for the file part).
- Folder swap on Windows fails when a program (an explorer window, a virus scanner) holds a file open; `exportTiles` already reports a German message that names the `.new` folder. Keep that behaviour in the extracted function.
- genmap version: `package.json` says `"version": "0.0.0"`. Read it, do not hard-code. In the compiled ESM `dist/cli.js` the package file is one directory up from `dist/`; resolve it relative to the module with `fileURLToPath(import.meta.url)` (verify `import.meta` compiles under `NodeNext`; no other file in `src/` uses it yet) or relative to `process.cwd()` as the last resort. The value carries little information today, record whatever is in the file (see the open question below).

### Architecture requirements

- AD-1: contribution creation reads only the local DB and writes only under `KATASTER_PATH`; it never touches S3 and never triggers generation.
- AD-2: the Kreis is the ownership boundary: every feature belongs to its Kreis via `gemeinde` (all layers except admin) or via its id (admin). The manifest lists exactly those ids plus the `fid` prefixes and the bounding box.
- AD-3: `publish/contribution` may use `map/kataster`; `publish/merge` may not (nothing to do here, do not import merge).
- AD-4: features depend only on their own Gemeinde; the renderer's Kreis filter relies on it (the merged layer is grouped by `gemeinde, flur, typ`).
- AD-5: byte-stable files, no timestamps, hashes of the stored bytes, SHA-256, manifest byte-stable too.
- AD-8: only finished data (`doneOnly = true`; Fluren with `done`, strassen rule in `tileTables.ts`).
- AD-12 / NFR2: warn above 200 KB, fail above 500 KB gzip; listing all offenders before the non-zero exit.
- AD-14/AD-15: `ST_AsMVT` renderer shared with the preview; contribution = tiles of one Kreis plus the manifest; the manifest is the delta basis for Story 2.3/2.4.
- NFR3: German messages, one command, a repeated run is safe (it rebuilds the folder from scratch). NFR6: Mapbox pipeline untouched. NFR7: Windows + Node, PostGIS ≥ 3.0 (the renderer already asserts it).
- [Source: ARCHITECTURE-SPINE.md#AD-1, #AD-2, #AD-3, #AD-4, #AD-5, #AD-8, #AD-12, #AD-14, #AD-15, #Structural Seed]

### Testing standards

- Mocha + Chai `expect`, specs `src/test/*.spec.cjs` requiring the compiled-in-place TypeScript modules with `ts-node/register`. Only pure modules are unit tested; DB- and file-system code is verified manually and reported honestly (Task 6). No mocking framework, no DB harness, no new test dependency. Tests must be deterministic and independent of the machine locale and of `KATASTER_PATH`.

### Project Structure Notes

- New: `src/services/publish/contribution/contributionManifest.ts` (pure), `src/services/publish/contribution/contribution.ts` (DB + files), `src/test/contributionManifest.spec.cjs`.
- Modified: `src/services/map/kataster/tileExporter.ts` (shared walk, Kreis-aware `hasGeometry`/`tileDataBounds`, generalised folder guard and swap), `src/services/map/kataster/tileQuery.ts` (exported Kreis predicate), `src/test/tileQuery.spec.cjs`, `src/cli.ts` (`publish-prepare`).
- Path aliases only (`#kataster/…`, `#services/…`, `#utils/…`), namespace imports for project modules, `consola` for all logging, German messages, 4-space indent (`cli.ts` uses no semicolons and 4-space blocks: follow each file's own style).
- Domain terms stay German in code and logs (`Kreis`, `Gemeinde`, `Kachel`, `Bürgermeisterei`).

### Previous Story Intelligence

- **1.5 / 1.6:** the one-statement renderer, the worker pool, the "level array in tile order" evaluation, the `.new`/`.old` swap and the size classification already exist and were verified byte-for-byte (sequential vs pooled vs lowered-limit run). Reuse them; the cheapest way to break byte-stability is to evaluate results in completion order instead of tile order.
- 1.6's open verification items (folder replacement, default `out_tiles` path, preview fallback, descend-rule comparison) are still unticked. This story refactors the same file: run the swap path for real with an **existing** target folder (second run in 6.3 does exactly that) and say in the Completion Notes whether it also closes 1.6's replacement item (do not tick 1.6 yourself).
- 1.5 and 1.6 both found runtime-only bugs (parameter typing in SQL) that compile and unit tests missed: the Kreis variant of `hasGeometry` takes a text parameter inside a subselect; run it for real (6.2), including a tile at z16.
- 1.6's review found ticked tasks contradicting the Completion Notes. Tick 6.x only for what ran.
- 2.1: pure modules without `#` imports plus `.cjs` specs, SDK/DB code verified manually; German messages; `process.exitCode`; resources closed in `finally`. The live AWS account is production: this story must not use AWS at all.

### Git Intelligence

Recent commits are small, English, direct to `main`, each ending with the `Co-Authored-By` trailer: `2fa51df` (done-only rendering, `tileQuery.ts`), `674e520` (`publish-check`), `45f3a0e` (export hardening: safe swap, output guards, worker cleanup), `166abfd` (`export-tiles`), `f2d1501` (shared renderer). The code to extend was written in the last three of them; follow their style. Commit to `main` only, run `npm run create` first, add only this story's files (`TODO.txt`, `_bmad-output/`, `docs/`, `public/` are untracked and not part of the commit unless the maintainer asks).

### Latest Technical Information

- No new dependency. Node `crypto.createHash('sha256')` and `zlib` are built in. `@mapbox/vector-tile`, `@maplibre/vt-pbf` and `pbf` arrive with Story 2.4, not here; verification of tile content in 6.4 compares bytes with a direct `renderTile` call and needs no decoder.
- PostGIS 3.6 on PostgreSQL 18 locally; `ST_AsMVT`/`ST_TileEnvelope` need ≥ 3.0 (asserted by the renderer).

### Project Context Reference

All rules of `_bmad-output/project-context.md` apply: path aliases, namespace imports, `consola` with German messages, `database.getClient()` only, parameterised SQL (`{ text, values }`; the Kreis id is always a parameter, never concatenated), no `database.close()` in handlers, ESM only.

### Open questions for the maintainer (do not block the dev)

1. ~~`package.json` version is `0.0.0`~~ **Decided by the maintainer (2026-11-28):** no versions have been assigned so far; from now on the `package.json` version is raised by hand whenever a format changes (tiles, manifest, metadata). **Updated (2026-11-28): the agent maintains the version, not the maintainer.** The dev keeps `genmapVersion` in the manifest and reads it from `package.json` (no hard-coding). In this story the dev sets the first real version: `0.0.0` → `0.1.0` in `package.json` and `package-lock.json` (this story introduces the manifest format). Convention from now on: every story that changes an output format (tiles, manifest, metadata) raises the minor version in the same commit and names the new version in its Completion Notes; `dev-story` and `code-review` check this.
2. Should `publish-prepare` accept `--out <dir>` like `export-tiles`? The epic fixes `KATASTER_PATH/out_kreise/<kreis>/`; default for the dev: no option (Story 2.3/2.4 read from that fixed place).


### Review Findings

- [x] [Review][Patch] Kacheln über 500 KB: weiterhin schreiben und tauschen (Entscheidung: wie bisher), aber Ausgabe sagt eindeutig "trotz Fehlern geschrieben" statt keiner Erfolgsmeldung [contribution.ts:120-137]
- [x] [Review][Patch] Fehler in Kreis N bricht den Lauf ab, ohne bereits getauschte Kreise und deren Warnungen/Offender zu melden; Zwischenergebnisse im finally melden [contribution.ts:107-129]
- [x] [Review][Patch] `tileDataBounds` und Admin-Zeilen erst nach dem Rendern geprüft; vor `renderTileTree` prüfen [contribution.ts:117]
- [x] [Review][Patch] `tileDataBounds` filtert nicht auf `done`; bbox passt nicht zu adminIds/Kacheln; `AND done` ergänzen [tileExporter.ts:54]
- [x] [Review][Patch] `swapFolder`: fehlt `outDir` und existiert `.old`, vor `removeFolder(oldDir)` zurückbenennen, sonst geht der letzte gültige Stand verloren [tileExporter.ts:262-289]
- [x] [Review][Patch] `tileQuery.ts` und `tileQuery.spec.cjs` sind in HEAD LF, im Arbeitsbaum CRLF (Komplett-Diff); auf LF zurück [tileQuery.ts, tileQuery.spec.cjs]
- [x] [Review][Patch] Story-Text anpassen: `adminIds` ist `type:id` (AC3, Task 1, Task 3.5), Signatur/Rückgabe von `prepareContributions` dokumentieren [story]
- [x] [Review][Defer] Manifest-Abfragen und Rendern ohne gemeinsamen Snapshot (nur bei gleichzeitigem generate) — deferred
- [x] [Review][Defer] Gemeinde ohne buergermeisterei bzw. Admin-Eintrag ohne kreis fehlt still im Beitrag — deferred
- [x] [Review][Defer] Mehr-Kreis-Isolation (6.3b, 6.4b) nicht gegen echte Daten geprüft, nur dortmund vorhanden — deferred
- [x] [Review][Defer] sha256-Hashing doppelt (`sha256Hex` vs. Inline in `renderTileTree`) — deferred
- [x] [Review][Defer] Blockierende Retries (`Atomics.wait`, `rmSync`) wirken jetzt auch auf `export-tiles` — deferred
- [x] [Review][Defer] Keine Tests für `renderTileTree`, `swapFolder`-Fehlerpfade, `prepareContributions` — deferred
- [x] [Review][Defer] fid-Präfix-Eindeutigkeit zwischen Kreisen ungeprüft (gehört zu 3.2) — deferred

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5 (claude-sonnet-5-5)

### Debug Log References

- Run 1 of the real Kreis failed after 2.5 min: `aplerbeck` is both a `gemeinde` and a `buergermeisterei` row in `kataster_tile_admin` of Kreis dortmund (see decision below).
- Run 3 failed after 2.5 min: `dist/package.json` (module aliases, no `version`) was found first by the version lookup. Fixed by walking up to a `package.json` that has a `version`, and by reading the version before the first tile is rendered (fail fast).
- Cleanup `fs.rmSync` of `<kreis>.new` threw `EPERM` and masked the real error: `out_kreise` is inside Dropbox, which holds freshly written folders for a while. Cleanup after a failure no longer throws (`removeFolderQuietly`), removals use `maxRetries` and the swap renames are retried (`EPERM/EBUSY/EACCES`, up to 10 attempts with growing delay).

### Implementation Plan / Decisions

- `contributionManifest.ts` (pure): `sha256Hex`, `checkKreisSelection`, `adminKey`, `buildManifest`, `manifestText`.
- `tileExporter.ts`: `exportTiles` now = `checkOutDir` + `renderTileTree(dir, null)` + tilejson + `swapFolder`. New exports: `renderTileTree` (Kreis-aware, returns `written` with SHA-256 of the gzip bytes, taken where the tile is written), `swapFolder`, `checkOutDir(outDir, markerFile)`, `isInside`, `removeFolder`/`removeFolderQuietly`, `reportSizes(…, prefix)`, `kb`. `hasGeometry` and `tileDataBounds(kreis)` take the Kreis; a Kreis without admin rows is an error there, never the world extent.
- `tileQuery.ts`: `kreisPredicate(layer, alias, param)` is the single source of the Kreis filter, used by `buildLayerSql` and `hasGeometry` (spec asserts that `buildLayerSql` contains exactly this string).
- `contribution.ts`: the Gemeinde list and `hasDoneData` come from the six Gemeinde tile tables (`done`), the admin ids from `kataster_tile_admin`. One Kreis after the other; `<kreis>.new` -> manifest written inside -> swap. No AWS variable, no `getStore()`.
- **Decision (maintainer, 2026-11-28): admin identity is type + id.** Story text asked to abort when an admin id repeats across types. Real data (`aplerbeck`: gemeinde and buergermeisterei) makes that unusable; the maintainer answered that the same id for different object types is legitimate. `adminIds` therefore contains `"<type>:<id>"` strings (`gemeinde:aplerbeck`, `buergermeisterei:aplerbeck`, `kreis:dortmund`), sorted by code unit. Only a repeat of the same type and id aborts. **Story 2.4 and 3.2 must compare `type:id`, not the bare id.**
- Version: `package.json` and `package-lock.json` raised `0.0.0` -> `0.1.0` (manifest format introduced); `genmapVersion` is read from `package.json` at runtime. `import.meta.url` compiles under NodeNext.

### Completion Notes List

- `npm run create` green: 192 tests (148 before; +44: manifest module, `kreisPredicate`).
- 6.1: `publish-prepare nonsense` -> German error listing the 37 known Kreise; `dortmund,,x` -> format error; `arnsberg,altena,dortmund,hagen` -> one message with all three Kreise without done data; `out_kreise` was not created by any of these.
- 6.2/6.7: `publish-prepare dortmund`: 4364 tiles (z0..z16: 1,1,1,1,1,1,1,1,2,2,4,9,22,72,235,843,3167), 25.5 MB gzip, 48 Gemeinden, 3 warnings (largest 10/533/340 with 354.8 KB), **145 s** wall time (full export: 143 s, so the Kreis-aware `hasGeometry` costs nothing noticeable; no `text[]` optimisation needed). `find -name '*.pbf'` = 4364 = manifest tile count; all 4364 SHA-256 values re-computed from the files match; manifest has 7 keys in the specified order, 56 admin ids, bbox `[7.235488, 51.388476, 7.636694, 51.629849]`, no timestamp. Only `KATASTER_PATH/out_kreise/dortmund` was written (`git status` shows no artefact, `tilesets` untouched).
- 6.3: second run over the existing folder (exercises the `.new` -> `.old` swap with an existing target; **this also covers the replacement path that Story 1.6 still lists as open - not ticked here**) is `diff -r` identical to the copy of run 1.
- 6.4: 43 sampled tiles equal a direct `renderTile(z,x,y,'dortmund',undefined,true)`.
- 6.5: limit lowered in `dist` to 300 KB: exit code 1, `Kreis dortmund: Kachel 10/533/340: 354.8 KB gzip überschreitet das Maximum von 500 KB` listed (the text still says 500 KB, as in the export), files and manifest still written; `dist` rebuilt afterwards.
- 6.6: `export-tiles` after the refactor (4380 tiles, 163 s) is `diff -r` identical to the pre-refactor baseline (4380 tiles, 140 s). `genmap preview` serves `/tiles/14/8530/5451.pbf` (200, 54039 bytes) and `/tiles/16/34158/21787.pbf` (200).
- 6.8: manifest shows `"genmapVersion": "0.1.0"`.
- Admin check from Dev Notes: no admin Gemeinde without done features exists in dortmund (the warning did not fire).
- Gzip hashes hold per Node/zlib version: a Node upgrade can change deflate output and make every hash differ once.
- **Not run (open, tasks 6.3b and 6.4b):** a two-Kreise call and the cross-Kreis isolation check, because the local DB has done data for dortmund only.
- Environment note: `out_kreise` lies in the Dropbox folder; Dropbox repeatedly blocks deleting/renaming a just-written tree (EPERM). It showed up as a leftover `<kreis>.old` after a successful swap (warning only; the next run removes it first, and the swap fails with the German message if that is still blocked). Consider pausing Dropbox sync for `out_kreise` or moving `out_kreise` out of it.

### File List

- package.json (modified, version 0.1.0)
- package-lock.json (modified, version 0.1.0)
- src/cli.ts (modified, `publish-prepare`)
- src/services/map/kataster/tileExporter.ts (modified, shared walk, swap, guards, Kreis-aware `hasGeometry`/`tileDataBounds`)
- src/services/map/kataster/tileQuery.ts (modified, `kreisPredicate`)
- src/services/publish/contribution/contributionManifest.ts (new)
- src/services/publish/contribution/contribution.ts (new)
- src/test/contributionManifest.spec.cjs (new)
- src/test/tileQuery.spec.cjs (modified)

### Change Log

- 2026-11-28: Added `genmap publish-prepare <kreis>[,<kreis>…]` (contribution folder + manifest per Kreis), refactored the tile export walk for reuse, raised version to 0.1.0.
