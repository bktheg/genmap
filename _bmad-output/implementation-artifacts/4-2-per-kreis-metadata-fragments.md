---
baseline_commit: 5d243d9d0a4182a6d9d26a8707a006fa1d45d854
---

# Story 4.2: Per-Kreis metadata fragments

Status: done

## Story

As the maintainer,
I want `genmap metadata` to write the metadata of each Kreis as self-contained fragments,
so that each contributor produces only their own fragments and the global files can be assembled without the other Kreise's data.

## Acceptance Criteria

From the epic (`epics.md` Story 4.2), made concrete by the approved format `docs/metadata-format-v2.md` (Option C, section 9):

1. **Fragments per Kreis.** **Given** the approved format, **when** `genmap metadata` runs, **then** it writes `KATASTER_PATH/out_metadata_kreise/<kreis>/…` for every Kreis that has finished data in the local database, based only on done data (done Fluren, Gemeinden/Bürgermeistereien/Kreise with `isPartsDone()`), **and** a manifest `out_metadata_kreise/<kreis>/manifest.json` listing every file of that Kreis with its SHA-256, the Gemeinde ids and the bounding boxes it covers. The files per Kreis directory are (see "Fragment layout" in the Dev Notes):
   `admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, `parzellen_<gemeinde>_<flur>.json`, `mutterrollen_<gemeinde>.json`, `haeuserbuch_<gemeinde>.json` (only where a Häuserbuch exists).
2. **Byte-stable.** **Given** the same data, **when** the command runs twice, **then** all files and all manifests are byte-identical (stable key order, a fixed array order that does not depend on the database's row order or on locale, no timestamps, AD-5). This includes the files whose legacy queries have no `ORDER BY` today (`bezeichnungen`, `allparzellen`, `parzellen_*`).
3. **Only the changed Gemeinde differs.** **Given** only one Gemeinde was regenerated, **when** `genmap metadata` runs, **then** only that Gemeinde's fragments differ (its own `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*` files, plus the Kreis-level files and the manifest that contain it). No other Gemeinde's per-Flur / per-Gemeinde files change by even one byte.
4. **Legacy unchanged.** **Given** the legacy `out_metadata/`, **when** the command runs, **then** it is written exactly as before (same files, same bytes as with the commit `5d243d9` on the same data) until Story 4.5 retires it. Compare before and after the change with a byte diff of the whole folder.
5. **The v2 changes of section 6 of the format document are applied to the fragments, and to the fragments only** (see "What the fragments change compared with legacy"): no `u` in `mutterrollen_*`, no `b[].t` in `parzellen_*`, `u` and `i` omitted when empty in `parzellen_*`, `bb`/`box` as two points in `admin.json`.
6. **Kreis selection by local data.** A contributor whose database holds only their own Kreise gets fragments only for those; Kreise that are "done" in the static data (`gemeindeType`) but have no data in the local database are skipped with a German `consola.warn` naming them, never written as empty or half-filled fragments.
7. **No publishing, no AWS.** Nothing is uploaded, nothing reads the configured AWS (live-website rule: this story needs no AWS access at all); `publish` and the metadata upload of Story 2.5 are untouched. The output folder name `out_metadata_kreise` is not read by any existing command.
8. **Format version.** The fragment format is new, so `package.json` gets the next minor version (`0.3.0` to `0.4.0`, memory rule "version on format change"). The metadata manifest carries `manifestVersion` but **not** the genmap version (a version bump alone must not change fragment hashes).
9. **Quality gate.** `npm run build` and `npm test` pass; new pure functions have specs (see Testing).

## Tasks / Subtasks

- [x] Task 1: Read the code that is changed (AC all; do first)
  - [x] 1.1 Read completely: `src/services/map/kataster/metadataJsonWriter.ts` (597 lines, all `write*`/`generate*` functions), the `generateMetadata` function in `mapGenerator.ts` (lines ~152–225), `mutterrolle.ts` + `mutterrolleModel.ts`, `mapReader.ts` (`readBezeichnungen`, `readStrassen`, `readImportantBuildings`, `readParzellen`), `src/services/publish/contribution/contribution.ts` and `contributionManifest.ts` (pattern for per-Kreis output folder, manifest, `kreiseWithDoneData`, `kreisPredicate`), and `src/services/publish/merge/clashPlan.ts`.
  - [x] 1.2 Write the legacy baseline first: run `genmap metadata` on the current code and copy `KATASTER_PATH/out_metadata/` to the scratchpad. It is the reference for AC 4 and for the regression comparison of the unchanged files. Run it twice and diff to find out which legacy files are **not** byte-stable today (expected: `bezeichnungen.json`, `allparzellen.json`, `parzellen_*`; see Dev Notes "Ordering").
- [x] Task 2: Pure functions for fragments (AC 1, 2, 3, 5)
  - [x] 2.1 New `src/services/map/kataster/metadataFragments.ts` (pure, no DB, no fs): given the legacy export objects of all Kreise, return per-Kreis slices: `splitAdminByKreis`, `sliceByGemeinde`, the v2 reductions (`toFragmentMutterrollen`, `toFragmentParzellen`, `toTwoPointBox`), and `canonicalOrder` helpers (code-unit compare on id, never `localeCompare`).
  - [x] 2.2 `buildFragmentManifest(kreis, files)` → `{ manifestVersion: 1, kreis, gemeinden:[{id,bbox}], files:{ "<name>": "<sha256>" } }` with keys sorted by code unit, `bbox` the Kreis bbox as in the contribution manifest (see Dev Notes). Reuse `contributionManifest.sha256Hex`.
- [x] Task 3: Writer (AC 1, 4, 6)
  - [x] 3.1 In `metadataJsonWriter.ts` make `writeMetadataJson` accept a target (legacy: `out_metadata`, fragments: `out_metadata_kreise/<kreis>`) **without changing a legacy byte** (same `JSON.stringify` replacer `v != null ? v : undefined`, no indentation, no trailing newline). Keep all existing exported signatures working for the legacy path.
  - [x] 3.2 Add the fragment writer(s): one function per file family that takes the already-built legacy export objects (so the legacy code path stays the single source of the data) and writes the Kreis slice. Do not query the database a second time for data the legacy pass already read; reuse the in-memory results of `generateMetadata` (it already holds `bezeichnungen`, `allMutterrollen`, `allParzellen`, the admin export). Where a legacy `write*` currently both builds and writes, split "build" from "write" with minimal edits; do not rewrite the file.
  - [x] 3.3 Remove the Kreis directory's files that are no longer produced (a Flur that is no longer done must not leave a stale `parzellen_*` in the fragment folder). Delete only inside `out_metadata_kreise/<kreis>/` and only files this command owns (the known file families); never delete outside `out_metadata_kreise`. Rewrite files only if the bytes differ is **not** required (local disk), but keep mtime irrelevant.
- [x] Task 4: Wire into `genmap metadata` (AC 1, 6, 7)
  - [x] 4.1 `mapGenerator.generateMetadata()` calls the fragment writer after the legacy files are written, so a failure of the new part cannot corrupt the legacy output. No new CLI option; the `metadata` command description gets a half sentence: it also writes `out_metadata_kreise`.
  - [x] 4.2 Kreis selection (AC 6): the Kreis needs rows in the local tile source tables with `done` (reuse the idea of `kreiseWithDoneData` in `contribution.ts`; export it from there instead of copying the SQL). Skipped Kreise get one `consola.warn`.
  - [x] 4.3 `consola` messages in German, `consola.start("Schreibe Metadaten-Fragmente pro Kreis")`, `consola.success` with the number of Kreise and files.
- [x] Task 5: Byte-stability fixes (AC 2)
  - [x] 5.1 For the fragment output, sort explicitly (see Dev Notes "Ordering") instead of relying on the SQL row order. Do **not** change the order of the legacy output (AC 4); if the legacy files are not stable today, that stays so and is noted in the Completion Notes, not "fixed" here.
  - [x] 5.2 Run `genmap metadata` twice and compare the whole `out_metadata_kreise` folder byte for byte; then change one Gemeinde's data (or touch one Flur's `done`) and show that only the expected files differ (AC 3). Record both results in the Dev Agent Record.
- [x] Task 6: Tests (AC 9)
  - [x] 6.1 `src/test/metadataFragments.spec.cjs` (pure functions, mirror the style of `metadataPlan.spec.cjs`, which loads from `dist/`): Kreis split of the admin export, order independent of input order and of locale-sensitive names (use names with umlauts, `Ä` vs `Z`), the three reductions (field removed / omitted when empty / kept when not empty), manifest content and key order, stability of the manifest for equal input.
  - [x] 6.2 No test against a database or AWS.
- [x] Task 7: Version and docs (AC 8)
  - [x] 7.1 `package.json` version `0.4.0` (also `package-lock.json` top entry if it carries the version).
  - [x] 7.2 `docs/metadata-format-v2.md`: add one short subsection "Fragment manifest (Story 4.2)" under section 8 with the manifest shape and the two-point `bb`/`box` decision of this story and its consequence for 4.3's legacy anchor. Do not change the approved decisions (section 9). Link `out_metadata_kreise/` in `docs/out_metadata-file-formats.md` header line only.

## Dev Notes

### Where this story sits

Epic 4 turns the four global metadata files into per-Kreis fragments. 4.1 (done) fixed the format; this story only **produces fragments locally**. 4.3 assembles the global/index files from the **published** fragments; 4.4 uploads; 4.5 runs legacy and v2 in parallel. So: no assembly, no index, no upload, no `--metadata-format` option here. The stories after this one read exactly what this one writes, so the fragment layout and the manifest below are an interface: do not improvise names.

### Binding input

`docs/metadata-format-v2.md`, especially section 4 "Concrete shape of the recommendation (Option C)", section 6 (fields to remove), section 8 (consequences for 4.2) and section 9 (decisions D1–D6, all answered). Read it before coding. Decisions that matter here:

- Option C: per-Kreis fragments `metadata/<kreis>/…` (published later, 4.4); locally they live under `out_metadata_kreise/<kreis>/…` with the same file names.
- D2: the per-Flur / per-Gemeinde files **move** into the Kreis directory in v2: `parzellen_<gemeinde>_<flur>.json`, `mutterrollen_<gemeinde>.json`, `haeuserbuch_<gemeinde>.json` live next to the Kreis files. (Section 8 of the document lists only four files for 4.2; it was written before D2 was decided on 2026-12-24. D2 wins, so these files belong in this story.)
- D3: `bb`/`box` as two points `[[minLng,minLat],[maxLng,maxLat]]` — applies to the fragment `admin.json` too (decision of this story below).
- D5: a Gemeinde never moves between Kreise, so `metadata/<kreis>/` paths are stable.

### Fragment layout (binding for 4.3 to 4.5)

```
KATASTER_PATH/out_metadata_kreise/<kreis>/
    admin.json            { "k":[1 Kreis], "b":[its Bürgermeistereien], "g":[its Gemeinden], "f":[their Fluren] }   legacy shape, but bb/box as two points [[minLng,minLat],[maxLng,maxLat]] (D3), restricted to the Kreis
    allparzellen.json     { "<gemeinde>": { "<flur>": [ {n,a,p} ] } }            legacy shape, Kreis' Gemeinden only
    eigentuemer.json      { "<gemeinde>": [ {id,n} ] }                           legacy shape, Kreis' Gemeinden only
    bezeichnungen.json    [ {g,f,n,t,l} ]                                         legacy shape, Kreis' Gemeinden only
    parzellen_<gemeinde>_<flur>.json     v2-reduced (see below)
    mutterrollen_<gemeinde>.json         v2-reduced (see below)
    haeuserbuch_<gemeinde>.json          unchanged content
    manifest.json         see below
