---
baseline_commit: 2045fad9968ca34d4e7efe2952670da8089fdd71
---

# Story 1.1: Stable area feature ids

Status: done

## Story

As the maintainer,
I want every area to carry a stable, globally unique feature id,
so that tiles built on different machines and runs agree and hover highlighting works across tile borders.

## Acceptance Criteria

1. **Given** a Gemeinde whose areas were just written by `generate`, **when** the write step finishes, **then** every row in `kataster_gen_areas` of that Gemeinde has `fid = prefix × 2^20 + n`, with `n` counting from 1 in the canonical order of AD-13 (`flur, nr COLLATE "C", typ, yearFrom, yearTill, fortschreibung, ST_XMin, ST_YMin, ST_Area, md5(geometry)`) **and** `fid` has a unique index.
2. **Given** a Gemeinde id, **when** the prefix is computed, **then** it is the first 33 bits of SHA-256 over the UTF-8 id (unit test with known values, e.g. `dortmund` → 2482978994).
3. **Given** the same input generated twice, or on a database with a different default collation, **when** both runs finish, **then** every area has the same `fid` in both.
4. **Given** a Gemeinde with more than 1 048 575 areas, or two Gemeinde ids with the same prefix, **when** `generate` runs, **then** it aborts with a German error naming the Gemeinde and the cause.
5. **Given** a database created before this change (no `fid` column), **when** `generate` runs for one Gemeinde, **then** the column is added automatically, only that Gemeinde is populated, other Gemeinden stay untouched until they are regenerated **and** the view `kataster_areas_1826` exposes `fid`.

## Tasks / Subtasks

- [x] Task 1: Pure helper module `src/services/map/kataster/areaFid.ts` (AC: 2, 4)
  - [x] `AREA_FID_SEQUENCE_BITS = 20`, `MAX_AREAS_PER_GEMEINDE = 2^20 - 1`
  - [x] `gemeindePrefix(gemeindeId: string): number`: SHA-256 (`crypto`) over UTF-8, first 33 bits. No BigInt (see Pitfalls).
  - [x] `areaFid(prefix, n): number` = `prefix * 1048576 + n`, throws if `n < 1` or `n > MAX_AREAS_PER_GEMEINDE`
  - [x] `findPrefixClashes(ids: string[], prefixFn = gemeindePrefix): {prefix:number, ids:string[]}[]` (groups of ≥2 distinct ids)
  - [x] No imports of `#...` aliases or `database` in this file, so the test can load it with plain `require`.
- [x] Task 2: Schema in `mapWriter.ts` (AC: 1, 5)
  - [x] Add `fid BIGINT` to `CREATE TABLE kataster_gen_areas` and `CREATE UNIQUE INDEX kataster_gen_areas_fid_idx ON kataster_gen_areas (fid)` after it.
  - [x] Move the `kataster_areas_1826` view SQL into one function `createAreasView()` used by both `cleanUp()` and the migration; append `k.fid` as the **last** column (keep `k.id` and all existing columns in place; `vectortiles.ts` still reads `id`).
  - [x] New exported `ensureAreaFidSchema()`: `ALTER TABLE kataster_gen_areas ADD COLUMN IF NOT EXISTS fid BIGINT`, `CREATE UNIQUE INDEX IF NOT EXISTS kataster_gen_areas_fid_idx ...`, then `DROP VIEW IF EXISTS kataster_areas_1826` + `createAreasView()`. Log with `consola.debug` in German.
