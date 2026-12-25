---
title: 'Restrict Taxen rows to an exact Flurbuch Kulturart'
type: 'feature'
created: '2026-12-04'
status: 'done'
baseline_commit: '121e61564fb5122bd66b15a6f57c7053f4f2f9e8'
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** In the Gemeinde's `mutterrollen_namen` xlsx, sheet `Tarife pro Morgen`, a row's `Kulturart` must be a known Taxen-Kulturart (Ackerland, Weide, ...). If it isn't, reading fails with `Unbekannter Kulturart Taxen-Typ`. Some Gemeinden need a Taxe that applies only to parcels with one specific Flurbuch Kulturart (e.g. `Lippe=Weide`). Today the Reinertrag validation can only narrow a row down by `Fluren`.

**Approach:** Parse each row's `Kulturart` as a `MutterrolleTaxeKulturart` first. If that fails, keep the trimmed raw value as an exact Flurbuch Kulturart. During Reinertrag validation, a parcel/subrow whose `typPlain` equals that value (case-insensitive, trimmed) uses that row, still respecting `Fluren`. Every other parcel keeps today's mapping behaviour.

## Boundaries & Constraints

**Always:** A row with a Flurbuch Kulturart beats the mapped Taxen-Kulturart rows. The `Fluren` column applies to both kinds of row. A matching specific row is used even when the Kulturart has no `taxiert als` mapping in `kulturarten.xlsx`, or contains `u.`/`=`/`,`. The comparison uses the whole `typPlain` (`Lippe=Weide` ≠ `Weide`). Log and message texts stay German.

**Ask First:** Changing the xlsx column layout, or changing which parcels count as "checked".

**Never:** No fuzzy or partial matching. Do not change `kulturarten.xlsx` handling or the `taxierungSpec` override syntax. Do not touch the owner/name-list parsing.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Known Taxen-Kulturart | row `Weide` | unchanged: generic Weide row | N/A |
| Flurbuch-specific row | row `Lippe=Weide`, parcel typPlain `lippe=weide ` | parcel uses the `Lippe=Weide` row's Taxen | N/A |
| Specific + Fluren | row `Lippe=Weide`, Fluren `1-3`; parcel in Flur 5 | falls back to the mapped path (generic Weide row) | N/A |
| No mapping, specific row | typPlain has no `taxiert als`, but a specific row matches | validated with the specific row; no "Keine Taxen-Kulturart" message | N/A |
| Typo / unused specific row | row `Weid` matches no parcel | after validating the Gemeinde, one message per unused specific row: `Taxen-Zeile für Flurbuch-Kulturart 'Weid' wurde keiner Parzelle zugeordnet` | message is logged, no exception |
| Empty Kulturart cell | `''` | row skipped (unchanged) | N/A |

</frozen-after-approval>

## Code Map

- `src/services/map/kataster/mutterrolleNameListReader.ts` -- `MutterrolleTaxeEntry`, `MutterrolleTaxen.getTaxe`, `readTaxenFromExcel`, `mapKulturartTaxe` (throws today)
- `src/services/map/kataster/mapValidator.ts` -- `validateSizeAgainstReinertrag` + `kulturartToTaxenKulturart`: consumes Taxen per subrow
- `src/services/map/kataster/kulturartSplitter.ts` / `taxierungSpec.ts` -- examples of pure, unit-tested helper modules
- `src/test/taxierungSpec.spec.cjs` -- test style (`.spec.cjs`, chai `expect`, `require` of the .ts module)

## Tasks & Acceptance

**Execution:**
- [x] `src/services/map/kataster/taxenSelection.ts` (new) -- a pure, dependency-free helper. It takes the entry list (generic: `kulturart` or `flurbuchKulturart`, `fluren` matcher-like with `matches(string)`), the subrow `typPlain`, the flur and a lazily resolved mapped Taxen-Kulturart. It returns the chosen entry or null, and records which specific entries were used. -- Keeps the selection rule testable without xlsx or KATASTER_PATH.
- [x] `src/services/map/kataster/mutterrolleNameListReader.ts` -- `MutterrolleTaxeEntry` gets an optional `flurbuchKulturart:string|null`. `mapKulturartTaxe` returns null instead of throwing, and `readTaxenFromExcel` then stores the trimmed raw value as `flurbuchKulturart`. `MutterrolleTaxen` exposes a lookup by entry and the list of specific entries. -- Implements the parse fallback.
- [x] `src/services/map/kataster/mapValidator.ts` -- In `validateSizeAgainstReinertrag`, try the specific entry first, then fall back to `kulturartToTaxenKulturart` + the generic entry. Compute the estimate/message from the chosen entry. After all Fluren, log the "unused" message at Gemeinde level for each specific row that never matched. -- Wires the feature in.
- [x] `src/test/taxenSelection.spec.cjs` (new) -- cover the I/O matrix rows: specific wins, case/trim matching, Fluren fallback, no-mapping case, unused tracking. -- Regression safety.

**Acceptance Criteria:**
- Given a Taxen sheet containing only known Kulturarten, when validation runs, then results are identical to before.
- Given a Taxen sheet with an unknown Kulturart, when `readTaxen` runs, then no `Unbekannter Kulturart Taxen-Typ` error is raised and the row is kept.

## Design Notes

The "specific" row stays a separate `MutterrolleTaxeEntry` (`kulturart` = null, `flurbuchKulturart` set), not a new enum member. That way `getTaxe(kulturart, flur, klasse)` keeps its meaning for generic rows. Resolve the mapped Taxen-Kulturart only when no specific row matches, so parcels covered by a specific row never emit "Keine Taxen-Kulturart" warnings.

## Verification

**Commands:**
- `npm run build` -- expected: tsc succeeds
- `npm test` -- expected: all specs pass, including the new `taxenSelection.spec.cjs`

## Suggested Review Order

**Selection rule**

- Entry point: exact Flurbuch-Kulturart row wins; the mapping is resolved lazily only otherwise.
  [`taxenSelection.ts:35`](../../src/services/map/kataster/taxenSelection.ts#L35)

- Whole-value match, case/trim-insensitive, still respects Fluren.
  [`taxenSelection.ts:20`](../../src/services/map/kataster/taxenSelection.ts#L20)

- Validator routes every subrow through the helper; a mapping failure keeps the old message.
  [`mapValidator.ts:254`](../../src/services/map/kataster/mapValidator.ts#L254)

**Parsing the Taxen sheet**

- Unknown Kulturart no longer throws; mapping returns null.
  [`mutterrolleNameListReader.ts:350`](../../src/services/map/kataster/mutterrolleNameListReader.ts#L350)

- The trimmed raw value is stored as the Flurbuch Kulturart.
  [`mutterrolleNameListReader.ts:284`](../../src/services/map/kataster/mutterrolleNameListReader.ts#L284)

**Typo safeguard**

- Usage is recorded per parcel and subrow, before any skip conditions.
  [`mapValidator.ts:232`](../../src/services/map/kataster/mapValidator.ts#L232)

- Unused rows are reported only when their Fluren were actually checked.
  [`mapValidator.ts:290`](../../src/services/map/kataster/mapValidator.ts#L290)

**Tests**

- Matrix cases: precedence, Fluren fallback, lazy mapping, unused tracking.
  [`taxenSelection.spec.cjs:64`](../../src/test/taxenSelection.spec.cjs#L64)
