---
baseline_commit: bbce547
---

# Story 1.4: Tile source tables

Status: done

## Story

As the maintainer,
I want derived tile tables in EPSG:3857 for all seven layers, rebuilt per Gemeinde,
so that tiles can be rendered quickly and deterministically.

## Acceptance Criteria

1. **Given** generated data, **when** the tile tables are rebuilt for a Gemeinde (as the last step of `generate` and `map`), **then** `kataster_tile_areas` (with `fid`), `_merged`, `_buildings`, `_strassen`, `_bezeichnungen`, `_orte` and `_admin` hold only done data (Fluren with `done=true`, admin geometries only for done Gemeinden), geometry in 3857 and a GiST index.
2. **Given** the merged layer, **when** it is built, **then** it is `ST_Normalize(ST_Union(geom ORDER BY fid))` grouped by `gemeinde, flur, typ`.
3. **Given** the same data rebuilt twice, **when** the tables are compared, **then** their content is identical, with a per-Gemeinde row key that does not depend on other Gemeinden.
4. **Given** one Gemeinde is rebuilt, **when** it finishes, **then** the rows of all other Gemeinden are unchanged **and** the Gemeinde, Bürgermeisterei and Kreis borders for the affected Kreis are recomputed.
5. **Given** a PostGIS older than 3.0, **when** the tile tables are built or a tile is rendered, **then** it stops with a German error naming the required version (NFR7).

## Tasks / Subtasks

- [x] Task 1: Pure PostGIS version check `src/services/map/kataster/postgisVersion.ts` (AC: 5)
  - [x] `export const MIN_POSTGIS_VERSION = '3.0'`.
  - [x] `export function parsePostgisVersion(raw:string):number[]` — takes the string of `SELECT postgis_lib_version()` (e.g. `"3.6.2"`, `"3.0.0"`, `"2.5.5"`), returns `[major, minor, patch]`; throws a German `Error` for anything that does not start with `<int>.<int>`.
  - [x] `export function assertPostgisVersion(raw:string, min:string = MIN_POSTGIS_VERSION):void` — throws `new Error(`PostGIS ${raw} ist zu alt: erforderlich ist PostGIS ${min} oder neuer (ST_TileEnvelope, ST_AsMVT)`)` when `raw < min`; compares numerically per component (`3.10` > `3.9`, string comparison is wrong).
  - [x] No `#...` alias imports and no `database`/`consola` imports, so the `.cjs` spec can `require` it (same constraint as `areaFid.ts`, `zoomRange.ts`).