- [x] Task 3: Assign fids after the areas are written (AC: 1, 3, 4)
  - [x] New exported `assignAreaFids(gemeinde: GemeindeId | null)` in `mapWriter.ts`. For one Gemeinde: count rows; if `> MAX_AREAS_PER_GEMEINDE` → throw an `Error` in German naming the Gemeinde and the limit. Then one statement:
    ```sql
    UPDATE kataster_gen_areas a SET fid = $2::bigint * 1048576 + r.n
    FROM (SELECT id, row_number() OVER (ORDER BY flur, nr COLLATE "C", typ, yearFrom, yearTill,
            coalesce(fortschreibung,'') COLLATE "C", ST_XMin(the_geom), ST_YMin(the_geom),
            ST_Area(the_geom), md5(ST_AsBinary(the_geom))) AS n
          FROM kataster_gen_areas WHERE gemeinde=$1) r
    WHERE a.id = r.id
    ```
    Parameterized (`{text, values}`), prefix passed as a string so there is no float round-trip.
  - [x] For `gemeinde == null` (full generate): loop over `SELECT DISTINCT gemeinde FROM kataster_gen_areas ORDER BY gemeinde COLLATE "C"` and run the above per Gemeinde, using the id string directly.
  - [x] Call it in `mapGenerator.generateMap` immediately after `await mapWriter.writeAreas(calculatedAreas)`; log `consola.success` in German ("Feature-IDs für Parzellen vergeben").
- [x] Task 4: Pre-flight checks and migration in `generateMap` (AC: 4, 5)
  - [x] At the very start of `generateMap` (before `cleanUp()` / `cleanUpGemeinde`, so nothing is deleted when aborting): `findPrefixClashes(gemeindeType.GEMEINDEN.map(g => g.getId()))`; if non-empty → throw a German error naming both ids and the prefix. Checking all known Gemeinden (static data) is intentional: it catches the clash before the second Gemeinde is ever generated.
  - [x] In the `else` branch (single Gemeinde) call `mapWriter.ensureAreaFidSchema()` before `cleanUpGemeinde`. The `cleanUp()` branch creates the new schema itself.
  - [x] Check how errors from `generateMap` surface in `cli.ts` (rejected promise, non-zero exit, message visible). Do not add a new error mechanism.
- [x] Task 5: Tests `src/test/areaFid.spec.cjs` (AC: 2, 4), style of `src/test/calculatedBuilding.spec.cjs` (chai `expect`, `require('../services/map/kataster/areaFid')`)
  - [x] `gemeindePrefix('dortmund') === 2482978994`; prefix `< 2^33`; deterministic; different ids differ; a non-ASCII id (e.g. `'münster'`) hashes the UTF-8 bytes (compare against a `crypto`/BigInt computation inside the test, test code may use BigInt).
  - [x] `areaFid(p, 1) === p*2^20+1`; max `n` accepted; `n=0` and `n=2^20` throw; result for the largest prefix `2^33-1` with max n is `Number.isSafeInteger`.
  - [x] `findPrefixClashes`: no clash for distinct ids; one group for two ids when a fake `prefixFn` maps them to the same value.
- [x] Task 6: Manual verification against a real local PostGIS (AC: 1, 3, 5), results into Completion Notes
  - [x] Old-schema DB: run `generate` for one Gemeinde → column and view column appear, only that Gemeinde has non-NULL `fid`, values are `prefix*2^20+1 … +count`.
  - [x] Run the same Gemeinde twice → identical `fid` per canonical key (compare `md5(string_agg(fid::text, ',' ORDER BY fid))` and a join on the key columns).
  - [x] `SELECT count(*) - count(DISTINCT fid)` is 0 and the unique index exists.
- [x] Task 7: `npm run create` (build + tests) is green.

### Review Findings

- [x] [Review][Patch] `md5(ST_AsBinary(the_geom))` tie-break in the canonical ORDER BY lacks `COLLATE "C"`; the md5 hex text is sorted with the database default collation, contradicting the AD-5 collation rule (AC 3) [src/services/map/kataster/mapWriter.ts:121]
- [x] [Review][Patch] The literal `1048576` is hard-coded in the UPDATE SQL, duplicating `SEQUENCE_RANGE` in `areaFid.ts`; `areaFid()` and `AREA_FID_SEQUENCE_BITS` are unused in production code, so the SQL and the helper can silently drift apart. Export the range constant and interpolate/pass it as a parameter [src/services/map/kataster/mapWriter.ts:119]

## Dev Notes

### Scope boundary (what this story does NOT do)