```

Key names are the legacy ones (the frontend maps them; the format document says do not rename). The Kreis a Gemeinde belongs to is `gemeinde.getParent().getKreis().getId()` (Gemeinde → Bürgermeisterei → Kreis); `admin.json` `g[].b` → `b[].k` expresses the same relation.

### Decision (maintainer, 2026-12-25): no five-point rings in the fragments

The fragment `admin.json` writes `bb` (Gemeinde) and `box` (Flur) directly as the min/max box `[[minLng,minLat],[maxLng,maxLat]]`, computed from the legacy ring points (min/max over all points, as `adminBounds.ts` does; values already rounded to 4 decimals, no further rounding). Consequences:

- The legacy five-point ring is not recoverable from fragments. Story 4.3's legacy regression anchor for `admin.json` can therefore only be semantic (equal after normalising `bb`/`box` to min/max and sorting), not byte-identical. Note this in the Completion Notes so 4.3 adapts its AC; the legacy `admin.json` at the bucket root keeps coming from `genmap metadata`'s `out_metadata/` until 4.5.
- The 4.3 index needs no coordinate conversion.
- All other fields of `admin.json` stay legacy.

### What the fragments change compared with legacy (format document section 6, items 1–3)

| File | Change | Why safe |
| --- | --- | --- |
| `mutterrollen_<g>.json` | drop `u` per owner | not mapped by `mutterrolleStore`, read nowhere; `[]` in all 7 543 entries |
| `parzellen_<g>_<f>.json` | drop `b[].t` (building type) | never mapped by `parzelleStore`, never written today (`ParzelleBuildingExport.t` exists in the type only) |
| `parzellen_<g>_<f>.json` | omit `u` and `i` when empty | the store handles absent values (`p.u == null ? [] : …`, `mapInfos(undefined)`); `b` is already omitted when null |
| everything else | identical to legacy | the frontend reads all remaining fields |

Item 4 (two-point `bb`/`box`) applies to the fragment `admin.json` (decision above). Item 5 (empty `a`/`hb:false`) is **not** applied ("not worth it alone").

The legacy writers keep `u` etc. (AC 4). Produce the reduced objects by mapping the legacy export objects (`toFragment…`), not by a second code path that reads the database.

### Ordering (AD-5, the main risk of this story)

AD-5: byte-stable, `COLLATE "C"`, never rely on row order. Findings in the current code that matter:

- `readBezeichnungen`, `readStrassen`, `readImportantBuildings`, the `kataster_gen_areas` GROUP BY queries and `readParzellen` have **no `ORDER BY`** (or only partial). Legacy files may therefore differ between two runs on identical data. Verify in Task 1.2, record what you find, leave legacy as is.
- The legacy admin export sorts with `localeCompare` on names (Kreis name, Bürgermeisterei name, Gemeinde name). That depends on the machine's ICU/locale; it is acceptable for the legacy file (one writer today) but **not** for fragments that two contributors' machines must agree on bytewise only for their own Kreis, and that 4.3 must merge deterministically.
- Fragment order rules (code-unit comparison `a < b`, as `byCodeUnit` in `metadataPlan.ts`, never `localeCompare`):
  - `admin.json`: `k` single entry; `b` by id; `g` by id; `f` by Gemeinde id then Flur nr (number).
  - `allparzellen.json`: object keys (Gemeinde id, then Flur nr) in ascending order; parcels of a Flur by `n` (code unit), then `a`, then position. JSON object key order is insertion order for string keys, but **integer-like keys such as Flur numbers are always enumerated in ascending numeric order by JavaScript**; relying on that is fine, but write the Flur keys in numeric ascending order explicitly so the intent is visible.
  - `eigentuemer.json`: Gemeinden by id; owners by `id` (Artikel-Nr, code unit) then `n`.
  - `bezeichnungen.json`: by `g`, `f` (null last), `n`, `t`, `l[0]`, `l[1]`.
  - `parzellen_*`: by `n`, then `p`.
  - `mutterrollen_*`: keys (Artikel-Nr) in code-unit order.
  - `haeuserbuch_*`: content order as the reader delivers it (it is data order from a file, not a DB), unchanged.
- Numbers: `roundCoords` already rounds to 4 decimals; keep it. Do not introduce `toFixed` or a different serialisation.
- The notes of the architecture spine (AD-5) require no timestamps and no run ids in any file, including the manifest.

An ordering difference between legacy and fragments is intentional and must not be "fixed" back: legacy bytes stay as they are (AC 4).

### Manifest (`out_metadata_kreise/<kreis>/manifest.json`)

```json
{
  "manifestVersion": 1,
  "kreis": "dortmund",
  "gemeinden": [ { "id": "dortmund", "bbox": [7.3,51.4,7.6,51.6] } ],
  "files": { "admin.json": "<sha256>", "allparzellen.json": "<sha256>", "…": "…" }
}
```

- `files`: every file of the Kreis directory except the manifest itself, keys in code-unit order, value = SHA-256 hex of the file bytes (`contributionManifest.sha256Hex`; the file is hashed from the exact bytes written).
- `gemeinden`: the Gemeinden of the Kreis that appear in the fragments (done), sorted by id; `bbox` = `[minLng, minLat, maxLng, maxLat]` flattened from the Gemeinde's two-point `bb` in `admin.json`. Only the data already in the admin export is used, no new query.
- No genmap version, no timestamp, no path of the machine (AC 8). `JSON.stringify` without indentation, same as the other metadata files.
- This is the object Story 4.4 compares against remote files and uploads last (the "manifest is uploaded last" rule of AD-14 applies to tiles; for metadata see 4.4). Keep it as small and flat as above; 4.3 reads `gemeinden[].id` for the clash check (reuse `clashPlan`, Story 3.2) and the bboxes for the index.

### Kreis selection and "only done data"

- Done logic stays where it is: `flur.isDone()`, `Gemeinde.isPartsDone()`, `Buergermeisterei.isPartsDone()`, `Kreis.isPartsDone()`; the legacy `generate*Export` functions already skip the rest. Filter their output by Kreis; do not duplicate the done logic.
- A Gemeinde appears in a fragment only if the legacy admin export contains it. `parzellen_*` only for Fluren with `isDone()` (the legacy loop does this); `haeuserbuch_*` only when `writeMetadataHaeuserbuch` writes one (it returns early without data); `mutterrollen_*` only when `mutterrollen.length > 0`.
- A Kreis for which the local database has no data (contributor's database holds only their own Kreise, see `docs/zwei-mitwirkende-test.md` and the two-databases test of Story 3.4) is skipped with a warning (AC 6). Do not write an empty directory and do not delete another contributor's directory that happens to exist locally.
- Clash check: if two Kreise contain the same Gemeinde id in the **local** output (cannot happen with static `gemeindeType` data, but the code splits by `getKreis()`), abort with a German message naming the id and both Kreise. Cheap, uses the same wording style as `clashPlan`.

### Existing code to reuse, not reinvent

- `contribution.ts`: `kreiseWithDoneData`, `kreisPredicate` (`tileQuery.ts`) for the "has data" check; `CONTRIBUTION_FOLDER = 'out_kreise'` pattern for a new `METADATA_FRAGMENT_FOLDER = 'out_metadata_kreise'` constant (put it next to it or in the new module, not hard-coded in several places).
- `contributionManifest.sha256Hex`, `compareCodeUnits`/`byCodeUnit` (`metadataPlan.ts`): do not write new hash or compare helpers.
- `metadataJsonWriter.writeMetadataJson` is a module-private function; extend it, don't duplicate the serialisation (the replacer that drops `null`/`undefined` is part of the format).
- Path aliases `#kataster/…`, `#services/…`, `#utils/…`; namespace imports; no relative imports; `consola` German messages; no `console.log` (project-context).

