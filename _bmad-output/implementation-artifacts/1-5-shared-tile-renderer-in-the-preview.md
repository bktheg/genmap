---
baseline_commit: 5cac8da
---

# Story 1.5: Shared tile renderer in the preview

Status: done

## Story

As the maintainer,
I want one `ST_AsMVT` tile renderer used by the preview and, later, by the publication,
so that what I check in the preview is exactly what gets published.

## Acceptance Criteria

1. **Given** the tile tables, **when** a tile z/x/y is rendered, **then** the layers appear in the fixed order areas, merged, buildings, strassen, bezeichnungen, orte, admin, with extent 4096, buffer 80, clipping on, and `ST_SimplifyPreserveTopology` of one tile unit below z16.
2. **Given** the layer names and attributes of AD-6, **when** a tile is decoded, **then** layer names and attributes match the frontend schema, the areas feature id is `fid` and the property `id` is absent (schema test).
3. **Given** a Gemeinde with `areasMinZoom` 13 and another with 11, **when** tiles at z11, z12 and z13 are rendered, **then** the first Gemeinde's areas appear only from z13, the second's from z11, and merged areas stop at each Gemeinde's `mergedMaxZoom`.
4. **Given** point layers, **when** rendered below zoom 15 (bezeichnungen) or 12 (orte), **then** points are thinned by a deterministic hash filter.
5. **Given** the renderer is called with a Kreis id as part filter, **when** a tile is rendered, **then** only the features of that Kreis's Gemeinden appear, and the admin layer holds their Gemeinde borders plus the borders of their Bürgermeistereien and the Kreis, **and** merging the filtered tiles of all Kreise equals the unfiltered render semantically (the check the spike made for two Gemeinde sets).
6. **Given** the preview requests `/tiles/z/x/y.pbf`, **when** it answers, **then** it uses this renderer, the old query in `vectortiles.ts` and the `PREVIEW_STATIC_TILES` hook are removed, the tile cache still invalidates after `generate`, **and** rendering one tile twice yields identical bytes.

## Tasks / Subtasks

- [x] Task 0: Housekeeping before starting (no AC)
  - [x] The working tree contains an **uncommitted** change to `src/services/map/kataster/tileTables.ts` (the two review patches of Story 1.4: `gemeinde NOT NULL` on `kataster_tile_areas`, and the "skipped Gemeinden" warning at the end of `rebuildTileTables`). It belongs to Story 1.4, not to this story. Do not revert it. Commit it **separately first** (message e.g. `Make tile areas gemeinde NOT NULL and report skipped Gemeinden`), so the 1.5 commit contains only this story's files.
  - [x] `kataster_tile_areas` created by an earlier (1.4) run has `gemeinde` nullable; `CREATE TABLE IF NOT EXISTS` does not change it. Irrelevant for rendering, mention it only if you hit it (a `generate` without argument recreates the tables; deferred item "no schema versioning").
- [x] Task 1: Pure helper `src/services/map/kataster/tileLayers.ts` (AC: 1, 2, 3, 4) — the contract as data, unit-testable
  - [x] No `#...` alias imports and no `database`/`consola` imports, so a `.cjs` spec can `require` it (same constraint as `areaFid.ts`, `zoomRange.ts`, `postgisVersion.ts`).
  - [x] Export the constants `TILE_EXTENT = 4096`, `TILE_BUFFER = 80`, `MAX_ZOOM = 16`, `SIMPLIFY_TILE_UNITS = 1`, `BEZEICHNUNGEN_FULL_ZOOM = 15`, `ORTE_FULL_ZOOM = 12`.
  - [x] Export `LAYERS`: the seven layers **in the fixed order** areas, merged, buildings, strassen, bezeichnungen, orte, admin, each `{ name, table, columns, idColumn?, ... }` with exactly the layer names and attribute lists of the "Layer contract" table in Dev Notes (areas: `gemeinde, flur, flurstueck, flaeche, eigentuemer, artikel, typplain, typ`, feature id `fid`; …). Story 1.6 and Story 2.x import this list (tilejson `vector_layers`, schema test) — keep it the single source for names and attributes.
  - [x] `export function tileTolerance(z:number):number` — `0` for `z >= MAX_ZOOM` (no simplification at z16), else `SIMPLIFY_TILE_UNITS * (40075016.6855784 / 2^z / TILE_EXTENT)` (one tile unit in EPSG:3857 metres). z0 → `~9783.94`, z15 → `~0.2986`.
  - [x] `export function thinThreshold(fullZoom:number, z:number):number` — the share of points kept at zoom `z` in permille: `1000` for `z >= fullZoom`, otherwise `floor(1000 / 2.5^(fullZoom - z))` (z14 → 400, z13 → 160, z12 → 64, …; matches the spike formula `1000/power(2.5, thin-z)`). The SQL then keeps a point when `mod(abs(hashtextextended(key,0)),1000) < threshold`. Putting the formula in TypeScript and passing the threshold as a parameter keeps `power()` out of the SQL and makes it testable.
  - [x] `export function isValidTile(z:number, x:number, y:number):boolean` — integers, `0 <= z <= MAX_ZOOM`, `0 <= x,y < 2^z`. (The current `tileIsValid` rejects `x == 0`, `y == 0` and `zoom == 0` because of `!tile.x`: **that is a bug** — the tile 0/0/0 and every tile in column or row 0 returns 400. The new check must accept them.)