- Do **not** change `src/services/preview/vectortiles.ts`. It still emits the feature id from the `SERIAL` `id` (`ST_AsMVT(..., 'id')`, see `spec-add-feature-id-1826-areas-mvt.md`). Switching the tile feature id to `fid` and dropping the `id` property is Story 1.5, together with the shared renderer. Until then the preview keeps working because the view still has `id`.
- No duplicate detection (Story 1.2), no zoom columns (Story 1.3), no new tables (Story 1.4), no S3.
- `kataster_gen_areas.id SERIAL` stays as internal row id; `mapValidator.ts` (`a.id != a2.id`) depends on it.
- No prefix-override mechanism (AD-13: only when a clash actually happens). This story only adds the generate-time guard of AC 4; clash detection in assemble is Epic 3.

### Current state of the files being modified (read before editing)

`src/services/map/kataster/mapWriter.ts`
- `cleanUp()` (~line 83) drops all views and tables and recreates them. `kataster_gen_areas` is created at ~152 with `id SERIAL PRIMARY KEY, gemeinde VARCHAR(64), flur SMALLINT, nr VARCHAR(30), yearFrom SMALLINT, yearTill SMALLINT, typ SMALLINT, fortschreibung VARCHAR(255)`; the geometry column `the_geom` (SRID 7416, POLYGON) is added via `AddGeometryColumn`, then a gist index and `kataster_gen_areas_admin_idx (gemeinde,flur,nr,fortschreibung)`.
- The view `kataster_areas_1826` (~275) is `SELECT k.id, k.gemeinde, k.flur, k.nr, i.flaeche, i.reinertrag, i.mutterrolle, i.eigentuemer, i.typPlain, k.the_geom, k.typ, i.lage, i.klasse FROM kataster_gen_areas k LEFT JOIN kataster_urkataster_info i ON (gemeinde, flur, nr) WHERE k.fortschreibung is null`. Consumers: `mapReader.ts:144`, `mutterrolle.ts:42`, `preview/vectortiles.ts` (3 places). A trailing column does not affect them.
- `cleanUpGemeinde(gemeinde)` (~38) deletes per-Gemeinde rows including `kataster_gen_areas WHERE gemeinde=$1`. This keeps the unique `fid` index conflict-free on regeneration: old rows are gone before new rows are numbered, and new rows have `fid` NULL meanwhile (NULLs do not collide).
- `writeAreas(areas)` (~483) inserts in batches of 4096 and recurses, so **numbering must happen after all batches**, in a separate statement (AD-13: "assigned in one statement after all areas of the Gemeinde are written"). Rows with invalid rings are skipped and never numbered.

`src/services/map/kataster/mapGenerator.ts`
- `generateMap(gemeinde, writeAllPoints)` (~248): `gemeinde == null` → `mapWriter.cleanUp()` (full rebuild, all Gemeinden at once), otherwise `cleanUpGemeinde(gemeinde)`. Then points, `calculateAreas` + `writeAreas` (~277), buildings, fluren, urkataster info, bezeichnungen, strassen; for `gemeinde == null` it ends with `generateMetadata()`. Insert the fid assignment right after `writeAreas`.

### Architecture requirements (AD-13, AD-5; binding)

- `fid = prefix × 2^20 + n`; `prefix` = first 33 bits of SHA-256 of the UTF-8 Gemeinde id (`GemeindeId.getId()` returns a string such as `dortmund`); `n` from 1, max 1 048 575. `fid < 2^53` always, so it is a safe JS integer and a valid mapbox-gl feature id; Postgres type `BIGINT`.
- Canonical order (AD-5 collation rule): string keys use `COLLATE "C"` because the default database collation differs between machines. `nr` and `coalesce(fortschreibung,'')` are the only string keys; `flur`, `typ`, `yearFrom`, `yearTill` are numeric. Geometry column is `the_geom`.
- Ids are not persisted outside tiles; editing a Gemeinde may renumber its areas. Accepted by AD-13.

### Pitfalls

