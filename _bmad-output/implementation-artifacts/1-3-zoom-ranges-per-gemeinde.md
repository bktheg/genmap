---
baseline_commit: 15dd4c0f20ead9baac599ad8354b44517ac07fac
---

# Story 1.3: Zoom ranges per Gemeinde

Status: done

## Story

As the maintainer,
I want to set the first zoom of areas and the last zoom of merged areas per Gemeinde,
so that a Gemeinde with very large parcels can show areas from z11 or z12 while all others stay light.

## Acceptance Criteria

1. **Given** the Gemeinde sheet of the admin Excel has the optional columns `AreasMinZoom` and `MergedMaxZoom`, **when** the definitions are loaded, **then** the values are read as integers, and empty cells default to 13 and 14. (The columns themselves are optional too: a sheet without them behaves as "all cells empty".)
2. **Given** a value that is not an integer or lies outside 0–16, **when** the definitions are loaded, **then** loading that Gemeinde fails with a German error naming the Gemeinde, the column and the value.
3. **Given** the metadata step runs, **when** it finishes, **then** the effective values are stored per Gemeinde in `kataster_metadata_gemeinden` (new columns), so the tile renderer reads them from the database **and** parsing and defaults are unit-tested.

## Tasks / Subtasks

- [x] Task 1: Pure parsing module `src/services/map/kataster/zoomRange.ts` (AC: 1, 2, 3)
  - [x] `export const DEFAULT_AREAS_MIN_ZOOM = 13`, `export const DEFAULT_MERGED_MAX_ZOOM = 14`, `export const MIN_ZOOM = 0`, `export const MAX_ZOOM = 16` (single definition of these numbers; later stories import them, do not repeat the literals).
  - [x] `export function parseZoom(raw:string|null|undefined, defaultValue:number, gemeindeId:string, column:string):number`:
    - `null`, `undefined`, `''` and whitespace-only → `defaultValue`.
    - Otherwise trim; accept only `/^\d+$/` (so `13`, `" 13 "`, `"013"` are fine; `13.5`, `"1e1"`, `"abc"`, `"-1"`, `"+5"`, `"13,0"` are not). Then range-check `MIN_ZOOM..MAX_ZOOM` inclusive (`17`, `99` fail, `0` and `16` pass).
    - On any failure throw `new Error(...)` with a German message that names Gemeinde id, column name and the offending raw value, e.g. `` `Ungültiger Wert "${raw}" in Spalte ${column} der Gemeinde ${gemeindeId}: erwartet wird eine ganze Zahl von 0 bis 16` ``.
  - [x] No `#...` alias imports and no `database`/`consola` imports in this file, so the `.cjs` spec can `require` it (same constraint as `areaFid.ts` and `duplicateAreas.ts`).
- [x] Task 2: Read the columns in `gemeindeType.ts` (AC: 1, 2)
  - [x] In `loadGemeindenSheet` read both columns with `sheetGemeinden.readOptionalString('AreasMinZoom', i, '')` and `readOptionalString('MergedMaxZoom', i, '')` (NOT `readOptionalNumber`: it returns the raw `cell.v`, which may be a string or a float such as `13.5`, and would silently skip validation; `readOptionalString` does `cell.v.toString()`, so a numeric cell `13` becomes `"13"` and `13.5` becomes `"13.5"` which the parser rejects). `TableLoader` already matches header names case-insensitively and returns the default when the column is absent.
  - [x] Pass both through `zoomRange.parseZoom(...)` with the Gemeinde `id` and the exact column names `AreasMinZoom` / `MergedMaxZoom` for the error message.
  - [x] Add `public areasMinZoom:number` and `public mergedMaxZoom:number` as the **last two** constructor parameters of `GemeindeId` (after `vermessungsraster`), plus plain getters `getAreasMinZoom()` / `getMergedMaxZoom()` in the style of the neighbours (`getOrigin()`, `isPointPerGemeinde()`). `new GemeindeId(...)` exists only once, in `loadGemeindenSheet` (verified with grep).
  - [x] Import via `import * as zoomRange from '#kataster/zoomRange'` (project alias rule; `gemeindeType.ts` itself imports `#utils/xslxUtils`).
  - [x] Parsing must happen **before** the Gemeinde is constructed/pushed to `GEMEINDEN`, so an invalid row leaves no half-registered Gemeinde.
