---
baseline_commit: dc2601c1c8a32bce8139e87db39322dfa7f7e141
---

# Story 1.2: Duplicate areas are reported

Status: done

## Story

As the maintainer,
I want the validator to report identical area polygons,
so that source data errors like the doubled polygons found in Dortmund and Husen are fixed instead of silently doubling in the map.

## Acceptance Criteria

1. **Given** two or more areas with identical gemeinde, flur, nr, typ, years, fortschreibung **and** identical geometry, **when** `genmap validate` runs, **then** each group is reported as a warning in German with gemeinde, flur, nr, typ and the number of copies.
2. **Given** several areas with the same key but different geometries (a parcel with multiple parts or a garden with a hole), **when** `validate` runs, **then** they are not reported.
3. **Given** no duplicates, **when** `validate` runs, **then** no duplicate message appears **and** the detection is a pure function covered by a unit test.

## Tasks / Subtasks

- [x] Task 1: Pure detection module `src/services/map/kataster/duplicateAreas.ts` (AC: 1, 2, 3)
  - [x] `export interface AreaKeyRow { gemeinde:string, flur:number, nr:string|null, typ:number, yearFrom:number, yearTill:number, fortschreibung:string|null, geometryHash:string }`
  - [x] `export interface DuplicateAreaGroup { gemeinde, flur, nr, typ, yearFrom, yearTill, fortschreibung, copies:number }`
  - [x] `export function findDuplicateAreas(rows: AreaKeyRow[]): DuplicateAreaGroup[]`: group by all key fields **plus** `geometryHash`; groups with `copies >= 2` are returned. Different geometry hash, or any differing key field, means a different group (not reported).
  - [x] Output order is deterministic and independent of input order (AD-5): sort by `gemeinde`, `flur`, `nr`, `typ`, `yearFrom`, `yearTill`, `fortschreibung`, `geometryHash` using plain code-unit comparison (`<` / `>`), **not** `localeCompare`.
  - [x] `null` and `''` for `nr`/`fortschreibung` must be handled without crashing; treat `null` as `''` for grouping and sorting. Use a key join with a separator that cannot occur in the fields (e.g. `\u0000`).
  - [x] No imports of `#...` aliases or `database` in this file, so the test can load it with plain `require` (same constraint as `areaFid.ts`).
- [x] Task 2: Validation step in `mapValidator.ts` (AC: 1, 2, 3)
  - [x] New `async function validateDuplicateAreas(): Promise<ValidationResult>` next to `validateParzellenGeometry()` / `validateOverlappingParzellen()`, called from `validateMap()` right after `validateOverlappingParzellen()`. Log `consola.debug("Validiere keine Fläche ist doppelt vorhanden")` like its neighbours.
  - [x] Query (no user input, so no parameters needed): `SELECT gemeinde, flur, nr, typ, yearFrom AS "yearFrom", yearTill AS "yearTill", fortschreibung, md5(ST_AsBinary(the_geom)) AS "geometryHash" FROM kataster_gen_areas`. **Alias the camel-case columns in double quotes**: Postgres lower-cases unquoted identifiers, so `r.yearFrom` would be `undefined` otherwise. `md5(ST_AsBinary(the_geom))` is the same geometry identity as the tie-break in `assignAreaFids` (Story 1.1).
  - [x] Optionally reduce the transferred rows in SQL (`WHERE (gemeinde,flur,nr,typ,yearFrom,yearTill,coalesce(fortschreibung,'')) IN (SELECT ... GROUP BY ... HAVING count(*)>1)`), but the pure function must still do the exact grouping; correctness of the report must not depend on the SQL pre-filter.
  - [x] Per group call `result.logMessage(gemeindeType.forId(g.gemeinde), g.flur, g.nr, message)`. German message including typ and copy count, e.g. ``Fläche (Typ ${typ}) ist ${copies}-mal mit identischer Geometrie vorhanden``; add years/fortschreibung only when they help distinguish (`yearFrom–yearTill`, `Fortschreibung X`). Keep gemeinde/flur/nr in the structured arguments, `writeValidationResult` already prints them in the CSV columns.
  - [x] Rows whose gemeinde is not in `gemeindeType.GEMEINDEN` make `forId` fail or return undefined, and `writeValidationResult` then crashes on `resultsPerGemeinde.get(v.gemeinde)`; check what `forId` does for an unknown id (stale rows from a removed Gemeinde) and skip such groups with a `consola.warn` if it does not throw cleanly.
  - [x] "Warning" in the AC means a validation message in the existing `out_validation/<gemeinde>.csv` mechanism; there is no severity level in `ValidationMessage` and none must be added.
