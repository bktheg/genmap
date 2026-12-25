---
title: 'Kulturart Taxierung: admin-specific overrides'
type: 'feature'
created: '2026-09-28'
status: 'done'
baseline_commit: '4e279a1a689f5dc626932039d7343cbb6682c209'
context: ['{project-root}/_bmad-output/project-context.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The "taxiert als" column in `kulturarten.xlsx` maps a Kulturart to exactly one tax Kulturart, but the mapping turns out to differ between administrative areas (Gemeinde, Bürgermeisterei, Kreis).

**Approach:** Keep the cell's plain value as the default and allow `;`-separated overrides of the form `<adminId>=<Taxierung>`, e.g. `Hütung;clarholz=Heide`. Lookup takes the Gemeinde and resolves most specific first: Gemeinde id, then Bürgermeisterei id, then Kreis id, then the default. No match -> error message in the log.

## Boundaries & Constraints

**Always:** Cells without `;`/`=` behave exactly as today. Admin ids are matched case-insensitively against `getId()` of Gemeinde, Bürgermeisterei, Kreis. Log messages in German, via `consola`. Use `#alias` imports.

**Ask First:** Any change to the xlsx layout (no new columns/sheets).

**Never:** Do not touch `kartendarstellung` or `anzeigetext` logic. Do not add a separate override file.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Default only | `Hütung`, any Gemeinde | Huetung | N/A |
| Gemeinde override | `Hütung;clarholz=Heide`, Gemeinde clarholz | Heide | N/A |
| Fallback to default | same cell, other Gemeinde | Huetung | N/A |
| Specificity | `Weide;kreis1=Wiese;bm1=Hütung;g1=Heide`, g1 in bm1 in kreis1 | Heide; for another Gemeinde of bm1 Huetung; for another of kreis1 Wiese | N/A |
| No match | `clarholz=Heide` (no default), other Gemeinde | null | `consola.error` naming Kulturart + Gemeinde; validator reports missing Taxen-Kulturart |
| Empty cell | empty | null (as today) | as today |
| Invalid entry | unknown Taxierung, empty id, duplicate id, two defaults | Error at load | throw with Kulturart named |

</frozen-after-approval>

## Code Map

- `src/services/map/kataster/kulturartenReader.ts` -- loads xlsx; `lookupTaxierung(kulturart)` and `mapTaxiertAls` (lacks `heide`/`öde`)
- `src/services/map/kataster/mapValidator.ts` -- sole caller (`kulturartToTaxenKulturart`, in `validateSizeAgainstReinertrag` which has `gemeinde`)
- `src/services/map/kataster/mutterrolleNameListReader.ts` -- `MutterrolleTaxeKulturart` enum (already has Heide, Oede)
- `src/services/map/kataster/gemeindeType.ts` -- `GemeindeId.getParent()` -> `Buergermeisterei.getKreis()`
- `src/test/*.spec.cjs` -- test style (requires `../services/...`)

## Tasks & Acceptance

**Execution:**
- [x] `src/services/map/kataster/taxierungSpec.ts` -- new pure module (no env/xlsx-dependent imports): `parseTaxierungSpec(str)` -> `{default, overrides: Map<id,string>}` and `resolveTaxierungSpec(spec, ids: string[])` (ids ordered most specific first) -- keeps logic unit-testable
- [x] `src/services/map/kataster/kulturartenReader.ts` -- store parsed spec per Kulturart, map each value with `mapTaxiertAls` at load (add `heide`, `öde`); `lookupTaxierung(kulturart, gemeinde:GemeindeId)` resolves via ids [gemeinde, bürgermeisterei, kreis], logs error when unresolved and Kulturart is known with a non-empty cell
- [x] `src/services/map/kataster/mapValidator.ts` -- pass `gemeinde` through `kulturartToTaxenKulturart`
- [x] `src/test/taxierungSpec.spec.cjs` -- cover the I/O matrix rows

**Acceptance Criteria:**
- Given the I/O matrix inputs, when parsed and resolved, then results match the matrix.
- Given `npm run build` and `npm test`, then both pass.

## Verification

**Commands:**
- `npm run build` -- expected: no TypeScript errors
- `npm test` -- expected: all tests pass

## Suggested Review Order

**Lookup and resolution**

- Entry point: resolves Gemeinde, then Bürgermeisterei, then Kreis, then default; logs if unresolved
  [`kulturartenReader.ts:27`](../../src/services/map/kataster/kulturartenReader.ts#L27)

- Pure parser and resolver, kept free of xlsx/env imports for testability
  [`taxierungSpec.ts:5`](../../src/services/map/kataster/taxierungSpec.ts#L5)

- Load-time validation of every default and override value
  [`kulturartenReader.ts:121`](../../src/services/map/kataster/kulturartenReader.ts#L121)

**Caller**

- Passes Gemeinde through to the lookup
  [`mapValidator.ts:253`](../../src/services/map/kataster/mapValidator.ts#L253)

**Tests**

- Covers the I/O matrix
  [`taxierungSpec.spec.cjs`](../../src/test/taxierungSpec.spec.cjs)