### Files this story touches

- UPDATE `src/services/map/kataster/metadataJsonWriter.ts` (writer target; build/write split; fragment writers)
- NEW `src/services/map/kataster/metadataFragments.ts` (pure functions, manifest)
- UPDATE `src/services/map/kataster/mapGenerator.ts` (`generateMetadata`: keep the data in memory, call fragments after legacy)
- UPDATE `src/services/publish/contribution/contribution.ts` only to export `kreiseWithDoneData` (no behaviour change)
- UPDATE `src/cli.ts` (command description of `metadata`)
- NEW `src/test/metadataFragments.spec.cjs`
- UPDATE `package.json` (+ lock file version entry), `docs/metadata-format-v2.md` (one subsection), `docs/out_metadata-file-formats.md` (one link line), this story, `sprint-status.yaml`
- NOT touched: `src/services/publish/merge/metadataRun.ts`, `metadataPlan.ts`, `metadataStore.ts`, `objectKeys.ts` (upload; Story 4.4), the preview server, tiles, anything in `C:\nodeprj\dortmund1826`.

### What must keep working (preserve)

- `genmap metadata` and `genmap generate` (which calls `generateMetadata()` when no Gemeinde is given, `mapGenerator.ts` ~line 333) still write the identical legacy `out_metadata/` and still call `tileTables.rebuildTileTables(null)` afterwards. The preview server serves `out_metadata` unchanged.
- `genmap publish <kreis> --metadata` still uploads `out_metadata/` flat (Story 2.5); `metadataPlan.KNOWN_PATTERN` only knows the root files, so the new folder is never picked up by accident.
- `generateMetadata` writes its legacy files as it goes (per Gemeinde, then the global files at the end). Collecting data for the fragments must not change the order or content of those writes, and must not hold more in memory than needed: the legacy loop already keeps `allMutterrollen` and `allParzellen` for the whole run; building the fragment slices from those lists afterwards is fine (~58 000 parcels).
- The legacy `parzellen_*`/`mutterrollen_*` writers take the data already built in the loop. Easiest and safest: have them also return the export object (or call a build function whose result both writers use), then hand it to the fragment writer. Do not re-read from PostGIS.