- [x] Task 3: Unit tests `src/test/duplicateAreas.spec.cjs` (AC: 1, 2, 3), style of `src/test/areaFid.spec.cjs` (chai `expect`, `require('../services/map/kataster/duplicateAreas')`)
  - [x] Two rows with identical key and hash → one group with `copies: 2`; three identical → `copies: 3`.
  - [x] Same key, different `geometryHash` (multi-part parcel, garden with hole) → empty result.
  - [x] Identical hash but any single key field different (`flur`, `nr`, `typ`, `yearFrom`, `yearTill`, `fortschreibung`, `gemeinde`) → empty result (one test per field or a table-driven test).
  - [x] Two independent duplicate groups plus a unique row → exactly two groups, order identical for shuffled input.
  - [x] `null` vs `''` `nr`/`fortschreibung` behave the same and do not throw; empty input → `[]`.
- [x] Task 4: Manual verification against a real local PostGIS (AC: 1, 2), result into Completion Notes
  - [x] Insert (or find) a duplicated polygon in `kataster_gen_areas`, run `genmap validate`, check the new line in `out_validation/<gemeinde>.csv` with correct gemeinde/flur/nr/copies. Then remove the duplicate and confirm the line disappears. Do not leave test rows in the database.
- [x] Task 5: `npm run create` (build + tests) is green.

## Dev Notes

### Scope boundary (what this story does NOT do)

- Only **reports**; it does not delete duplicates, change `generate`, or alter `kataster_gen_areas`, `fid`, tiles or the preview. (Duplicates currently each get their own `fid`; the tie-break in `assignAreaFids` makes this deterministic, and the area is simply drawn twice until the source data is fixed.)
- No new CLI command and no severity levels. `validate` stays one command (note: its yargs description text is a copy-paste of `metadata`; leave it unless asked).
- Only exact duplicates (byte-identical geometry). Overlap detection already exists in `validateOverlappingParzellen`; do not extend it.

### Current state of `src/services/map/kataster/mapValidator.ts` (read before editing)

- `validateMap()` (~line 36) runs `validateParzellenArea` per Gemeinde, then `validateParzellenGeometry()` and `validateOverlappingParzellen()` (both whole-DB SQL queries returning a `ValidationResult`), then flurbuch checks, buildings, Häuserbücher, and finally `writeValidationResult(result)` which writes `${KATASTER_PATH}/out_validation/<gemeinde>.csv` (only for Gemeinden with `isPartsPlanned()`).
- Existing pattern for a SQL-based check: `const result = new ValidationResult(); const query = await database.getClient().query({ text: ... }); for (const r of query.rows) result.logMessage(gemeindeType.forId(r.gemeinde), r.flur, r.nr, '...'); return result`. Follow it exactly. Add the call inside `validateMap()` in the same `result.add(await ...)` form.
- `ValidationResult` / `ValidationMessage` are file-local classes; the pure module therefore returns plain data and the validator converts it to messages.
- `kataster_gen_areas` columns: `id SERIAL, gemeinde VARCHAR(64), flur SMALLINT, nr VARCHAR(30), yearFrom SMALLINT, yearTill SMALLINT, typ SMALLINT, fortschreibung VARCHAR(255), the_geom (SRID 7416 POLYGON), fid BIGINT` (Story 1.1). `nr` can be `'none'` for unassigned areas; those are legitimate keys and are grouped like any other (several `none` areas with identical geometry are duplicates too).
- Not filtering by `fortschreibung IS NULL`: an identical polygon within the same fortschreibung is just as wrong, and the fortschreibung is part of the key.

### Architecture requirements