- **No BigInt in source:** `tsconfig.json` has `"lib": ["es2017"]`, so `BigInt` and `2n` literals fail `tsc`. Compute the prefix with plain numbers: first 5 digest bytes `b0..b4`, `v = b0*2^32 + b1*2^24 + b2*2^16 + b3*2^8 + b4` (< 2^40, exact in a double), prefix = `Math.floor(v / 128)` (drops 7 of 40 bits → 33). This yields 2482978994 for `dortmund` (checked with a throwaway script). Test code in `.cjs` runs on Node and may use BigInt.
- Imports in source use `import * as X from '#alias/file'`, never relative. For Node built-ins use `import * as crypto from 'crypto'` (`esModuleInterop` is false). `npm test` runs the `.cjs` tests with `ts-node/register` and loads `.ts` directly, where `#` aliases do not resolve, so `areaFid.ts` must stay free of aliases and of `database`.
- `database.getClient()` is a lazy singleton; never create `pg.Client`; always `{ text, values }`; do not call `database.close()`.
- `strictNullChecks` is off and `noImplicitReturns` is on: every path in value-returning functions must return.
- Logging via `consola`, in German; thrown errors in German naming the Gemeinde.
- DDL on an existing DB must be idempotent (`IF NOT EXISTS`); `generate` for one Gemeinde is run repeatedly.
- Do the numbering as one `UPDATE ... FROM` per Gemeinde, not row by row.
- `md5(ST_AsBinary(the_geom))` is the last tie-break; rows identical in all keys are interchangeable.

### Testing standards (project-context.md)

- Mocha + Chai `expect`; files `src/test/*.spec.cjs` (glob `src/test/**/*.cjs`); only pure functions are unit tested, DB flows are verified manually (Task 6); do not introduce a DB test harness.
- `npm run create` = build then tests must pass.

### Project Structure Notes

- New file `src/services/map/kataster/areaFid.ts` (camelCase, existing generation layer). The `src/services/publish/*` layers from the architecture spine do not exist yet and are not part of this story.
- German domain terms stay; `fid` and `prefix` are fixed by AD-13.
- The working tree has unrelated uncommitted changes (`kulturartenReader.ts`, `TODO.txt`, `docs/`, `public/styles.json`, `_bmad-output/`); do not include them in this story's commit unless asked. Commit directly to `main` (project rule: never create or push other branches), English commit message.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 1.1: Stable area feature ids]
- [Source: _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-13, #AD-5, #AD-6]
- [Source: _bmad-output/project-context.md#Critical Implementation Rules]
- [Source: _bmad-output/implementation-artifacts/spec-add-feature-id-1826-areas-mvt.md] (current preview feature id, superseded in Story 1.5)
- [Source: src/services/map/kataster/mapWriter.ts] (`cleanUp`, `cleanUpGemeinde`, `writeAreas`)
- [Source: src/services/map/kataster/mapGenerator.ts#generateMap]

### Previous Story Intelligence

First story of Epic 1, so there is no previous story. Recent commits (`ce557b1`, `5188fdb`) touched `mapWriter.ts` column definitions and added `calculatedBuilding.spec.cjs`, a good pattern for testing pure code. Commits are small, English, direct to `main`.

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

- Tasks 1-5 and 7 done: `areaFid.ts` (pure helper), schema/migration/assignment in `mapWriter.ts`, pre-flight clash check + `ensureAreaFidSchema` + `assignAreaFids` in `mapGenerator.generateMap`, `areaFid.spec.cjs` (10 tests). `npm run create` green (42 passing).
- Errors from `generateMap` propagate as rejected promises through the existing yargs async handler in `cli.ts`; no new mechanism added.
- Task 6 verified against the real PostGIS via port forwarding (old schema, no `fid` column), Gemeinde `brilon` (67 areas): column, unique index and view column `fid` created automatically; only brilon populated (0 fids in other Gemeinden); fids run from prefix*2^20+1 to +67; generating twice yields an identical hash over (canonical key, fid) rows; `count(fid) - count(DISTINCT fid)` = 0 over the whole table.

### File List

- src/services/map/kataster/areaFid.ts (new)
- src/services/map/kataster/mapWriter.ts
- src/services/map/kataster/mapGenerator.ts
- src/test/areaFid.spec.cjs (new)