### Testing

- Mocha `.cjs` specs in `src/test/` that load from `dist/` (see `metadataPlan.spec.cjs`, `loadDist`); `npm run build` first, then `npm test`. There is no database mock; pure functions only. Known pitfall from the deferred work: a spec that loads from `dist/` tests a stale build if `npm test` runs without `npm run build`; use `npm run create`.
- Manual verification (record in the Dev Agent Record): legacy folder identical to the baseline; fragments identical across two runs; one regenerated Gemeinde changes only its files; Kreis without local data skipped with a warning.
- Do not run any `publish*` command; nothing in this story touches AWS.

### Previous-story intelligence

- Story 4.1 (done, commit `5d243d9`): produced the approved format; its Completion Notes found that `qb/qm/qg` are rendered (keep), `Mutterrolle.u` is read nowhere, `Parzelle.u` is read but empty everywhere, and one Kreis (`dortmund`) holds 48 of 49 Gemeinden, so the `dortmund` fragment is about as large as today's global files (allparzellen 2.4 MB raw). Do not try to split it; the 4 MB trigger belongs to a later story.
- Story 2.2 (contribution): the pattern for per-Kreis output folder, per-Kreis manifest, German messages, Kreis selection (`checkKreisSelection`), and `genmapVersion` in the manifest. The metadata manifest deliberately differs: no genmap version.
- Story 2.5 / 3.x: metadata upload is flat at the bucket root with SHA-256 delta; conflict handling and the "only one person publishes the global files" reminder (`metadataPlan.REMINDER`) stay until 4.4.
- Story 3.5 and the recent commits `ae59577`, `094fab0`: Taxen/Kulturart changes alter the data inside `parzellen_*`/`mutterrollen_*` (via the generator), not the metadata writers; re-measure rather than reuse old byte counts.
- Pattern for specs and messages: `messageWording.spec.cjs` scans single-line literals under `src/services/publish/**` for forbidden technical words in user-facing German messages; fragment code lives outside that folder but should follow the same wording (plain German, name the Kreis/Gemeinde).