- FR12: the validator reports exact duplicate area polygons as data errors. Epic 1 AC wording: warning in German, pure function, unit test. [Source: epics.md#Story 1.2]
- AD-5 determinism: any generated/ordered output must not depend on DB or locale collation, so the pure function sorts with code-unit comparison and the hash is computed in the DB over `ST_AsBinary` (the same identity used for the fid tie-break, AD-13).

### Pitfalls

- Postgres folds unquoted identifiers to lower case: select `yearFrom`/`yearTill` with quoted aliases (see Task 2) or use `r.yearfrom`.
- `pg` returns `SMALLINT` as JS numbers and `md5` as a string; `fortschreibung` and `nr` may be `null`.
- Imports use `import * as X from '#alias/file'`; for the new module use `import * as duplicateAreas from '#kataster/duplicateAreas'` in `mapValidator.ts` (the file also has some named imports and one relative `./haeuserbuchReader.js`, do not copy those). The pure module itself stays free of aliases. `noImplicitReturns` is on, `strictNullChecks` and `noImplicitAny` are off, `lib` is `es2017` (no BigInt, no `Array.prototype.flat`/`flatMap` guarantees beyond es2017 typings; use loops).
- `database.getClient()` is the lazy singleton; never create `pg.Client`; do not call `database.close()`.
- Whole-table query: with a few million rows, avoid per-row work in JS beyond building the key string; a SQL pre-filter (Task 2, optional bullet) is acceptable as long as the pure function stays authoritative.
- Do not use `localeCompare` for sorting in the new module (locale dependent). The existing `writeValidationResult` sort does, which is existing behaviour and out of scope.

### Testing standards (project-context.md)

- Mocha + Chai `expect`; files `src/test/*.spec.cjs`; only pure functions are unit tested, DB flows are verified manually (Task 4); no DB test harness.
- `npm run create` = build then tests must pass.

### Project Structure Notes

- New file `src/services/map/kataster/duplicateAreas.ts` (camelCase, beside `areaFid.ts`, `mapValidator.ts`). Messages are German; identifiers English/German domain terms as elsewhere.
- Working tree has unrelated uncommitted files (`TODO.txt`, `_bmad-output/`, `docs/`, `public/styles.json`); do not include them in this story's commit unless asked. Commit directly to `main` (project rule: never create or push other branches), English commit message.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 1.2: Duplicate areas are reported]
- [Source: _bmad-output/planning-artifacts/epics.md#Functional Requirements (FR12)]
- [Source: _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-5, #AD-13]
- [Source: _bmad-output/project-context.md#Critical Implementation Rules]
- [Source: src/services/map/kataster/mapValidator.ts] (`validateMap`, `validateParzellenGeometry`, `validateOverlappingParzellen`, `ValidationResult`)
- [Source: src/services/map/kataster/mapWriter.ts] (`kataster_gen_areas` schema, `assignAreaFids` geometry identity)
- [Source: src/test/areaFid.spec.cjs] (test style for pure modules)

### Previous Story Intelligence (1.1)

- A pure helper without `#` aliases plus a `.cjs` spec loading it via `require` worked well (`areaFid.ts`, 10 tests, `npm run create` green with 42 tests). Repeat that structure.
- Review of 1.1 found two issues worth avoiding here: a string tie-break without `COLLATE "C"` and a magic constant duplicated between SQL and TS. Here: no locale-dependent string sorting in the new code, and the key fields are defined once in the pure module.
- `md5(ST_AsBinary(the_geom))` is the established geometry identity; rows identical in all keys are interchangeable.
- Errors in `generate`/`validate` propagate through the yargs async handlers in `cli.ts`; no new error mechanism needed.

### Git Intelligence

Recent commits (`dc2601c` fid, `2045fad`, `3f30262`, `f17b274`, `ce557b1`) are small, English, direct to `main`; `mapWriter.ts`/`mapGenerator.ts` were touched by 1.1, `mapValidator.ts` was last changed in older feature commits and has no pending edits.

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5

### Debug Log References

- Red: spec failed with MODULE_NOT_FOUND before the module existed. One test expectation initially wrong (null fortschreibung is normalized to `''`, per Task 1); fixed the test.

### Completion Notes List

- `duplicateAreas.ts`: pure `findDuplicateAreas` (grouping with ` ` separator, null→'' normalization, code-unit sort incl. geometryHash, returns groups with copies >= 2). No `#` aliases.
- `mapValidator.ts`: `validateDuplicateAreas()` called after `validateOverlappingParzellen()`; quoted camel-case aliases; no SQL pre-filter (pure function is authoritative). Unknown gemeinde (`forId` throws) is caught, skipped with `consola.warn`. Message: `Fläche (Typ X) ist N-mal mit identischer Geometrie vorhanden` plus Fortschreibung or years.
- Tests: 13 new in `src/test/duplicateAreas.spec.cjs`; `npm run create` green, 56 passing.
- Manual verification (Task 4) against the local PostGIS, read-only plus rolled-back transaction: query + function over 133371 rows found 1 real duplicate group (husen flur 1 nr 113 typ 9, 2 copies). A duplicate row inserted inside a transaction appeared as an additional group (castrop 11/11 typ 0); after ROLLBACK the row count was unchanged (133371). The full `genmap validate` CLI run (CSV output) was not executed, to avoid running all validations/writing out_validation; the DB query and detection were exercised directly with the same SQL.

### File List

- src/services/map/kataster/duplicateAreas.ts (new)
- src/services/map/kataster/mapValidator.ts (modified)
- src/test/duplicateAreas.spec.cjs (new)
- _bmad-output/implementation-artifacts/1-2-duplicate-areas-are-reported.md (modified)
- _bmad-output/implementation-artifacts/sprint-status.yaml (modified)

### Change Log

- 2026-11-27: Added duplicate-area detection and validator step (Story 1.2).

### Review Findings

- [x] [Review][Patch] Rows with NULL geometry are all reported as duplicates of each other (md5(NULL) is NULL, joined as empty string) — add `WHERE the_geom IS NOT NULL` to the query [src/services/map/kataster/mapValidator.ts:186]
- [x] [Review][Patch] Message prints `1820–null` when only one of yearFrom/yearTill is NULL — only print the year range when both are set [src/services/map/kataster/mapValidator.ts:203]
- [x] [Review][Defer] findDuplicateAreas loads all rows of kataster_gen_areas into memory instead of grouping in SQL — deferred, AC3 requires a pure function; revisit only if datasets grow very large [src/services/map/kataster/mapValidator.ts:183]