- [x] Task 3: Store the effective values (AC: 3)
  - [x] `mapWriter.ts` `createTables`: add `areasMinZoom SMALLINT NOT NULL DEFAULT 13` and `mergedMaxZoom SMALLINT NOT NULL DEFAULT 14` to `CREATE TABLE kataster_metadata_gemeinden` (use the constants via template string, not literals). Column names are camelCase like `yearFrom` in `kataster_gen_areas`, i.e. unquoted in DDL → stored lower-case (`areasminzoom`, `mergedmaxzoom`); readers must alias with quoted identifiers (`"areasMinZoom"`).
  - [x] `writeMetadataGemeinden`: add the two columns to the INSERT (5 placeholders per row instead of 3) with `a.getAreasMinZoom()`, `a.getMergedMaxZoom()`. Keep the existing `if (gemeinden.length == 0) return` and the batched `VALUES` pattern.
  - [x] New idempotent migration `export async function ensureGemeindeZoomSchema()` next to `ensureAreaFidSchema()`: `ALTER TABLE kataster_metadata_gemeinden ADD COLUMN IF NOT EXISTS areasMinZoom SMALLINT NOT NULL DEFAULT 13` (and the same for `mergedMaxZoom`; `DEFAULT` makes the add safe on a table with rows). Call it first thing in `generateMetadata()` in `mapGenerator.ts`, before `cleanupMetadata()`, so databases created before this story work without re-running the destructive table creation. Do **not** touch the drop/recreate path of `createTables`.
  - [x] Only the Gemeinden passed to `writeMetadataGemeinden` (`isPartsDone()`) are stored; that is intended (AD-8), the renderer only needs done Gemeinden.
- [x] Task 4: Unit tests `src/test/zoomRange.spec.cjs` (AC: 1, 2, 3), style of `src/test/areaFid.spec.cjs` (`require('../services/map/kataster/zoomRange')`)
  - [x] Defaults: `null`, `undefined`, `''`, `'  '` → the given default (13 and 14 variants).
  - [x] Valid: `'0'`, `'16'`, `'11'`, `' 12 '`, `'013'` return the integer.
  - [x] Invalid, each `to.throw` with a message containing the Gemeinde id, the column name and the raw value: `'abc'`, `'13.5'`, `'1e1'`, `'-1'`, `'17'`, `'99'`, `'13,0'`, `'+5'`.
  - [x] Constants: `DEFAULT_AREAS_MIN_ZOOM === 13`, `DEFAULT_MERGED_MAX_ZOOM === 14` (pins AC 1).
- [x] Task 5: Manual verification against a local PostGIS and a copy of the admin Excel (AC: 1, 2, 3), result into Completion Notes
  - [x] Existing admin Excel without the new columns: `genmap metadata` runs, `kataster_metadata_gemeinden` holds `13 / 14` for every row.
  - [x] Add `AreasMinZoom` = 11 to one Gemeinde in a **copy** of the Excel (never modify the real file in `KATASTER_PATH/admin` without a backup): the row shows 11 / 14. Then set `abc` / `17` / `13.5`: the German error appears in the load log naming Gemeinde, column and value.
  - [x] Run `genmap metadata` twice on a database that still has the old table shape: `ensureGemeindeZoomSchema` adds the columns, second run is a no-op.
- [x] Task 6: `npm run create` (build + tests) is green.

## Dev Notes

### Scope boundary (what this story does NOT do)