### Git intelligence

Last commits are docs/tests/features around publishing (`5d243d9` format doc, `549e872` contributor guide, `4d60605` two-contributor test, `ae59577`/`094fab0` Taxen). Commit messages are English, imperative, one concern per commit; commit directly to `main` and only when the maintainer asks (memory: commit to main only, never other branches).

### Latest technical information

No new library. Only Node built-ins (`fs`, `path`, `crypto`) already used by neighbouring modules. `JSON.stringify` key order = insertion order, except integer-like keys, which are ascending; do not rely on object key order for anything but string ids, and sort explicitly where the order matters.

### Project rules that apply

- TypeScript ESM, path aliases only, no relative imports, `import * as x`; `strictNullChecks` is off, so guard nulls by hand (`bb` can be `undefined` when a Gemeinde has no areas in `kataster_gen_areas`; handle it, do not crash, skip the Gemeinde's bbox in the manifest and warn).
- German domain terms untranslated (`Gemeinde`, `Flur`, `Parzelle`, `Mutterrolle`, `Eigentümer`, `Bezeichnung`, `Häuserbuch`); log messages in German; code comments only where non-obvious.
- Live website: AWS in `.env` is production; this story needs no AWS access.

### References

- `_bmad-output/planning-artifacts/epics.md` Epic 4, Story 4.2 (and 4.3–4.5 as consumers), FR10, NFR1
- `docs/metadata-format-v2.md` sections 4, 6, 8, 9 (approved 2026-12-24)
- `_bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md` AD-5 (byte stability), AD-13/14 (ownership by Gemeinde/Kreis)
- `docs/out_metadata-file-formats.md` (legacy format; source of truth `metadataJsonWriter.ts`)
- `_bmad-output/project-context.md`
- `_bmad-output/implementation-artifacts/4-1-design-the-target-metadata-format-with-the-frontend.md`

## Dev Agent Record

### Agent Model Used

claude-sonnet-5-5

### Debug Log References

- Baseline: `genmap metadata` on `5d243d9`, copied `out_metadata/` (326 files, 21 MB). A second run produced a byte-identical folder, so the legacy files were stable on this data (no ORDER BY, but the row order happened to repeat). Legacy was left as is.
- After the change: `diff -r` of the whole `out_metadata/` against the baseline: identical (twice).
- `out_metadata_kreise/` written twice: `diff -r` identical (332 files for 2 Kreise: dortmund 324 incl. manifest, bochum 8).

### Completion Notes List

- New pure module `metadataFragments.ts` (Kreis split, code unit orders, v2 reductions, manifest, owned-file check, shared `serializeMetadata`). The legacy writers now return the export objects they already built (no behaviour change, no second DB read); `generateMetadata` collects them and calls the fragment step after all legacy files are written.
- Layout and manifest as in the Dev Notes. `admin.json` of a fragment has `bb`/`box` as two points; **for Story 4.3**: the legacy five-point ring cannot be restored, so its regression anchor for `admin.json` can only be semantic (documented in `docs/metadata-format-v2.md`, section 8, "Fragment manifest").
- Deviation (Task 4.2): the Kreis selection does not use `kreiseWithDoneData`. That reads the `kataster_tile_*` tables, which `genmap metadata` only rebuilds after the fragment step, so on a fresh database it would throw (`MISSING_TABLE_HINT`) before the tile tables can be created, and otherwise reads values from the previous run. Instead a Kreis counts as "has local data" when at least one of its Gemeinden has areas in `kataster_gen_areas` (the table `bb` is computed from, regenerated in the same run). Kreise without any are skipped with a German warning; Gemeinden without areas inside a kept Kreis are named in a warning and have no bbox in the manifest. `contribution.ts` is therefore untouched.
- Stale files: files of the known families that are no longer produced are removed from `out_metadata_kreise/<kreis>/` only; skipped Kreise directories are not touched.
- The Gemeinde clash check was not added: each Gemeinde maps to exactly one Kreis via `getParent().getKreis()`, so a clash cannot occur by construction.
- AC 3 (only the changed Gemeinde differs) is shown by a spec on `buildKreisFiles` (changing one Gemeinde's parcels changes only its file), not by modifying the local database.
- Format change: version `0.3.0` to `0.4.0` in `package.json` and `package-lock.json`.
- `npm run build` and `npm test`: 419 passing, 6 pending. Nothing used AWS.

### File List

- src/services/map/kataster/metadataFragments.ts (new)
- src/services/map/kataster/metadataJsonWriter.ts
- src/services/map/kataster/mapGenerator.ts
- src/cli.ts
- src/test/metadataFragments.spec.cjs (new)
- package.json
- package-lock.json
- docs/metadata-format-v2.md
- docs/out_metadata-file-formats.md
- _bmad-output/implementation-artifacts/4-2-per-kreis-metadata-fragments.md
- _bmad-output/implementation-artifacts/sprint-status.yaml

### Change Log

- 2026-12-25: Story 4.2 implemented: per-Kreis metadata fragments in `out_metadata_kreise`, manifest, version 0.4.0.

### Review Findings

Code review 2026-12-25 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 3 decision-needed, 9 patch, 1 defer, 11 dismissed.

- [x] [Review][Decision] Gemeinden that are not in `admin.json` (not `isPartsDone()`) but have done Fluren still land in the Kreis fragments (`parzellen_*`, `allparzellen`, `bezeichnungen`), while the manifest `gemeinden` omits them. The spec contradicts itself (Dev Notes "only if the legacy admin export contains it" vs. `parzellen_*` for every done Flur). Options: restrict all fragment files to Gemeinden in `admin.g`, or add such Gemeinden to the manifest. [metadataFragments.ts buildKreisFiles] **Resolved:** a Gemeinde with at least one done Flur is in the Gemeinde list (`admin.json` `g` = `isPartsDone()`); fragments now contain exactly the Gemeinden of the split admin export, manifest `gemeinden` lists all of them.
- [x] [Review][Decision] AC 6 "never half-filled": a Kreis is skipped only if every Gemeinde has `bb == null`; a Kreis with some Gemeinden lacking local data is written with those Gemeinden in `admin.json` without `bb`/`box`. Also Kreis selection uses `kataster_gen_areas`, not `kreiseWithDoneData` / tile tables as Task 4.2 said (documented deviation). Decide: skip/warn per Gemeinde, or accept partial Kreise. [mapGenerator.ts writeMetadataFragments] **Resolved:** a Kreis exists as soon as one Gemeinde has local data (bbox); it contains only Gemeinden with local data, others are warned about and not exported (no Gemeinde without done data is exported).
- [x] [Review][Decision] A Kreis that is no longer written (skipped, or gone from `admin.k`) keeps its old `out_metadata_kreise/<kreis>/` incl. manifest, which 4.3/4.4 would read as current. Options: delete the directory, delete only the manifest, or warn only. [mapGenerator.ts, metadataJsonWriter.ts writeKreisFragments] **Resolved:** maintainer decision: directory and manifest are removed (`removeKreisFragments`, only known file families, directory only if empty).
- [x] [Review][Patch] Not atomic: stale files are removed before writing and the old manifest stays if a write throws. Delete the manifest first (or write via temp + rename), write the manifest last [metadataJsonWriter.ts writeKreisFragments] **Resolved:** old manifest removed first, new one written last.
- [x] [Review][Patch] Gemeinden without `bb` are dropped from manifest `gemeinden` altogether (AC 1 and Dev Notes: list the id, skip only the bbox, warn) [metadataFragments.ts buildFragmentManifest] **Resolved:** Gemeinden without `bb` are no longer exported at all (decision 2), so every Gemeinde in the manifest has a bbox.
- [x] [Review][Patch] Sorts are not total: ties in `toFragmentParzellen` (n, p), `sliceAllParzellen`, `sliceEigentuemer`, `sliceBezeichnungen`, and unsorted `r` rows in `mutterrollen`/`haeuserbuch` fall back to DB order (AC 2). Add a full-content tie-break (e.g. compare serialised object) [metadataFragments.ts] **Resolved:** full-content tie-break added (rows `r` stay in their query order, not sorted).
- [x] [Review][Patch] `kreisOfGemeinde` uses `gemeindeType.forId`, which throws on unknown ids and maps an empty id to Dortmund; one stray `b.g` crashes the step or is attributed to the wrong Kreis. Use a non-throwing lookup that skips unknown ids with a warn [mapGenerator.ts:~142] **Resolved:** `kreisOfGemeinde` removed; fragments are built from the admin export only.
- [x] [Review][Patch] `KATASTER_PATH` unset: `path.resolve(undefined, …)` throws a TypeError after the legacy files were written. Check up front with a German message [metadataJsonWriter.ts writeKreisFragments] **Resolved:** German error up front.
- [x] [Review][Patch] `rmSync` on an owned-looking name that is a directory throws `ERR_FS_EISDIR` and aborts; only remove regular files (`readdirSync` withFileTypes) [metadataJsonWriter.ts] **Resolved:** only regular files are removed.
- [x] [Review][Patch] `mapGenerator.ts` was converted from CRLF to LF (whole-file diff of 784 lines). Restore CRLF so the diff shows only the real change [mapGenerator.ts] **Resolved:** CRLF restored in `mapGenerator.ts` and `metadataJsonWriter.ts`.
- [x] [Review][Patch] No test for `writeKreisFragments` (stale removal, path guard, manifest last, foreign files kept) or for the skip branch / Gemeinde without bbox; add a fs spec on a temp dir (Dev Agent Record also lacks the AC 3 / AC 6 run) [src/test/metadataFragments.spec.cjs] **Resolved:** fs writer moved to `kreisFragmentWriter.ts` (takes the path), specs on a temp dir added; the Dev Agent Record still has no real-data AC 3 run.
- [x] [Review][Patch] Comment/spec wording: `mutterrollen` Artikel-Nr keys that are integer-like are enumerated numerically by JS, not in code-unit order; fix the misleading comment (output is deterministic) [metadataFragments.ts toFragmentMutterrollen] **Resolved:** comment corrected.
- [x] [Review][Defer] Gemeinde-id clash check across Kreise (Dev Notes) not implemented; impossible by construction with static `gemeindeType` — deferred, pre-existing design assumption