- [x] Task 2: The renderer `src/services/map/kataster/tileRenderer.ts` (AC: 1, 2, 3, 4, 5, 6)
  - [x] New DB module (aliases, `database`, `consola`). Lives beside `tileTables.ts`; later `publish/parts` imports it (AD-14: "the preview calls the same tile SQL as publication"). It must **not** import anything from `src/services/preview/`.
  - [x] `export async function renderTile(z:number, x:number, y:number, kreis?:string|null):Promise<Buffer>` — returns the concatenated, uncompressed MVT bytes of all non-empty layers in `LAYERS` order; a tile without any feature returns `Buffer.alloc(0)`. Do not gzip here (the preview serves uncompressed `application/vnd.mapbox-vector-tile` today; gzip belongs to export, 1.6).
  - [x] Call `assertPostgisVersion` on the render path (AC 5 of Story 1.4 "or a tile is rendered", deferred to this story): once per process, lazily on the first call (`SELECT postgis_lib_version()` cached in a module variable), not once per tile.
  - [x] **One query per layer, executed sequentially, concatenated in TypeScript in `LAYERS` order.** Never rely on `UNION ALL` row order (AD-5: "Layer order inside a tile is fixed by the layer list, never by the row order of a SQL UNION ALL"). The old preview used one `UNION ALL` + `string_agg`; that is exactly the trap. The spike's `renderTile` returns `{l, buf}` rows from a `UNION ALL` and re-sorts them by `LAYERS` index in JS; either approach is acceptable as long as the final order is decided by the layer list. A single connection (`database.getClient()`) is a single sequential `pg.Client` — do not `Promise.all` queries on it.
  - [x] Per-layer SQL (the spike's `tileSql` is the reference, adapted to the 1.4 tables — see "Tile SQL" in Dev Notes for the full text of each). Common parts: envelope `ST_TileEnvelope($1::int,$2::int,$3::int)`, selection `geom && envelope`, `ST_AsMVTGeom(geom, envelope::box2d, 4096, 80, true)`, `ST_AsMVT(q, '<layer>', 4096, 'geom'[, '<idColumn>'])`, `ORDER BY` the canonical key of each table inside the subquery `q`.
  - [x] The `ORDER BY` inside the MVT subquery is mandatory and fixed: areas `fid`; merged/buildings/strassen/bezeichnungen/orte `gemeinde COLLATE "C", rid`; admin `type COLLATE "C", id COLLATE "C"`. It makes the bytes independent of the physical row order, so a `DELETE`/`INSERT` rebuild of one Gemeinde cannot change another Gemeinde's tile bytes (AD-4, AD-5).
  - [x] Simplification (AC 1): the layers areas, merged, buildings, strassen and admin are simplified with `ST_SimplifyPreserveTopology(geom, tileTolerance(z))` **before** `ST_AsMVTGeom`, only if `tileTolerance(z) > 0` (z16 skips it). The two point layers are not simplified. Pass the tolerance as parameter `$4::float8`, as the spike does.
    - **Careful:** `ST_SimplifyPreserveTopology` of a polygon can return an empty/invalid result for tiny polygons; `ST_AsMVTGeom` drops those (NULL geom → not emitted by `ST_AsMVT`). That is the intended behavior, do not add a `COALESCE`.
  - [x] Per-Gemeinde zoom ranges (AC 3): join `kataster_metadata_gemeinden g ON g.id = a.gemeinde` for areas and merged: areas `WHERE $1 >= g.areasMinZoom` (z ≤ 16 always, no upper bound), merged `WHERE $1 <= g.mergedMaxZoom` (merged from z0). **Lower-case identifiers:** the columns were created unquoted as `areasMinZoom`/`mergedMaxZoom`, so Postgres stores `areasminzoom`/`mergedmaxzoom`; the unquoted form in SQL works, a quoted `"areasMinZoom"` does **not**. A tile-table Gemeinde with no row in `kataster_metadata_gemeinden` gets the defaults via `LEFT JOIN … COALESCE(g.areasminzoom, 13)` / `COALESCE(g.mergedmaxzoom, 14)` (import the defaults from `zoomRange.ts`, pass them as parameters; do not repeat 13/14 as SQL literals).
  - [x] Thinning (AC 4): bezeichnungen below z15 and orte below z12 keep a point only if `mod(abs(hashtextextended(<key>, 0)), 1000) < $5` with `<key>` = `name||'/'||coalesce(flur::text,'')||'/'||ST_AsText(geom)` (spike used `name||'/'||flur::text||'/'||ST_AsText(geom)`; `||` with a NULL yields NULL and would drop the row, hence `coalesce`; `name` can also be NULL: `coalesce(name,'')`). `$5 = thinThreshold(fullZoom, z)`; at/above the full zoom `$5 = 1000` keeps everything, no special SQL branch. The key does **not** include `gemeinde` or `rid`: it depends on the point itself only, so the decision is the same in every tile and independent of which other Gemeinden exist (AD-4). `hashtextextended` needs PostgreSQL ≥ 11 (installed: 18).
  - [x] Part filter (AC 5): optional `kreis` parameter. For the six Gemeinde tables: `AND gemeinde IN (SELECT g.id FROM kataster_metadata_gemeinden g JOIN kataster_metadata_buergermeistereien b ON b.id=g.buergermeisterei WHERE b.kreis=$6)`. For admin: `AND kreis=$6` (the 1.4 table already holds exactly the Gemeinde, Bürgermeisterei and Kreis borders of that Kreis). With `kreis == null` no filter is added (build the SQL strings once per layer for the two variants; do not use `$6 IS NULL OR …`, it defeats the GiST plan).
  - [x] Cache the SQL strings (they depend on `kreis != null` only, the zoom is a parameter), build them at module load or lazily once.
- [x] Task 3: Switch the preview to the renderer (AC: 6)
  - [x] `src/services/preview/vectortiles.ts`: delete `tileToEnvelope`, `envelopeToBoundsSQL`, `envelopeToSQL`, `sqlToPbf`, the `Tile` class and the commented SQL block. Keep the express `router`, the `tileCache.get/put` calls, the response headers and `export default router`. New body: parse `z/x/y/format`, `isValidTile` (400 and **return** otherwise — the old code did `res.sendStatus(400); res.send(...)` which throws "headers already sent"), `format` must be `pbf` or `mvt` (else 400), cache lookup, `renderTile(z,x,y)`, `tileCache.put`, respond 200 with `Content-type: application/vnd.mapbox-vector-tile`, `Content-Length`, `Access-Control-Allow-Origin: *`.
  - [x] Error handling: Express 5 forwards rejected promises of an `async` handler to the error handler, so a failing query already yields a 500. Additionally `consola.error` the message (German) before rethrowing, so a missing tile table is visible in the log. A missing tile table (`relation "kataster_tile_areas" does not exist`) must give a clear German hint, not a raw Postgres error: catch error code `42P01` in the renderer and throw `Error('Tile-Tabellen fehlen; bitte "genmap generate" oder "genmap metadata" ausführen')`.
  - [x] Optional query parameter `?kreis=<id>` on `/tiles/z/x/y.pbf` is **not** added (not required, and a cached tile would have to be keyed by it). The part filter is an argument of `renderTile` only; Story 2.x uses it.
  - [x] **`PREVIEW_STATIC_TILES`:** the AC says to remove this hook. In the current source tree it does not exist (grep over `src/` finds nothing; only the architecture docs `spike/README.md` and `epics.md` mention it — the hook lived in a local, uncommitted preview patch of the spike). Verify with `grep -rn PREVIEW_STATIC_TILES src dist` (and a stale `dist/` is rebuilt by `npm run build`), delete any trace you find, and state "not present in the repository" in the Completion Notes. Remove the paragraph "Preview hook" from `spike/README.md` only if you also record why in the Completion Notes (the spike folder is documentation, low priority — do not spend time on it otherwise).
  - [x] **Tile cache** (AC 6 "the tile cache still invalidates after `generate`"): `tileCache.invalidate()` is already called by `generate`/`map` and `generate-info` in `cli.ts`. Close the deferred gap of Story 1.4: `metadata` also changes the tiles now (done flags, admin borders) but does not invalidate → add `tileCache.invalidate()` after `rebuildTileTables(null)` in the `metadata` handler. Do not touch `tileCache.ts` itself.
  - [x] `public/tilejson.json` and the `/tilejson.json` route in `preview.ts` stay unchanged (Story 1.6 replaces them).
- [x] Task 4: Unit tests (AC: 1, 2, 4)
  - [x] `src/test/tileLayers.spec.cjs` (style of `zoomRange.spec.cjs`; `require('../services/map/kataster/tileLayers')`):
    - the seven layer names, in order, equal `['kataster_areas_1826v2','kataster_areas_merged_1826','kataster_buildings_1826','kataster_strassen_1826','kataster_bezeichnungen_1826v3','kataster_orte_1826v1','kataster_admin_1826v1']`;
    - areas attributes are exactly `gemeinde, flur, flurstueck, flaeche, eigentuemer, artikel, typplain, typ`, `idColumn` is `fid`, and **no layer has an attribute named `id` except admin** (areas must not have it — AC 2); admin attributes `id, type, name`; no layer exposes `rid`, `kreis`, `geom` as an attribute;
    - `tileTolerance(16) === 0`, `tileTolerance(17) === 0`, `tileTolerance(0)` ≈ 9783.9399 (within 0.001), `tileTolerance(15)` ≈ 0.29861, strictly decreasing from z0 to z15;
    - `thinThreshold(15, 15) === 1000`, `(15, 16) === 1000`, `(15, 14) === 400`, `(15, 13) === 160`, `(12, 11) === 400`, always integer, monotone non-decreasing in z;
    - `isValidTile(0,0,0)` true, `(1,1,1)` true, `(1,2,0)` false, `(14,8500,5600)` true, `(17,0,0)` false, `(-1,0,0)` false, `(3,1.5,0)` false, `(NaN,0,0)` false.
  - [x] `npm run create` (build + tests) is green; 80 tests passed before this story.
- [x] Task 5: Manual verification against the local PostGIS (`pdo`) (AC: 1–6)
  - [x] Throwaway script **outside the repo** (scratchpad), importing the compiled `dist/…` modules, in the pattern of Stories 1.2–1.4: everything that changes data inside **one transaction that is rolled back**. Rendering only reads, so the schema checks need no transaction, but tile data of an un-regenerated database has no `fid` (see "Existing database"): set up two small Gemeinden inside the transaction (`assignAreaFids(<A>)`, `assignAreaFids(<B>)`, `rebuildTileTables(null)` or per Gemeinde) as in 1.4 (dellwig/courl in Kreis dortmund, somborn in Kreis bochum).
  - [x] 1. **Order/extent (AC 1):** decode a tile that contains all seven layers (find one by bbox of a done Gemeinde at z16, e.g. via `ST_TileEnvelope`/`ST_Transform` of a building centroid); the layer sequence in the raw bytes equals the list order. Check the first tag of each layer message by decoding with `@mapbox/vector-tile` + `pbf` (install in the scratchpad, **not** into the repo's `package.json`; the repo adds these only in Story 2.x) and list `Object.keys(tile.layers)` (insertion order = byte order); extent is 4096 for all.
  - [x] 2. **Schema (AC 2):** for every layer, the set of property names over all features is a subset of the contract attributes, areas features have `feature.id` of type number equal to the table's `fid` (below 2^53), and no feature has a property `id` in the areas layer.
  - [x] 3. **Zoom ranges (AC 3):** inside the rolled-back transaction `UPDATE kataster_metadata_gemeinden SET areasminzoom=11 WHERE id='<A>'` and `=13 WHERE id='<B>'`, `mergedmaxzoom=12` for A; render the same tile column (a tile at z11, z12, z13 that covers both) and count features per layer and `gemeinde`: A areas present from z11, B areas absent at z11/z12 and present at z13, A merged absent at z13 and present at z12, B merged present at z13 (default 14).
  - [x] 4. **Thinning (AC 4):** count bezeichnungen at z14, z13, z12 for a fixed bbox: strictly fewer than at z15, monotone, and the *same* points survive in two different tiles covering the same point (a point at a tile border appears in both neighbours or in neither); orte analogous at z11 vs z12.
  - [x] 5. **Part filter (AC 5):** for ≥ 20 tiles over the two Kreise at z ≥ 9 (all tiles of one z, e.g. z14 around both areas), render `kreis='dortmund'` and `kreis='bochum'` and without filter; decode, merge the layers of the two filtered ones (concatenate features per layer), compare as sorted signatures (`layer|id|type|properties|geometry`, as `merge.mjs` does) with the unfiltered one. Equal for all tiles. Also: with `kreis='bochum'` no feature of a dortmund Gemeinde appears and the admin layer contains exactly the `kataster_tile_admin` rows with `kreis='bochum'`.
  - [x] 6. **Determinism (AC 6):** render the same 20 tiles twice → byte-identical (`Buffer.equals`). Rebuild Gemeinde A (`rebuildTileTables(A)`) and render a tile that only contains B again → still byte-identical to before.
  - [x] 7. **Preview end to end:** `npm run build`, start `genmap preview` (separate process, port from `PREVIEW_PORT`), `curl -s -o t.pbf -w "%{http_code} %{size_download}" http://localhost:9000/tiles/14/8500/5600.pbf` returns 200 and a non-empty decodable tile where data exists; `/tiles/0/0/0.pbf` returns 200 (was 400 before), `/tiles/3/9/0.pbf` returns 400; calling it twice (second time from the tile cache) returns the same bytes; after `genmap metadata` or `generate-info` the cache token changes (`tilecache/generation.txt`). Stop the preview process afterwards.
  - [x] 8. `EXPLAIN` of one areas query (with the real `$n` values, e.g. via `PREPARE`/`EXPLAIN EXECUTE` or literal substitution) uses `kataster_tile_areas_geo_idx`. With the tiny tables of the transaction the planner may choose a seq scan; if so, `SET LOCAL enable_seqscan=off` for the check and note it.
  - [x] 9. **Timing:** time `renderTile` for one z10, one z13 and one z16 tile in the real (committed) tile tables and put the numbers into the Completion Notes. If the real tile tables are empty (most done Gemeinden still lack `fid`), say so and give the numbers from the transaction instead; the full-pyramid timing is Story 1.6.
  - [x] Put the results (counts, equal/unequal, timings) into the Completion Notes.

## Dev Notes

### Scope boundary (what this story does NOT do)

- No `export-tiles`, no quadtree walk, no gzip, no tilejson generation, no size budget check (all Story 1.6). `renderTile` renders **one** tile and returns raw MVT bytes.
- No S3, no parts, no merge of tiles in Node, no `@maplibre/vt-pbf`/`@mapbox/vector-tile`/`pbf` as repo dependencies (Epic 2). They are only used in the throwaway verification script, installed in the scratchpad.
- No change to `tileTables.ts` rebuild logic, the table schema, `tileCache.ts`, `public/tilejson.json`, the metadata JSON writers, or `kataster_areas_1826`/`kataster_buildings_1826` views.
- No new CLI command or option. `genmap preview` keeps its port and routes. No authentication/hardening of the preview (project rule).
- No removal of the old `kataster_areas_1826` view etc. — the tile tables are *built from* them.

### Current state of the files you touch (read before editing)

- `src/services/preview/vectortiles.ts` (171 lines): an Express router `GET /:zoom/:x/:y.:format`. `Tile` class + `tileToEnvelope` (pure Mercator math, replaced by `ST_TileEnvelope`) + `tileIsValid` (**buggy**: `!tile.x || !tile.y || !tile.zoom` rejects 0, so tiles in column/row 0 and z0 are 400; also the 400 branch calls `res.sendStatus(400)` and then `res.send(...)`, which throws "Cannot set headers after they are sent") + `envelopeToSQL` (the old per-request SQL: reads `kataster_areas_1826`, `kataster_gen_*` directly, zoom `< 15` swaps areas for a per-tile `ST_Union` merged layer — the new tables do this per Gemeinde via `areasMinZoom`/`mergedMaxZoom`; areas id column is the `SERIAL` `id`, the new one is `fid`) + `sqlToPbf` + the router (cache get → render → cache put → respond). **Preserve:** route shape `/tiles/:z/:x/:y.:format`, cache behavior (including caching empty tiles as zero-length buffers: `tileCache.get` returns `null` for "not cached", a zero-length Buffer for "empty"), the response headers, `export default router`.
- `src/services/preview/preview.ts` — mounts `app.use('/tiles', vectortiles)`; unchanged. It uses `console.log` (accepted exception). It does **not** contain a `PREVIEW_STATIC_TILES` hook.
- `src/services/preview/tileCache.ts` — memory + disk cache keyed by a generation token written by `invalidate()`; `get` → `Buffer | null`, `put`. Unchanged. The disk cache lives under `KATASTER_PATH/tilecache/`.
- `src/cli.ts` — `generate`/`map`: `generateMap` then `tileCache.invalidate()`; `generate-info`: `generateUrkatasterInfo(null)`, `rebuildTileTables(null)`, `tileCache.invalidate()`; `metadata`: `generateMetadata()`, `rebuildTileTables(null)` — **no** invalidate (the gap closed in Task 3).
- `src/services/map/kataster/tileTables.ts` — the seven tables (see Layer contract), created lazily by `ensureTileTables()`; the renderer reads them and must **not** call `ensureTileTables()` (that creates tables as a side effect and takes time); on a missing table give the German hint above.
- `src/utils/database` (`#utils/database`): `getClient()` is one lazy `pg.Client`; `query({ text, values })`.

### Layer contract (Story 1.4 tables → tile layers; AD-6, do not change names)

| Layer (in tile order) | Table | Attributes in the tile | Feature id | `ORDER BY` inside the MVT subquery |
| --- | --- | --- | --- | --- |
| `kataster_areas_1826v2` | `kataster_tile_areas` | `gemeinde, flur, flurstueck, flaeche, eigentuemer, artikel, typplain, typ` | `fid` | `fid` |
| `kataster_areas_merged_1826` | `kataster_tile_merged` | `gemeinde, flur, typ` | – | `gemeinde COLLATE "C", rid` |
| `kataster_buildings_1826` | `kataster_tile_buildings` | `gemeinde, flur, flurstueck, bezeichnung, typ, hnr` | – | `gemeinde COLLATE "C", rid` |
| `kataster_strassen_1826` | `kataster_tile_strassen` | `gemeinde, name` | – | `gemeinde COLLATE "C", rid` |
| `kataster_bezeichnungen_1826v3` | `kataster_tile_bezeichnungen` | `gemeinde, flur, name, typ` | – | `gemeinde COLLATE "C", rid` |
| `kataster_orte_1826v1` | `kataster_tile_orte` | `gemeinde, flur, name, typ` | – | `gemeinde COLLATE "C", rid` |
| `kataster_admin_1826v1` | `kataster_tile_admin` | `id, type, name` | – | `type COLLATE "C", id COLLATE "C"` |

`ST_AsMVT` takes the feature id from a column named in its 5th argument, and that column is then **not** written as a property — so selecting `fid` and passing `'fid'` as id column yields `feature.id = fid` and no `fid`/`id` property. Because the new areas query never selects a column named `id`, the property `id` is absent automatically (AD-13). Do not select `gemeinde`-less or `rid`/`kreis` columns into the subquery `q`: every column other than `geom` and the id column becomes a tile property.

The names `flurstueck`, `typplain`, `artikel` are the **lower-case** column names of the tile tables (Postgres folded the unquoted names). The old preview emitted `typPlain` in the SQL, which the client received as `typplain` too; the frontend reads `typ`, `gemeinde`, `flur`, `flurstueck` only (AD-13), so no consumer changes.

### Tile SQL (reference text — adapt, keep the semantics)

Parameters: `$1 z`, `$2 x`, `$3 y` (all `::int`), `$4 simplification tolerance` (`::float8`), further per layer (below). The envelope `e` is built once per layer query:

```sql
SELECT ST_AsMVT(q, 'kataster_buildings_1826', 4096, 'geom') AS m FROM (
  SELECT t.gemeinde, t.flur, t.flurstueck, t.bezeichnung, t.typ, t.hnr,
         ST_AsMVTGeom(CASE WHEN $4::float8 > 0 THEN ST_SimplifyPreserveTopology(t.geom, $4::float8) ELSE t.geom END,
                      e.b, 4096, 80, true) AS geom
  FROM kataster_tile_buildings t,
       (SELECT ST_TileEnvelope($1::int,$2::int,$3::int) AS g, ST_TileEnvelope($1::int,$2::int,$3::int)::box2d AS b) e
  WHERE t.geom && e.g
  ORDER BY t.gemeinde COLLATE "C", t.rid) q
```

- **Envelope buffer:** `geom && e.g` selects features touching the tile *without* buffer, so a polygon lying 30 units outside the tile (inside the 80-unit buffer) is not drawn into the buffer zone of this tile. The spike used the plain tile envelope and was verified against tippecanoe visually and semantically (spike README, memlog "maintainer checked the tiles in the frontend via the preview, found them correct"); keep `geom && e.g` for parity with the spike. Do not "improve" it (it would change tile bytes and break the AD-5 baseline); if you see clipping artefacts at tile borders, note them as a finding instead.
- **areas:** same shape, columns `fid, gemeinde, flur, flurstueck, flaeche, eigentuemer, artikel, typplain, typ`, id column `'fid'`, join `LEFT JOIN kataster_metadata_gemeinden g ON g.id = t.gemeinde`, filter `$1::int >= COALESCE(g.areasminzoom, $5::int)` (`$5` = `DEFAULT_AREAS_MIN_ZOOM`). `ORDER BY t.fid`.
- **merged:** join as above, filter `$1::int <= COALESCE(g.mergedmaxzoom, $5::int)` (`$5` = `DEFAULT_MERGED_MAX_ZOOM`); columns `gemeinde, flur, typ`.
- **bezeichnungen / orte:** no simplification; thinning filter `AND mod(abs(hashtextextended(coalesce(t.name,'')||'/'||coalesce(t.flur::text,'')||'/'||ST_AsText(t.geom), 0)), 1000) < $5::int`, `$5` = `thinThreshold(15 | 12, z)`. Orte with `fullZoom` 12 use the same SQL text.
- **admin:** columns `id, type, name` (**the admin table's own `id`, `type`, `name` are properties** — here `id` is the border's id, e.g. the Gemeinde id, which is the existing `kataster_admin_1826v1` attribute; no feature id is passed). `ORDER BY t.type COLLATE "C", t.id COLLATE "C"`.
- **Part filter variants:** append `AND t.gemeinde IN (SELECT g2.id FROM kataster_metadata_gemeinden g2 JOIN kataster_metadata_buergermeistereien b ON b.id=g2.buergermeisterei WHERE b.kreis=$6)` (gemeinde tables; the `$5` index shifts for areas/merged — number parameters per layer carefully or use named positions built by a small helper) and `AND t.kreis=$6` for admin.
- **Simplification of merged:** `ST_SimplifyPreserveTopology` on a multi-polygon is slow-ish at low zoom (the spike measured the whole z0–16 pyramid at 92 s with 4 workers; see spike README). Do not add `ST_Simplify` variants or caching; Story 1.6 measures the whole run (NFR8).
- **`ST_AsMVT` returns `bytea`**, empty (zero length, not NULL — `ST_AsMVT` of zero rows returns an empty bytea; `node-pg` gives a zero-length `Buffer`) when no feature survives. Skip zero-length results when concatenating.
- **Composite concatenation** of MVT layer messages is valid: a vector tile is a repeated `layers` field, so the byte-concatenation of single-layer tiles is a valid tile (the spike relies on this, as did the old preview).

### Why the part filter is by Kreis and what the admin layer needs

AD-2: the Kreis is the ownership boundary. A part is "the tile as it looks with only this Kreis's data". Story 1.4 stores the admin borders per Kreis in `kataster_tile_admin.kreis` (Gemeinde borders of its done Gemeinden, its Bürgermeistereien, the Kreis itself), so `kreis=$6` is the whole admin filter. For the other six layers the Kreis of a Gemeinde is `kataster_metadata_gemeinden → kataster_metadata_buergermeistereien.kreis` (the same path `generateAdminAreas`/`rebuildTileTables` use). Merging filtered tiles of all Kreise equals the unfiltered tile **semantically** (same features), not byte-wise (feature order inside a layer differs; Epic 2's assemble re-sorts canonically). The AC says "semantically", so the check compares sorted feature signatures.

Caveat for the check: a feature that **crosses a tile edge** is clipped identically in both renderings (same geometry, same envelope), so signatures match; simplification is per feature (`ST_SimplifyPreserveTopology` on one geometry), so it cannot depend on the neighbours — **except `merged`**, which is already per Gemeinde/Flur/typ and therefore also independent of the filter. If the signature comparison fails for `merged` or `admin`, report the exact tile and layer instead of weakening the check.

### Existing database / what to expect when verifying

- Most of the 49 done Gemeinden in the local DB still have `fid IS NULL` (Story 1.1). The 1.4 guard skips such a Gemeinde **entirely** (all seven tables), so un-regenerated Gemeinden are absent from every tile layer, and the preview shows an empty map for them. The old preview showed everything straight from `kataster_gen_*`. **State this prominently in the Completion Notes and in the hand-over message:** until the maintainer regenerates the Gemeinden (`genmap generate <id>`), the preview is empty for them. Do **not** add a fallback to the old tables (it would keep two renderers alive, which is what this story removes).
- A stale `dist/` is not an issue for `npm run build`; the verification script imports from `dist/`.

### Pitfalls

- **Parameter typing:** `pg` sends untyped parameters; Postgres infers from usage. `ST_TileEnvelope($1,$2,$3)` and `mod(...) < $5` need explicit casts (`$1::int`, `$5::int`, `$4::float8`) or Postgres reports "could not determine data type of parameter $n". Use each parameter consistently with the same cast. A parameter that appears only in some SQL variants must not be passed unused (`pg` errors with "bind message supplies N parameters, but prepared statement requires M"): build `values` together with the SQL.
- `ST_AsMVTGeom(geom, bounds, extent, buffer, clip)` — the 3rd–5th arguments are `extent, buffer, clip_geom`; the spike passes `4096, 80, true` literally via template constants; use the exported constants, never repeat the numbers.
- `ST_AsMVT(q, name, extent, geom_name, feature_id_name)` — for layers without feature id pass only `'geom'` as 4th argument (the 5th is optional); passing `NULL` for the id column is also accepted but is less readable.
- **`ST_TileEnvelope` is PostGIS ≥ 3.0** — the NFR7 floor; that's why `assertPostgisVersion` runs on this path.
- **z16 means no simplification and not `ST_AsMVTGeom` with another extent** — `tileTolerance(16) = 0`; at z17+ the tile is invalid anyway (`isValidTile`).
- **Sorting bytea/text keys:** `COLLATE "C"` on `gemeinde` and admin `type`/`id` in `ORDER BY` — the database default is `de_DE.UTF-8` (AD-5). `rid`/`fid` are numeric.
- Tiles that touch no feature must be cached as empty and answered 200 with `Content-Length: 0` (current behavior). MapLibre/Mapbox GL treats 200 with an empty body as an empty tile; do not switch to 204 or 404.
- The preview's Express handler must `return` after sending the 400; do not call `res.send` after `res.sendStatus`.
- Windows/Git-Bash: when verifying with `curl`, quote URLs; use `-o NUL` or a scratchpad path, not `/dev/null` in PowerShell.
- Project rules: ESM, `import * as X from '#alias/file'`, no relative imports, no `console.log` in service code (`consola`, German messages), parameterized SQL (`{ text, values }`; the only interpolations allowed are constant table/column names and the constant SQL fragments built from the `LAYERS` list), `strictNullChecks` off, `noImplicitReturns` on, `lib` es2017 (no `Array.prototype.flat`, no `Object.fromEntries`, no `replaceAll`), 4-space indentation, no comments unless non-obvious.
- Commit directly to `main` (never another branch), English message, only the files of this story (plus the separate 1.4 housekeeping commit in Task 0). The working tree has unrelated untracked files (`TODO.txt`, `_bmad-output/`, `docs/`, `public/styles.json`) that must not be committed unless asked. Run `npm run create` before committing.

### Architecture requirements

- AD-14: tiles by `ST_AsMVT`/`ST_AsMVTGeom` (extent 4096, buffer 80, clip), geometry already in EPSG:3857 (no per-tile transform), `ST_SimplifyPreserveTopology` with a multiple of one tile unit (default 1, below z16 only); the preview calls the same tile SQL as the publication; thinning of the point layers is a deterministic hash filter, not a spatial rule.
- AD-5: fixed layer order from the list, `COLLATE "C"` sort keys, canonical feature order inside each layer; no timestamps.
- AD-6/AD-13: layer names and attributes unchanged, areas feature id `fid`, property `id` dropped.
- AD-7: `areasMinZoom`/`mergedMaxZoom` per Gemeinde at render time (defaults 13/14).
- AD-4: nothing in a Gemeinde's tile contribution depends on other Gemeinden (thinning key, per-feature simplification, per-Gemeinde `rid`).
- FR4, FR5, FR11, NFR1, NFR7.
- [Source: ARCHITECTURE-SPINE.md#AD-4, #AD-5, #AD-6, #AD-7, #AD-13, #AD-14; epics.md#Story 1.5]

### Testing standards

- Mocha + Chai `expect`; specs in `src/test/*.spec.cjs`; only pure functions are unit tested (`tileLayers.ts`); SQL and rendering are verified manually (Task 5) because no DB test harness exists. `package.json` `test` glob: `src/test/**/*.cjs`.

### Project Structure Notes

- New: `src/services/map/kataster/tileLayers.ts` (pure), `src/services/map/kataster/tileRenderer.ts` (DB), `src/test/tileLayers.spec.cjs`.
- Modified: `src/services/preview/vectortiles.ts` (reduced to routing + cache + `renderTile`), `src/cli.ts` (`metadata` invalidates the tile cache).
- Story 1.6 will import `LAYERS`, `renderTile` (adding gzip) and `MAX_ZOOM`; keep their names stable and exported.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 1.5: Shared tile renderer in the preview]
- [Source: _bmad-output/planning-artifacts/epics.md#Functional Requirements (FR4, FR5, FR11), Non-Functional Requirements (NFR1, NFR7)]
- [Source: _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-4, #AD-5, #AD-6, #AD-7, #AD-13, #AD-14]
- [Source: _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/spike/lib.mjs] (`LAYERS`, `tileSql`, `tolFor`, `renderTile`), [spike/merge.mjs] (part split + semantic comparison), [spike/README.md]
- [Source: _bmad-output/implementation-artifacts/1-4-tile-source-tables.md] (tile table schema, Layer contract, Review Findings/deferred)
- [Source: src/services/preview/vectortiles.ts, tileCache.ts, preview.ts; src/cli.ts]
- [Source: src/services/map/kataster/tileTables.ts, zoomRange.ts]
- [Source: _bmad-output/project-context.md#Critical Implementation Rules]

### Previous Story Intelligence (1.1–1.4)

- Recurring pattern: a pure helper without `#` aliases plus a `.cjs` spec that `require`s it (`areaFid.ts`, `duplicateAreas.ts`, `zoomRange.ts`, `postgisVersion.ts`); 80 tests are green. Repeat for `tileLayers.ts`; everything else is SQL verified manually in a rolled-back transaction with scratchpad scripts importing `dist/`.
- 1.4 review findings that touch this story: (a) `assertPostgisVersion` on the render path (done here), (b) `tileCache.invalidate()` after `metadata` (done here), (c) merged `ST_Union` without `ST_MakeValid` (still deferred; the renderer only reads the merged table), (d) no schema versioning of the tile tables (deferred).
- 1.4 reviews repeatedly found magic constants duplicated between SQL and TypeScript and PostgreSQL identifier case-folding: therefore the numbers (extent, buffer, thresholds, default zooms) are TypeScript constants passed as parameters, and the camelCase metadata columns are written in lower case in SQL.
- 1.3 added `areasMinZoom`/`mergedMaxZoom` to `kataster_metadata_gemeinden` (`SMALLINT NOT NULL DEFAULT 13/14`) with defaults in `zoomRange.ts`; Story 1.4 left them to this story.
- 1.1 → `fid` is NULL for un-regenerated Gemeinden; 1.4's guard then skips them entirely (see "Existing database").
- Deferred from earlier reviews (do not fix here): `TableLoader.readOptionalString` throws on value-less cells; header scan limited to A–Z [`_bmad-output/implementation-artifacts/deferred-work.md`].

### Git Intelligence

Recent commits (`5cac8da` tile tables, `bbce547` zoom ranges, `15dd4c0`, `38e9d3c`, `dc2601c`) are small, English, direct to `main`; each added one pure helper + `.cjs` spec and kept DB code in `src/services/map/kataster/`. `5cac8da` introduced `tileTables.ts`; the uncommitted diff on top of it is the review fix described in Task 0. `src/services/preview/*` was not touched by any of them, so the old `vectortiles.ts` is exactly as in the Mapbox-era preview.

### Latest Technical Information

- PostGIS 3.6.2 / GEOS 3.14.1 / PostgreSQL 18 locally. `ST_TileEnvelope` (3.0), `ST_AsMVT`/`ST_AsMVTGeom` (2.4+/3.0), `ST_SimplifyPreserveTopology` (all), `hashtextextended` (PostgreSQL 11). In PostGIS 3.x `ST_AsMVTGeom` takes `(geom, bounds box2d, extent int default 4096, buffer int default 256, clip_geom bool default true)`; the old preview relied on the defaults (buffer 256), the new contract fixes buffer 80.
- `ST_AsMVT(anyelement row, text name, integer extent, text geom_name, text feature_id_name)` — all optional after the row.
- Express ^5.2.1: rejected promises from async route handlers reach the error handler (no `express-async-errors` needed); `req.params` with `:y.:format` pattern works as today.
- For the verification script only (not repo deps): `@mapbox/vector-tile` 3.0.0, `pbf` 5.2.0 (named export `PbfReader`), as pinned in the spine's Stack table.

### Project Context Reference

All rules in `_bmad-output/project-context.md` apply (aliases, `consola` in German, no `console.log` in services, parameterized SQL, pure ESM, `database.close()` only in the CLI wrapper, single `pg.Client` via `database.getClient()`).

## Dev Agent Record

### Agent Model Used

claude-sonnet-5-5

### Debug Log References

- `npm run create`: build green, 101 tests passing (80 before + 21 new in `tileLayers.spec.cjs`).
- `grep -rn PREVIEW_STATIC_TILES src dist`: no hit. The hook is not present in the repository.
- The local PostgreSQL was initially unreachable; the user enabled port forwarding and verification then ran.

### Completion Notes List

- Task 0: the Story 1.4 review patch was already committed as `d5f4a91` before this session; nothing left to do.
- Tasks 1 and 4 done: `tileLayers.ts` + `tileLayers.spec.cjs` (the story's `tileTolerance(15)` of ~0.29861 was slightly off; the formula gives 0.298582, the spec uses that).
- Tasks 2, 3 and 5 done. Verification ran against the local `pdo` DB (PostGIS 3.6.2) inside one transaction that was rolled back (the DB predated Stories 1.3/1.4: zoom columns, `fid` and tile tables were created in the transaction only; afterwards `to_regclass('kataster_tile_areas')` is NULL again). Set up: dellwig, courl (Kreis dortmund), somborn (Kreis bochum).
  - Bug found and fixed during verification: point layers do not reference the tolerance, so `$4` had no type ("could not determine data type of parameter $4"); the tolerance is now only passed to layers that simplify.
  - AC1: best z16 tile 16/34105/21791 has six of seven layers in list order; extent 4096 everywhere. AC2: 2786 areas features checked, `feature.id` is a number, no property `id`, all properties are within the contract.
  - AC3 (dellwig areasMinZoom 11/mergedMaxZoom 12, courl 13/14; feature counts over covering tiles): z11/z12 dellwig areas 151, courl 0; z13 dellwig 166, courl 245; merged dellwig 15 at z11 and z12, 0 at z13; courl merged present z11-z14.
  - AC4 (counts over covering tiles): bezeichnungen z12:6 z13:10 z14:21 z15:52; orte z10:0 z11:2 z12:5. Monotone. Not separately checked: a point on a tile border appearing in both neighbours (the hash key depends only on the point).
  - AC5: 34 non-empty z13 tiles, merging the `dortmund` and `bochum` renders equals the unfiltered render in all 34 (sorted signatures); `bochum` contains no foreign Gemeinde features and only its own admin rows.
  - AC6: 20/20 tiles byte-identical on second render; rebuilding dellwig left 3/3 somborn-only z14 tiles byte-identical. Preview: `3/9/0.pbf`, `17/0/0.pbf` and `.png` give 400; `0/0/0.pbf` is no longer 400 (it gives 500 with the German "Tile-Tabellen fehlen" hint because the committed DB has no tile tables yet). Not run: a 200 response and tile-cache hit through the preview, since that needs `genmap generate`/`metadata` to write the tile tables for real.
  - Step 8: `kataster_tile_areas_geo_idx` is used (Bitmap Index Scan) with `enable_seqscan=off`. Step 9 timings (tiny tables): z10 355 ms, z13 362 ms, z16 314 ms per tile (includes first-call PostGIS check/plan; real tables are empty/un-regenerated).
- **Until the maintainer regenerates the Gemeinden (`genmap generate <id>`) the preview is empty for them**: 46 of the done Gemeinden still have no `fid` and are skipped entirely. The committed DB also needs `genmap metadata` once so the tile tables exist.
- `PREVIEW_STATIC_TILES` is not present in the repository (grep over `src` and `dist`); `spike/README.md` was left untouched.

### File List

- src/services/map/kataster/tileLayers.ts (new)
- src/services/map/kataster/tileRenderer.ts (new)
- src/test/tileLayers.spec.cjs (new)
- src/services/preview/vectortiles.ts (modified)
- src/cli.ts (modified)

### Change Log

- 2026-11-28: Story created (ready-for-dev).
- 2026-11-28: Pure helper, renderer and preview switch implemented; DB verification done (rolled-back transaction), status review.

### Review Findings

Code review 2026-11-28 (diff `d5f4a91..HEAD`, three layers run inline by one reviewer, no subagents): 1 decision-needed, 0 patch, 2 defer, 5 dismissed.

- [x] [Review][Decision] Task 5.7 (preview end to end) is ticked `[x]` but the Completion Notes say the 200 response and the tile-cache hit through the preview were not run (no tile tables in the committed DB) — AC6 ("the preview answers using this renderer... rendering one tile twice yields identical bytes") is verified only at renderer level. Options: accept as is, or run `genmap metadata` and verify `/tiles/0/0/0.pbf` → 200, repeated request from the cache, then tick the task. — resolved: accepted as is (user, 2026-11-28); preview end-to-end check left to the first real `genmap metadata` run.
- [x] [Review][Defer] AC2, AC3, AC5 and AC6 (decoded schema, zoom ranges, Kreis-filter equivalence, byte-identical renders) and the tile-border thinning check have no automated regression test; only pure helpers are unit tested [src/test/tileLayers.spec.cjs] — deferred, no DB test harness exists (accepted in the story's Testing standards)
- [x] [Review][Defer] The thinning hash (`ST_AsText(t.geom)` + `hashtextextended`) is evaluated per row even at/above the full zoom, where the threshold is 1000 and the filter always passes [src/services/map/kataster/tileRenderer.ts:36-39] — deferred, perf only, SQL shape is prescribed by the spec