- Only **configuration and storage**. No tile rendering, no `ST_AsMVT`, no use of the values in the preview (that is Stories 1.4/1.5). No change to `kataster_metadata_gemeinden` consumers: `metadataJsonWriter.ts` / the JSON files must **not** gain the new fields (check `writeMetadataAdminJson`; if it builds Gemeinde objects field by field, leave it unchanged. The `dortmund1826` frontend must not see new admin.json keys from this story).
- No cross-check between the two values (e.g. `mergedMaxZoom < areasMinZoom`): not in the ACs, and a Gemeinde may legitimately declare any combination. Do not invent one.
- Do not change the frontend style `minzoom` (outside this repository, AD-7 coordination point).
- Do not add a new CLI command or option.

### Architecture requirements

- AD-7: the first zoom of `areas` and the last zoom of `areas_merged` are Gemeinde attributes `areasMinZoom` / `mergedMaxZoom`, defaulting to 13 and 14, "read at part creation"; the epic refines this to "stored in `kataster_metadata_gemeinden` by the metadata step so the renderer reads them from the database". [Source: ARCHITECTURE-SPINE.md#AD-7, epics.md#Story 1.3]
- FR5. Zoom bounds 0–16 match the tileset range z0–16 (FR4/Story 1.6). Do not hardcode other limits.
- AD-5 byte-stability: storing plain SMALLINTs derived from the Excel is deterministic; nothing time- or locale-dependent. Defaults are code constants, not DB defaults the renderer would have to guess (the DB `DEFAULT` only exists to make `ADD COLUMN` safe).

### Current state of the files you touch (read before editing)

- `src/services/map/kataster/gemeindeType.ts`
  - Loads all `*.xlsx` under `KATASTER_PATH/admin` at **module import time** (`loadGemeinden()`), per file in `try/catch` that logs `Konnte Gemeindedatei … nicht (vollständig) laden.` via `consola.log` and continues. Consequence for AC 2: a throw inside `loadGemeindenSheet` aborts the remaining sheets of that file (the Fluren sheet is then not loaded), exactly as today's `Gemeinde-ID doppelt vergeben` error does. This is the established failure mode ("loading that Gemeinde fails"); keep it, do not swallow the error per row and do not introduce `process.exit`. The German message must be clear enough that it can be read in that log line.
  - `loadGemeindenSheet` loops rows from 2 until an empty `ID`, reads columns through `XslxUtils.TableLoader`, and builds `GemeindeId` with positional constructor parameters; optional columns use `readOptionalNumber`/`readOptionalBoolean`/`readOptionalString` (absent column → default, no throw). Header lookup is case-insensitive (`toLowerCase`), limited to columns A–Z.
  - `GemeindeId` constructor currently ends with `…, pointPerGemeinde:boolean, public vermessungsraster:number`.
  - `GemeindeId` is also constructed nowhere else; `forId`, `GEMEINDEN` and the other exports must stay unchanged.
- `src/services/map/kataster/mapWriter.ts`
  - `createTables` (drops and recreates `kataster_metadata_gemeinden` with `id, buergermeisterei, name`, PK on `id`) and `writeMetadataGemeinden(gemeinden)` (single batched `INSERT … VALUES ($1,$2,$3),…`, parameterized). `cleanupMetadata()` only `DELETE`s rows, so on an existing database the table keeps its **old shape** until `createTables` runs again, hence the migration in Task 3.
  - Migration precedent: `ensureAreaFidSchema()` (Story 1.1) uses `ALTER TABLE … ADD COLUMN IF NOT EXISTS`, is idempotent and is called from `mapGenerator.ts` (~line 260) before use. Follow it.
- `src/services/map/kataster/mapGenerator.ts` `generateMetadata()` (~line 150): `cleanupMetadata()` → `writeMetadataFluren` → `writeMetadataGemeinden(GEMEINDEN.filter(isPartsDone))` → … Insert `await mapWriter.ensureGemeindeZoomSchema()` as the first statement.
- `src/services/utils/xslxUtils.ts` `TableLoader`: `readOptionalString(colName,row,default)` returns `cell.v.toString()` for a present cell else the default; `readOptionalNumber` returns raw `cell.v` (do not use here).

### Pitfalls

- Excel numeric cells arrive as JS numbers; `toString()` of `13` is `"13"`, of `13.0` also `"13"` (accepted, it *is* an integer), of `13.5` is `"13.5"` (rejected). A cell containing `0` is a legitimate value: `cell.v.toString()` gives `"0"`, which is not empty → parsed as 0. Do not use truthiness checks (`if (!raw)`) anywhere: `0` must not fall back to the default. In the parser test explicitly that `'0'` returns `0`.
- A date-/boolean-typed cell would arrive as something else via `toString()` and fail the regex, which is the desired error.
- Postgres lower-cases unquoted identifiers (same pitfall as Story 1.2): DDL `areasMinZoom` is stored as `areasminzoom`. Future readers must use `"areasMinZoom"` aliases or the lower-case names. Keep DDL unquoted for consistency with `yearFrom`/`yearTill`.
- Inserting into `kataster_metadata_gemeinden` with 5 columns: recompute the placeholder indexes (`idx++` pattern) — a mismatch gives a runtime SQL error that no unit test catches; verify manually (Task 5).
- Project rules: ESM, `import * as X from '#alias/file'` (no relative imports), no `console.log` (use `consola`), German domain terms and messages, `strictNullChecks` off, `noImplicitReturns` on, `lib` es2017 (no BigInt in new code). 4-space indentation, no comments unless non-obvious.
- Commit directly to `main` (never another branch), English message, only the files of this story: the working tree has unrelated untracked files (`TODO.txt`, `_bmad-output/`, `docs/`, `public/styles.json`) that must not be committed unless asked. Run `npm run create` before committing.

### Testing standards

- Mocha + Chai `expect`; tests in `src/test/*.spec.cjs`; only pure functions are unit tested, DB/Excel flows are verified manually (Task 5); no DB test harness exists. `npm test` globs `src/test/**/*.cjs`.
- Currently 56 tests pass; the new spec adds to that, none may break.

### Project Structure Notes

- New: `src/services/map/kataster/zoomRange.ts` (camelCase, beside `areaFid.ts`, `duplicateAreas.ts`); new `src/test/zoomRange.spec.cjs`.
- Modified: `gemeindeType.ts`, `mapWriter.ts`, `mapGenerator.ts`. No other file should need changes.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 1.3: Zoom ranges per Gemeinde]
- [Source: _bmad-output/planning-artifacts/epics.md#Functional Requirements (FR5)]
- [Source: _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-7, #AD-5, #AD-8]
- [Source: _bmad-output/project-context.md#Critical Implementation Rules]
- [Source: src/services/map/kataster/gemeindeType.ts] (`loadGemeinden`, `loadGemeindenSheet`, `GemeindeId`)
- [Source: src/services/utils/xslxUtils.ts] (`TableLoader.readOptionalString`)
- [Source: src/services/map/kataster/mapWriter.ts] (`createTables`, `writeMetadataGemeinden`, `ensureAreaFidSchema`)
- [Source: src/services/map/kataster/mapGenerator.ts] (`generateMetadata`)
- [Source: src/test/areaFid.spec.cjs] (test style for pure modules)

### Previous Story Intelligence (1.1, 1.2)

- Pattern that worked twice: a pure helper without `#` aliases plus a `.cjs` spec that `require`s the compiled-by-ts-node module (`areaFid.ts` 10 tests, `duplicateAreas.ts` 13 tests; `npm run create` green with 56 tests). Repeat it for `zoomRange.ts`.
- Story 1.1 reviewers found a magic constant duplicated between SQL and TypeScript; here the defaults/limits live once in `zoomRange.ts` and the DDL/migration interpolate them.
- Story 1.2 reviewers found NULL/partial-value edge cases (NULL geometry, `1820–null`); here the equivalent is empty vs. `0` and non-integer Excel values, both covered by the parser tests above.
- Story 1.1 added migrations as separate idempotent `ensure…Schema()` functions called by the command that needs them; same approach here.
- Manual verification against the real local PostGIS was done read-only/in rolled-back transactions in 1.2; here a metadata run is required, so take a DB dump or use a scratch schema if the local DB matters, and use a copy of the admin Excel.

### Git Intelligence

Recent commits (`15dd4c0`, `38e9d3c`, `dc2601c`, `2045fad`, `3f30262`) are small, English, direct to `main`. Story 1.1 (`dc2601c`) touched `mapWriter.ts`/`mapGenerator.ts` and established `ensureAreaFidSchema`; nothing recent touched `gemeindeType.ts` Gemeinde loading, so no pending conflicts expected.

### Project Context Reference

All rules in `_bmad-output/project-context.md` apply (aliases, `consola` in German, no `console.log`, parameterized SQL, pure ESM).

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5

### Debug Log References

- `npm run create`: build green, 74 tests passing (56 before + 18 new).

### Completion Notes List

- Added pure `zoomRange.ts` (constants + `parseZoom`), `GemeindeId.areasMinZoom/mergedMaxZoom` with getters, parsing before construction in `loadGemeindenSheet` (via `readOptionalString`).
- `kataster_metadata_gemeinden` gets `areasMinZoom`/`mergedMaxZoom` SMALLINT columns (DDL, 5-placeholder INSERT) plus idempotent `ensureGemeindeZoomSchema()` called first in `generateMetadata()`.
- Unit tests in `src/test/zoomRange.spec.cjs` (defaults, valid, invalid, constants).
- Task 5 verified against the local PostGIS (`pdo`) inside a transaction that was rolled back (the real metadata tables and the real admin Excel were not changed), using a copy of `KATASTER_PATH/admin` as `KATASTER_PATH`. Steps run: `ensureGemeindeZoomSchema`, `cleanupMetadata`, `writeMetadataFluren`, `writeMetadataGemeinden(isPartsDone)`.
  - Unmodified Excel: all 49 done Gemeinden stored as 13 / 14.
  - `AreasMinZoom` = 11 for `aplerbeck` in the copy: 1 row 11 / 14, 48 rows 13 / 14.
  - `abc`, `17`, `13.5`: log line "Konnte Gemeindedatei … nicht (vollständig) laden. Ungültiger Wert "…" in Spalte AreasMinZoom der Gemeinde aplerbeck: erwartet wird eine ganze Zahl von 0 bis 16".
  - Old table shape (both columns dropped in the transaction): `ensureGemeindeZoomSchema` run twice, columns present afterwards, no error.
  - Not exercised: the full `genmap metadata` command (admin areas, JSON output); `metadataJsonWriter.ts` is untouched.

### File List

- src/services/map/kataster/zoomRange.ts (new)
- src/test/zoomRange.spec.cjs (new)
- src/services/map/kataster/gemeindeType.ts
- src/services/map/kataster/mapWriter.ts
- src/services/map/kataster/mapGenerator.ts

### Change Log

- 2026-11-27: Zoom ranges per Gemeinde implemented (Tasks 1-4, 6); manual verification (Task 5) done.

### Review Findings

Code review 2026-11-27 (Blind Hunter, Edge Case Hunter, Acceptance Auditor): no AC violations, 0 decision-needed, 0 patch, 2 defer, 20 dismissed.

- [x] [Review][Defer] `TableLoader.readOptionalString` throws a TypeError for a cell object without a value (`cell.v.toString()`), so a styled/stub blank cell in `AreasMinZoom`/`MergedMaxZoom` would abort loading instead of using the default [src/services/utils/xslxUtils.ts:57-60] — deferred, pre-existing
- [x] [Review][Defer] `TableLoader` only maps header columns A–Z and stops at the first empty header, so new optional columns placed beyond Z or after a header gap are silently ignored (defaults apply, no warning) [src/services/utils/xslxUtils.ts:28-36] — deferred, pre-existing