- [x] Task 2: Tile table schema in `src/services/map/kataster/tileTables.ts` (AC: 1, 3)
  - [x] New module (aliases `#kataster/...`, `#utils/database`, `consola`; namespace imports). Exports `ensureTileTables()`, `dropTileTables()`, `rebuildTileTables(gemeinde:GemeindeId|null)` (Task 3/4). It is *generation* code, so it lives beside `mapWriter.ts` and may import `map/kataster` and `database` (AD-3 only forbids that for `publish/assemble`).
  - [x] `ensureTileTables()` is idempotent (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`) and first calls `assertPostgisVersion(...)` with the result of `SELECT postgis_lib_version() AS v`. Tables (all geometry in EPSG:3857, GiST index `<table>_geo_idx` on `geom`; every table also has the btree/PK noted):

    | Table | Columns (tile attributes in **bold**) | Key |
    | --- | --- | --- |
    | `kataster_tile_areas` | `fid BIGINT`, **`gemeinde`**, **`flur SMALLINT`**, **`flurstueck`**, **`flaeche`**, **`eigentuemer`**, **`artikel`**, **`typplain`**, **`typ SMALLINT`**, `geom geometry(Polygon,3857)` | `PRIMARY KEY (fid)` |
    | `kataster_tile_merged` | `gemeinde`, `rid INTEGER`, **`flur`**, **`typ`**, `geom geometry(Geometry,3857)` | `PRIMARY KEY (gemeinde, rid)` |
    | `kataster_tile_buildings` | `gemeinde`, `rid`, **`flur`**, **`flurstueck`**, **`bezeichnung`**, **`typ VARCHAR(64)`**, **`hnr`**, `geom geometry(Polygon,3857)` | `PRIMARY KEY (gemeinde, rid)` |
    | `kataster_tile_strassen` | `gemeinde`, `rid`, **`name`**, `geom geometry(LineString,3857)` | `PRIMARY KEY (gemeinde, rid)` |
    | `kataster_tile_bezeichnungen` | `gemeinde`, `rid`, **`flur`**, **`name`**, **`typ`**, `geom geometry(Point,3857)` | `PRIMARY KEY (gemeinde, rid)` |
    | `kataster_tile_orte` | same as bezeichnungen | `PRIMARY KEY (gemeinde, rid)` |
    | `kataster_tile_admin` | `kreis`, **`id`**, **`type`**, **`name`**, `geom geometry(Geometry,3857)` | `PRIMARY KEY (type, id)` |

    `gemeinde` is `VARCHAR(64)` as in `kataster_gen_*`. Tile attribute names are exactly the lower-case column names the existing preview query emits (`flurstueck`, `artikel`, `typplain` — Postgres folds the unquoted `typPlain` of the view to `typplain`). `gemeinde` is a tile attribute of every layer except `admin` (bold only in `areas`, where it is listed among the attributes; for the other tables it is also an attribute, see "Layer contract" in Dev Notes). `rid`, `fid` (the feature id, not a property), `kreis` and `geom` are never properties.
  - [x] Add an index on `kataster_tile_admin (kreis)` (used by the Kreis rebuild and by the part filter of Story 1.5).
  - [x] `dropTileTables()` drops all seven tables (`DROP TABLE IF EXISTS`); call it from `mapWriter.cleanUp()` next to the other drops, so `generate` without argument (which drops and recreates everything) starts from clean tile tables. `cleanUpGemeinde()` is **not** touched.
- [x] Task 3: Per-Gemeinde rebuild (AC: 1, 2, 3, 4)
  - [x] `rebuildTileTables(gemeinde)`:
    1. `ensureTileTables()`.
    2. For `gemeinde == null`: the list is every `GEMEINDEN` entry with `isPartsDone()`, in `ORDER BY id COLLATE "C"` order; plus, for a Gemeinde that is no longer done or no longer exists, nothing else is deleted here (see "Stale rows" in Dev Notes). Log `consola.start` per Gemeinde, `consola.success` at the end.
    3. For each Gemeinde: `DELETE FROM kataster_tile_<layer> WHERE gemeinde=$1` for the six Gemeinde-keyed tables, then the `INSERT … SELECT` below, all with `$1` = Gemeinde id (parameterized, `{ text, values }`).
    4. After the Gemeinden, rebuild the admin table once per affected Kreis (Task 4), then `ANALYZE` the seven tables.
  - [x] Guard before inserting `kataster_tile_areas` of a Gemeinde: `SELECT count(*) FROM kataster_gen_areas WHERE gemeinde=$1 AND fid IS NULL`. If > 0: for an explicit single Gemeinde throw `Error(`Gemeinde ${id} hat ${n} Parzellen ohne fid; bitte "genmap generate ${id}" ausführen`)`; for `null` log `consola.warn` with the same text, **skip that Gemeinde entirely** (its old tile rows are left as they are) and continue. Rationale: after Story 1.1 only regenerated Gemeinden have fids (the local DB currently has 133,304 areas with `fid IS NULL`); a NULL would violate the PK and abort the whole run.
  - [x] Done rule (AD-8), written once as a SQL fragment used by every statement, equal to the spike (`spike/setup.mjs`): `EXISTS (SELECT 1 FROM kataster_metadata_fluren f WHERE f.gemeinde=x.gemeinde AND f.id=x.flur AND f.done=true)`.
  - [x] Statements (columns/aliases as in the table above; port from `spike/setup.mjs` but see the differences marked **change**):
    - **areas:** `SELECT a.fid, a.gemeinde, a.flur, a.nr AS flurstueck, a.flaeche, a.eigentuemer, a.mutterrolle AS artikel, a.typplain, a.typ, ST_Transform(a.the_geom,3857) FROM kataster_areas_1826 a WHERE a.gemeinde=$1 AND <done>`. Source is the **view** `kataster_areas_1826` (`fortschreibung IS NULL`, LEFT JOIN `kataster_urkataster_info` for flaeche/eigentuemer/…), exactly like today's preview. **change:** no re-computation of `fid` (Story 1.1 stores it), no `ROW_NUMBER`.
    - **merged:** from the just-inserted `kataster_tile_areas` of this Gemeinde: `SELECT gemeinde, row_number() OVER (ORDER BY flur, typ), flur, typ, geom FROM (SELECT gemeinde, flur, typ, ST_Normalize(ST_Union(geom ORDER BY fid)) AS geom FROM kataster_tile_areas WHERE gemeinde=$1 GROUP BY gemeinde, flur, typ) m`. `ST_Normalize(ST_Union(geom ORDER BY fid))` is mandatory (AD-5: an unordered union differed in 6 of 4380 tiles between two identical runs). **change:** `rid` is `row_number()` over **this Gemeinde only**; the spike numbered over all Gemeinden, so one rebuilt Gemeinde would shift every other Gemeinde's `rid` (violates AC 3/4).
    - **buildings:** `FROM kataster_gen_buildings b WHERE b.gemeinde=$1 AND b.yearfrom<=1825 AND b.yeartill>=1825 AND <done>` (same year filter as today's preview; note there is **no** `fortschreibung IS NULL` filter here, unlike the view for areas — keep it that way, it is current behavior). `rid = row_number() OVER (ORDER BY b.flur, b.nr COLLATE "C", b.typ COLLATE "C", b.bezeichnung COLLATE "C", b.hnr COLLATE "C", md5(ST_AsBinary(b.the_geom)) COLLATE "C")`. **change:** `typ` is a VARCHAR here, so it needs `COLLATE "C"` (the spike omitted it); `bezeichnung`/`hnr` added to the key.
    - **strassen:** `FROM kataster_gen_strassen s WHERE s.gemeinde=$1 AND ((s.flur IS NOT NULL AND <done on s>) OR (s.flur IS NULL AND EXISTS (SELECT 1 FROM kataster_metadata_fluren f WHERE f.gemeinde=s.gemeinde AND f.done=true)))` (flur-less Strassen count if any Flur of the Gemeinde is done; 402 of 1117 rows today have `flur IS NULL`). `rid = row_number() OVER (ORDER BY s.name COLLATE "C", md5(ST_AsBinary(s.the_geom)) COLLATE "C")`.
    - **bezeichnungen:** `WHERE b.gemeinde=$1 AND (b.typ IS NULL OR b.typ=0) AND <done>`; **orte:** `WHERE b.gemeinde=$1 AND b.typ=1 AND <done>`; both `rid = row_number() OVER (ORDER BY b.flur, b.name COLLATE "C", md5(ST_AsBinary(b.the_geom)) COLLATE "C")`. (All 4167 current rows have a flur; a row with `flur IS NULL` is not done and is excluded, as in the spike.)
  - [x] Every `rid` window orders **only within the Gemeinde** and ends in `md5(ST_AsBinary(geom)) COLLATE "C"`, so rows identical in all keys are interchangeable. Every string key uses `COLLATE "C"` (the database default here is `de_DE.UTF-8`).
  - [x] Byte-stability is verified at the table level, not only visually: see Task 6.
- [x] Task 4: Admin layer per Kreis (AC: 1, 4)
  - [x] Rebuild per **Kreis**, not per Gemeinde, because Bürgermeisterei and Kreis borders depend on all done Gemeinden of the Kreis (AD-2): for each affected Kreis id `K` (for one Gemeinde: `gemeinde.getParent().getKreis().getId()`; for `null`: every `KREISE` entry with `isPartsDone()`), `DELETE FROM kataster_tile_admin WHERE kreis=$1`, then insert `$1 AS kreis, a.id, a.type, a.name, ST_Normalize(ST_Transform(a.the_geom,3857))` from `kataster_gen_admin a` for these three sets (UNION ALL, fixed by the PK, not by row order):
    - Gemeinde borders: `a.type='gemeinde'` joined `kataster_metadata_gemeinden g ON g.id=a.id JOIN kataster_metadata_buergermeistereien b ON b.id=g.buergermeisterei WHERE b.kreis=$1`;
    - Bürgermeisterei borders: `a.type='buergermeisterei'` joined `kataster_metadata_buergermeistereien b ON b.id=a.id WHERE b.kreis=$1`;
    - the Kreis border: `a.type='kreis' AND a.id=$1`.
  - [x] This **re-derives** the borders of the affected Kreis from `kataster_gen_admin`; it does not re-union anything. The unions themselves are made by `generateAdminAreas()` in the `metadata` step (done Gemeinden only: `isPartsDone()` filter, the metadata tables hold only done entries), so "only done Gemeinden" holds by construction. Do not change `generateAdminAreas()`; do not add a new `ST_Union(…, gridSize)` call (that overload needs PostGIS 3.1, above NFR7's 3.0; the existing code already uses it, new code must not add to that dependency).
  - [x] `ST_Normalize` on the stored geometry is required so that the tile table does not inherit the vertex/ring order of an unordered aggregate union in `kataster_gen_admin`.
  - [x] A Kreis with no done Gemeinde has zero rows (the `DELETE` still runs).
- [x] Task 5: Call sites (AC: 1, plus keeping the system consistent end to end)
  - [x] `mapGenerator.ts` `generateMap`: as the **last statement**, after the `if( gemeinde == null ) { await generateMetadata(); }` block, `await tileTables.rebuildTileTables(gemeinde)` (single Gemeinde or all). That is the AC wording ("last step of `generate` and `map`"); `map` calls `generateMap` already, so nothing else changes for it. It must come after `generateUrkatasterInfo`, `writeBezeichnungen`, `writeStrassen` and after the metadata (done flags, admin geometries) — all of these feed the tile tables.
  - [x] `cli.ts` `metadata` handler: after `generateMetadata()` call `rebuildTileTables(null)`. Reason: `metadata` is the only place that writes the `done` flags (`kataster_metadata_fluren`) and the admin geometries, so without this the tile tables go stale as soon as a Flur is marked done or a border changes. Do **not** call it inside `generateMetadata()` (it would run twice during a full `generate`).
  - [x] `cli.ts` `generate-info` handler: after `generateUrkatasterInfo(null)` call `rebuildTileTables(null)`. Reason: `kataster_urkataster_info` supplies `flaeche`, `eigentuemer`, `artikel`, `typplain` of the areas layer; the handler already calls `tileCache.invalidate()` for exactly this reason.
  - [x] `mapWriter.cleanUp()`: call `tileTables.dropTileTables()` with the other `DROP TABLE`s (full `generate` only).
  - [x] No new CLI command or option. No change to `vectortiles.ts`/the preview (Story 1.5 switches it to these tables), `tileCache`, `metadataJsonWriter.ts`, `kataster_areas_1826`/`kataster_buildings_1826` views.
- [x] Task 6: Unit tests and manual verification (AC: 3, 4, 5)
  - [x] `src/test/postgisVersion.spec.cjs` (style of `zoomRange.spec.cjs`): `parsePostgisVersion('3.6.2')` → `[3,6,2]`; `'3.0.0'`, `'3.1'` (missing patch → 0); `'2.5.5'`; garbage (`''`, `'abc'`, `null`) throws. `assertPostgisVersion('3.0.0')` and `('3.6.2')` pass; `('2.5.5')` and `('2.9.0')` throw with a message containing the found version and `3.0`; `('3.10.0','3.9.0')` passes (numeric, not string compare).
  - [ ] Manual verification against the local PostGIS (`pdo`), in the pattern of Stories 1.2/1.3: inside **one transaction that is rolled back** (the real tables stay unchanged), written as a throwaway script outside the repo (scratchpad), importing the compiled `dist/…` modules:
    1. `BEGIN`; `assignAreaFids(<small done Gemeinde>)`; `rebuildTileTables(<that Gemeinde>)`; counts per table are > 0 and equal the SQL count of the corresponding source rows (e.g. areas = done-flur rows of `kataster_areas_1826` of that Gemeinde).
    2. Determinism (AC 3): compute `SELECT md5(string_agg(t::text, '' ORDER BY gemeinde COLLATE "C", rid))` per table (areas: `ORDER BY fid`; admin: `ORDER BY type COLLATE "C", id COLLATE "C"`), rebuild the same Gemeinde a second time, compute again: equal. `t::text` includes the EWKB hex of `geom`.
    3. Isolation (AC 4): build two Gemeinden A and B; hash the rows of B; rebuild only A; hash B again: equal. Also hash A before/after to prove A itself did not change on identical data.
    4. Admin (AC 4): `kataster_tile_admin` rows for the Kreis of A: Gemeinde borders of all done Gemeinden of that Kreis + its Bürgermeistereien + the Kreis (compare ids with `kataster_gen_admin`); rows of the other Kreis untouched.
    5. Done filter (AC 1): a Flur with `done=false` in the Gemeinde contributes no row to any table (check one Flur: toggle `done` inside the transaction, rebuild, count drops).
    6. The NULL-fid guard: rebuild an un-regenerated Gemeinde explicitly → the German error; `rebuildTileTables(null)` on a database where one done Gemeinde has `fid IS NULL` → warning, no abort, other Gemeinden built.
    7. PostGIS check (AC 5): the real `postgis_lib_version()` passes (3.6.2 locally); the failure branch is covered by the unit test (do not install an old PostGIS).
    8. `EXPLAIN` of a bbox query on `kataster_tile_areas` uses the GiST index (e.g. `WHERE geom && ST_TileEnvelope(14, 8500, 5600)`).
    Put the results (counts, hashes equal/unequal, timings) into the Completion Notes. Remember that the rows built outside the transaction (a real `generate <Gemeinde>`) are the first real run: record its duration too (NFR8).
  - [x] `npm run create` (build + tests) is green; 74 tests passed before this story.

### Review Findings

- [x] [Review][Decision] Resolved: accepted the gap (real run and NFR8 timing not done). Task 6 real-run item reopened. Original finding: Task 6 is checked off, but no real `genmap generate <Gemeinde>` run or full-size NFR8 timing was done — The Completion Notes say "Not done: a committed real run". The only timing is dellwig (125 areas, 1.7 s). Also unverified at scale: `ST_Union` on invalid geometries and `md5` ordering cost. Options: (a) run it once on a full-size Gemeinde and record the timing, (b) uncheck Task 6.x and accept the gap.
- [x] [Review][Patch] `kataster_tile_areas.gemeinde` is nullable, so the `WHERE gemeinde=$1` / `<> ALL(...)` cleanup never removes rows with NULL `gemeinde` [src/services/map/kataster/tileTables.ts:22]. Make it NOT NULL like the other tables.
- [x] [Review][Patch] A full rebuild that skips a Gemeinde for missing fids still ends with `success('Tile-Tabellen erzeugt')`. Collect the skipped ids and warn at the end [src/services/map/kataster/tileTables.ts:160-190]
- [x] [Review][Defer] Story 1.5 must call `assertPostgisVersion` on the render path (AC5 "or a tile is rendered") [src/services/map/kataster/tileTables.ts:44] — deferred, belongs to Story 1.5
- [x] [Review][Defer] `metadata` and `generateMap` rebuild tile tables without `tileCache.invalidate()` [src/cli.ts:88] — deferred, only matters once Story 1.5 serves tiles from these tables
- [x] [Review][Defer] `ST_Union` has no `ST_MakeValid` fallback; invalid source polygons would abort the merged build [src/services/map/kataster/tileTables.ts:111] — deferred, unobserved
- [x] [Review][Defer] `CREATE TABLE IF NOT EXISTS` has no schema versioning or migration [src/services/map/kataster/tileTables.ts:44] — deferred, tables are rebuildable via `generate`

## Dev Notes

### Scope boundary (what this story does NOT do)

- Only the **source tables and their rebuild**. No `ST_AsMVT`, no tile SQL, no zoom filtering with `areasMinZoom`/`mergedMaxZoom`, no thinning hash filter, no part filter, no change to the preview (all Story 1.5), no `export-tiles` (1.6). The tile tables exist next to the old preview query, which keeps working unchanged.
- No use of `kataster_metadata_gemeinden.areasMinZoom/mergedMaxZoom` here: they stay in that table; the renderer reads them in 1.5. Do not copy them into the tile tables.
- No new CLI command. (The maintainer builds the tile tables of an existing database by regenerating each Gemeinde or by running `metadata`/`generate-info`; see "Existing database" below.)
- Do not change `kataster_gen_*` tables, the views, `generateAdminAreas()` or the JSON metadata writers. The `dortmund1826` frontend must see no change in any output of this story.

### Layer contract (what the tile attributes must be — Story 1.5 relies on these tables)

The seven layers and their attributes are the public contract of AD-6; the values come from today's preview query (`vectortiles.ts`) and the spike (`spike/lib.mjs` `LAYERS`):

| Layer | Source table | Attributes in the tile | Feature id |
| --- | --- | --- | --- |
| `kataster_areas_1826v2` | `kataster_tile_areas` | `gemeinde, flur, flurstueck, flaeche, eigentuemer, artikel, typplain, typ` | `fid` (property `id` is **dropped**, AD-13) |
| `kataster_areas_merged_1826` | `kataster_tile_merged` | `gemeinde, flur, typ` | – |
| `kataster_buildings_1826` | `kataster_tile_buildings` | `gemeinde, flur, flurstueck, bezeichnung, typ, hnr` | – |
| `kataster_strassen_1826` | `kataster_tile_strassen` | `gemeinde, name` | – |
| `kataster_bezeichnungen_1826v3` | `kataster_tile_bezeichnungen` | `gemeinde, flur, name, typ` | – |
| `kataster_orte_1826v1` | `kataster_tile_orte` | `gemeinde, flur, name, typ` | – |
| `kataster_admin_1826v1` | `kataster_tile_admin` | `id, type, name` | – |

Hence `gemeinde` is a tile attribute for every layer except admin (it is also the scope of the per-Gemeinde `rid`). `kreis` in the admin table is a filter column only. Keep the column names above exactly — Story 1.5 selects them by name.

### Why `rid` is per Gemeinde and what it is for

AD-4/AD-5: a feature's stored row and its ordering key must depend only on its own Gemeinde. The spike (`setup.mjs`) used `row_number()` over all rows, which is fine for a throwaway but means rebuilding one Gemeinde renumbers everyone else (and breaks "other Gemeinden unchanged" and byte-stable parts). `rid` here is a **per-Gemeinde** sequence; the renderer orders by `(gemeinde COLLATE "C", rid)` (areas: `fid`, admin: `type, id`), which is a total order independent of which Gemeinden are present. The key `(gemeinde, rid)` is rewritten as a whole for one Gemeinde on each rebuild.

### Current state of the files you touch (read before editing)

- `src/services/map/kataster/mapGenerator.ts` — `generateMap(gemeinde, writeAllPoints)`: `gemeinde == null` → `mapWriter.cleanUp()` (drop + recreate **all** `kataster_*` tables); otherwise `ensureAreaFidSchema()` + `cleanUpGemeinde(gemeinde)`. Then points, areas, `assignAreaFids(gemeinde)`, buildings, fluren, `generateUrkatasterInfo` (one Gemeinde or all `isPartsPlanned`), bezeichnungen, strassen; finally `if( gemeinde == null ) generateMetadata()`. `generateMetadata()` first runs `ensureGemeindeZoomSchema()`, `cleanupMetadata()` (deletes **all** `kataster_metadata_*` and `kataster_gen_admin`), then rewrites fluren/gemeinden/buergermeistereien/kreise from the Excel definitions, `generateAdminAreas()` and the JSON files. **Consequence:** the done flags and the admin geometries are only refreshed by `generateMetadata()`; a single-Gemeinde `generate` reads whatever the last `metadata` run left. This is existing behavior and stays.
- `src/services/map/kataster/mapWriter.ts` — `cleanUp()` (drops views/tables, recreates them; the new `dropTileTables()` joins the drops; the tile tables are **not** created there but lazily by `ensureTileTables()`, like `ensureAreaFidSchema` precedent); `assignAreaFids`, `ensureGemeindeZoomSchema`, `createAreasView`; `generateAdminAreas()` (Gemeinde borders from the raw reader for done Gemeinden, then Bürgermeisterei/Kreis rows via `ST_Multi(ST_UNION(the_geom,0.01))`, unordered). `kataster_gen_admin` PK is `(id,type)`.
- `src/cli.ts` — handlers for `generate`/`map` call `generateMap` then `tileCache.invalidate()`; `metadata` calls `generateMetadata()`; `generate-info` calls `generateUrkatasterInfo(null)` then `tileCache.invalidate()`. The CLI wrapper owns `database.close()` — do not close the client in the new module.
- `src/services/preview/vectortiles.ts` — the **old** tile SQL, reading `kataster_areas_1826`, `kataster_gen_*` directly (areas below zoom 15 replaced by merged, no zoom flags, id = `id`). Do not touch; it is the reference for attribute names and filters and is replaced by 1.5.
- `database.getClient()` is a single `pg.Client`; queries are sequential. A rebuild of a Gemeinde is a sequence of statements without its own transaction on purpose: it is idempotent (DELETE then INSERT), re-running repairs a failed run, and it stays usable inside the throwaway verification transaction. On an error log `consola.error(`Tile-Tabellen für Gemeinde ${id} unvollständig, bitte erneut ausführen`)` and rethrow.

### Existing database / stale rows

- A database created before this story has no tile tables. `ensureTileTables()` creates them on first use. Their content for a Gemeinde appears when that Gemeinde is regenerated (`genmap generate <id>`), or for all Gemeinden that already have fids when `metadata` or `generate-info` runs. The 49 done Gemeinden on the local database still mostly lack `fid` (133,304 areas), so after the first `metadata` run most of them will log the warning of the NULL-fid guard and be absent from `kataster_tile_areas` — that is expected, not a bug.
- `rebuildTileTables(null)` does not remove tile rows of a Gemeinde that is **no longer done** or was removed from the definitions. It would be wrong to leave them forever: in the all-Gemeinden mode, first `DELETE` the six Gemeinde-keyed tables of every `gemeinde` that is not in the done list (`WHERE gemeinde <> ALL($1::text[])` with the list of done ids). The admin table needs no such step: it is rebuilt per Kreis from the done set, and a Kreis that is no longer done is deleted by the Kreis loop over `DISTINCT kreis FROM kataster_tile_admin` ∪ done Kreise (do both).

### Architecture requirements

- AD-4 (parts independent per feature): tile rows and their key depend only on their Gemeinde, except admin which is per Kreis (AD-2). The merged aggregate groups by `gemeinde, flur, typ` only.
- AD-5 (byte-stable): `COLLATE "C"` on every string sort key, `ST_Normalize(ST_Union(geom ORDER BY fid))`, `ST_Normalize` on admin, tie-break `md5(ST_AsBinary(geom))`. Layer order is the renderer's job (1.5).
- AD-8 (only finished data): the done rule above, including the Strassen special case.
- AD-13: `fid` is taken from `kataster_gen_areas.fid`; unique PK in the tile table doubles as a clash detector between Gemeinden.
- AD-14: geometry stored in EPSG:3857 so `ST_AsMVTGeom` needs no transform per tile; GiST index per table.
- FR3, FR4 (preparation), NFR1, NFR7 (PostGIS ≥ 3.0, German error), NFR8 (a full rebuild must not be the bottleneck; the spike built all seven tables in well under the 90 s the whole pyramid needs).
- [Source: ARCHITECTURE-SPINE.md#AD-2, #AD-4, #AD-5, #AD-8, #AD-13, #AD-14; epics.md#Story 1.4]

### Pitfalls

- `kataster_gen_areas.fid` is NULL for every Gemeinde not regenerated since Story 1.1 — the PK insert fails without the guard.
- Unquoted DDL identifiers fold to lower case; the tile columns are lower case already (`typplain`, `flurstueck`). Use these exact names in the INSERTs and later SELECTs. When selecting from `kataster_gen_*` use the lower-case `yearfrom`/`yeartill` as in the existing queries.
- `kataster_gen_buildings.typ` is `VARCHAR(64)`, `kataster_gen_areas.typ` is `SMALLINT` — the tile tables keep each as is (the frontend styles read them as they are today).
- `kataster_areas_1826` is a LEFT JOIN with `kataster_urkataster_info`: `flaeche`, `eigentuemer`, `artikel`, `typplain` can be NULL. The tile columns must be nullable; do not `COALESCE`.
- The view only contains `fortschreibung IS NULL` areas; the buildings table does not filter fortschreibung (current preview behavior). Do not "fix" either.
- Merged: `ST_Union` can yield a MultiPolygon or a GeometryCollection; the column type is therefore `geometry(Geometry,3857)`.
- `ST_Transform(…,3857)` of source SRID 7416 — the same call the preview uses; no SRID literals other than `3857` and the existing `SRS` constant.
- Window functions with `PARTITION BY gemeinde` are not needed (each statement already filters `gemeinde=$1`); a plain `row_number() OVER (ORDER BY …)` per statement is per Gemeinde. Do not "optimize" this into one statement over all Gemeinden.
- `rid INTEGER`: `row_number()` returns bigint; cast `::integer` (a Gemeinde has far fewer than 2^31 rows; the 2^20 limit applies to areas only and is enforced by Story 1.1).
- Project rules: ESM, `import * as X from '#alias/file'`, no relative imports, no `console.log` (`consola`, German messages), parameterized SQL (`{ text, values }`; the only interpolations allowed are the constant SQL fragment for the done rule and constant table names), `strictNullChecks` off, `noImplicitReturns` on, `lib` es2017, 4-space indentation, no comments unless non-obvious.
- Commit directly to `main` (never another branch), English message, only the files of this story. The working tree has unrelated untracked files (`TODO.txt`, `_bmad-output/`, `docs/`, `public/styles.json`) that must not be committed unless asked. Run `npm run create` before committing.

### Testing standards

- Mocha + Chai `expect`; specs in `src/test/*.spec.cjs`; only pure functions are unit tested (`postgisVersion.ts`); SQL rebuilds are verified manually (Task 6) because no DB test harness exists.

### Project Structure Notes

- New: `src/services/map/kataster/postgisVersion.ts` (pure), `src/services/map/kataster/tileTables.ts` (DB), `src/test/postgisVersion.spec.cjs`.
- Modified: `src/services/map/kataster/mapWriter.ts` (`cleanUp` drops tile tables), `src/services/map/kataster/mapGenerator.ts` (`generateMap` last statement), `src/cli.ts` (`metadata`, `generate-info`).
- The `spike/` folder under `_bmad-output/planning-artifacts/architecture/…` is throwaway reference code (plain `.mjs`, schema `spike`); port the SQL, do not import it and do not copy its global `row_number`.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 1.4: Tile source tables]
- [Source: _bmad-output/planning-artifacts/epics.md#Functional Requirements (FR3, FR4), Non-Functional Requirements (NFR1, NFR7, NFR8)]
- [Source: _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-2, #AD-4, #AD-5, #AD-8, #AD-13, #AD-14]
- [Source: _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/spike/setup.mjs] (table SQL), [spike/lib.mjs] (`LAYERS`: attribute lists)
- [Source: src/services/preview/vectortiles.ts] (current attribute names and filters)
- [Source: src/services/map/kataster/mapWriter.ts] (`cleanUp`, `generateAdminAreas`, `assignAreaFids`, `ensureAreaFidSchema`)
- [Source: src/services/map/kataster/mapGenerator.ts] (`generateMap`, `generateMetadata`)
- [Source: src/cli.ts] (`generate`, `map`, `metadata`, `generate-info`)
- [Source: _bmad-output/project-context.md#Critical Implementation Rules]

### Previous Story Intelligence (1.1, 1.2, 1.3)

- The recurring pattern: a pure helper without `#` aliases plus a `.cjs` spec that `require`s it (`areaFid.ts`, `duplicateAreas.ts`, `zoomRange.ts`); 74 tests are green. Repeat it for `postgisVersion.ts`; everything else is SQL verified manually.
- 1.1 introduced `ensure…Schema()` idempotent migrations called by the command that needs them, and established that Gemeinden not regenerated keep `fid IS NULL` ("other Gemeinden stay untouched until they are regenerated"). Story 1.4 is the first consumer that cannot tolerate NULL fids, hence the guard.
- 1.2 and 1.3 verified DB behavior against the real local PostGIS inside a rolled-back transaction and with a copy of the admin Excel; do the same here (the tile tables are new, so even a committed `ensureTileTables()` is harmless, but a committed rebuild of a Gemeinde with `fid` assigned is a real data change — roll back).
- 1.1 and 1.3 reviews found magic constants duplicated between SQL and TypeScript, NULL/edge-case handling and the PostgreSQL identifier case-folding; the done rule fragment and the table/column names are therefore defined once in `tileTables.ts`.
- 1.3 added `areasMinZoom`/`mergedMaxZoom` to `kataster_metadata_gemeinden`; the renderer (1.5) will join them. Nothing to do here.
- Deferred from earlier reviews (do not fix here): `TableLoader.readOptionalString` throws on value-less cells; header scan limited to A–Z [`_bmad-output/implementation-artifacts/deferred-work.md`].

### Git Intelligence

Recent commits (`bbce547` zoom ranges, `15dd4c0`, `38e9d3c`, `dc2601c` fid) are small, English, direct to `main`. `dc2601c` and `bbce547` touched `mapWriter.ts`/`mapGenerator.ts` and added `ensure…Schema()` + one call site each; follow that shape. `src/cli.ts` was not touched by them — expect no conflicts.

### Latest Technical Information

- PostGIS 3.6.2 / GEOS 3.14.1 / PostgreSQL 18 locally. `ST_TileEnvelope` and `ST_AsMVT*` need ≥ 3.0 (the NFR7 floor); `ST_Normalize` ≥ 2.3; aggregate `ST_Union(geom ORDER BY …)` is plain PostgreSQL ordered-set syntax (works on 3.0). `ST_Union(geom, gridSize)` needs ≥ 3.1 and is **not** used by new code.
- The database default collation is `de_DE.UTF-8`; `COLLATE "C"` is available everywhere.

### Project Context Reference

All rules in `_bmad-output/project-context.md` apply (aliases, `consola` in German, no `console.log`, parameterized SQL, pure ESM, `database.close()` only in the CLI wrapper).

## Dev Agent Record

### Agent Model Used

claude-sonnet-5-5

### Debug Log References

- Verification scripts (throwaway, scratchpad): one transaction, rolled back; afterwards 0 `kataster_tile_*` tables remained.

### Completion Notes List

- Added `postgisVersion.ts` (pure, numeric component comparison) with `postgisVersion.spec.cjs` (6 tests); `npm run create` green: 80 passing (74 before).
- Added `tileTables.ts`: `ensureTileTables()` (version check, 7 tables with PK, GiST `<table>_geo_idx`, `kreis` index), `dropTileTables()`, `rebuildTileTables(gemeinde|null)` with per-Gemeinde `rid`, done rule defined once, NULL-fid guard (throws for an explicit Gemeinde, warns and skips for `null`), stale-Gemeinde cleanup and Kreis loop (done Kreise ∪ existing tile Kreise), ANALYZE.
- Call sites: `generateMap` (last statement), `cli.ts` `metadata` and `generate-info`, `mapWriter.cleanUp()` drops the tile tables.
- Manual verification on local PostGIS 3.6.2 (all inside a rolled-back transaction, Gemeinden dellwig/courl in Kreis dortmund, somborn in Kreis bochum):
  - PostGIS check passes (3.6.2); failure branch covered by the unit test.
  - Counts equal the SQL counts of the source rows: dellwig areas 125, buildings 12, bezeichnungen 21, orte 2; courl 237/33/20/2; somborn 679/37/10/1 (merged 8/9/15, strassen 6/6/0).
  - AC3: dellwig rebuilt twice → md5 of all six tables identical. AC4: courl hashes unchanged after rebuilding dellwig; admin hashes of both Kreise unchanged after a rebuild.
  - Admin: dortmund 48 Gemeinde + 7 Bürgermeisterei + 1 Kreis rows (expected 48/7 from `kataster_gen_admin`), bochum 1/1/1.
  - Done filter: villigst, Flur 3 set to `done=false` → rows of that Flur 0 in all tables; areas 676→245, merged 24→15, buildings 41→14, strassen 9→2, bezeichnungen 4→1, orte 1→0.
  - NULL-fid guard: explicit rebuild of dellwig → `Gemeinde dellwig hat 125 Parzellen ohne fid; bitte "genmap generate dellwig" ausführen`; `rebuildTileTables(null)` on the unregenerated DB → one warning per Gemeinde, no abort, 0 area rows, 4.0 s.
  - EXPLAIN of `geom && ST_TileEnvelope(14, 8500, 5600)` uses `kataster_tile_areas_geo_idx` (Index Scan; the table is tiny in the transaction).
  - Timing: rebuild of dellwig (125 areas) 1.7 s.
- Not done: a committed real `genmap generate <Gemeinde>` run (needs the source data and would change the local DB), so no NFR8 timing for a full-size Gemeinde.

### File List

- src/services/map/kataster/postgisVersion.ts (new)
- src/services/map/kataster/tileTables.ts (new)
- src/test/postgisVersion.spec.cjs (new)
- src/services/map/kataster/mapWriter.ts (cleanUp drops tile tables)
- src/services/map/kataster/mapGenerator.ts (generateMap rebuilds tile tables last)
- src/cli.ts (metadata, generate-info rebuild tile tables)
- _bmad-output/implementation-artifacts/sprint-status.yaml

### Change Log

- 2026-11-27: Story created (ready-for-dev).
- 2026-11-27: Implemented tile source tables, rebuild per Gemeinde/Kreis, PostGIS version check (status review).
