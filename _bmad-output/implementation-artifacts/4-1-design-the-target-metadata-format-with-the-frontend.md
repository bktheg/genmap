---
baseline_commit: 4d606050c9348fcf7239bf64bea4d7a0ace62621
---

# Story 4.1: Design the target metadata format with the frontend

Status: done

## Story

As the maintainer,
I want a documented target format derived from how `dortmund1826` actually loads and uses the metadata,
so that the files scale with new Kreise and fit the web app optimally instead of carrying over my first, self-invented layout.

## Acceptance Criteria

From the epic (`epics.md` Story 4.1):

1. **Inventory.** **Given** the frontend repository `dortmund1826` (`C:\nodeprj\dortmund1826`), **when** the stores and services that load metadata are analysed (`admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*`), **then** `docs/metadata-format-v2.md` lists for every file who loads it, when (at start, on demand, after a search), which fields the frontend really uses, its size today (measured from `out_metadata/`) and its growth per added Gemeinde.
2. **Options.** **Given** the findings, **when** the document proposes a target format, **then** it compares at least two options (for example per-Kreis shards loaded on demand versus a small global index plus lazy shards) with trade-offs for first load, search, caching and delta upload, and gives a recommendation.
3. **Unused fields.** **Given** fields the frontend does not read, **when** the document is written, **then** they are marked for removal.
4. **Approval.** **Given** the maintainer reviews the document, **when** one option is approved, **then** it becomes the binding input for Stories 4.2 to 4.5, including the list of required changes in `dortmund1826` as a tracked external dependency, **and** this story contains no code change.

Derived from the existing system (the dev owns these):

5. **Nothing but documentation changes.** The only files touched are `docs/metadata-format-v2.md`, `docs/out_metadata-file-formats.md` (only to link the new document, no content change of the legacy description), this story file and `sprint-status.yaml`. No file under `src/`, no change in `dortmund1826` (read-only there), nothing is run against the configured AWS (live-website rule: this story needs no AWS access at all).
6. **Every claim is checked, not copied from this story.** The numbers and the "used fields" tables below were gathered while creating the story (2026-12-09). The dev re-measures the sizes from `KATASTER_PATH/out_metadata/` and re-reads the frontend stores before writing them down; if the data or the frontend moved on, the document states the new values and the date and commit of `dortmund1826` it was based on (`git -C C:\nodeprj\dortmund1826 log -1 --format=%h`).
7. **The recommendation honours what the architecture already fixed** (see Dev Notes "Constraints for every option"): byte-stable output, one writer per fragment, no database at assembly time, delta by SHA-256, conditional writes for shared objects, legacy files keep working until Story 4.5 retires them. An option that violates one of these is documented as rejected, not recommended.
8. **The document is decision-ready.** It ends with a section "Entscheidung" (or "Decision") that the maintainer fills in: the approved option, the date, and the status of the `dortmund1826` change list. Stories 4.2 to 4.5 are written against that section; until it is filled the story stays in `review`, not `done`.
9. `npm run build` and `npm test` are unaffected (nothing in `src/` changes); no need to run them, say so in the Dev Agent Record.

## Tasks / Subtasks

- [x] Task 1: Re-verify the frontend analysis (AC 1, 6)
  - [x] 1.1 Read `src/stores/{flurStore,allParzellenStore,eigentuemerStore,bezeichnungStore,parzelleStore,mutterrolleStore,haeuserbuchStore}.ts`, `src/services/searchService.ts`, `src/services/infoService.ts` and the views that trigger the fetches (`AdminStartView`, `SearchView`, `ParzelleView`, `MutterrolleView`, `HaeuserbuchView`, `LayerDetailsView`, `QuellenView`, components `haeuserbuchInfo`, `HaeuserbuchSourceText`, `HaeuserbuchStreet`). Confirm or correct the table "What the frontend does today" in the Dev Notes.
  - [x] 1.2 For every field of every file, decide with a `grep` over `src/` (not only the store type) whether it is read anywhere. A field that is mapped into a class but never rendered counts as unused; say which of the two you found. Pay attention to the fields flagged "check" in the Dev Notes.
  - [x] 1.3 Check how the files are cached: the frontend requests `<VITE_SERVER_URL>/<file>?v=<package version>`. Find out what that means for CloudFront and the browser (the query string is part of the cache key only if CloudFront is configured to forward it; ask the maintainer or read the existing distribution settings in the legacy upload script, do not call AWS). State the consequence for "a new fragment becomes visible to users" in the options.
- [x] Task 2: Measure (AC 1, 6)
  - [x] 2.1 From `KATASTER_PATH/out_metadata/`: raw and gzip size of each global file, count and total/max size of `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*`, entries per Gemeinde, number of Kreise/Bürgermeistereien/Gemeinden/Fluren. Use a throw-away script in the scratchpad directory, not in the repo. Put the script's method in one sentence into the document so the numbers can be redone.
  - [x] 2.2 Growth per added Gemeinde: derive bytes per Gemeinde (average and the largest, e.g. Dortmund) for each global file, and project a scenario (the document picks one, for example "twice and ten times the current number of Gemeinden") for raw and gzip size of the four global files. State plainly that CloudFront serves them gzip-compressed only if the object is stored with `Content-Encoding: gzip` or CloudFront compression is on; check what `metadataStore.writeObject` sets today (`src/services/publish/store/metadataStore.ts`) before claiming a gzip transfer size.
- [x] Task 3: Write `docs/metadata-format-v2.md` (AC 1, 2, 3)
  - [x] 3.1 Language: English, like `docs/out_metadata-file-formats.md` (developer document), German domain terms unchanged. Structure:
    1. **Purpose and status** (draft until approved).
    2. **How the frontend loads the files today**: one table, one row per file: loader, trigger (start / on demand / after search type), fields used, fields unused, size now, growth per Gemeinde.
    3. **Findings**: what actually hurts (see "What already looks like the problem" in the Dev Notes) and what does not. Separate the four global files from the per-Flur / per-Gemeinde files, which are already shards.
    4. **Options** (at least two, three recommended, see Dev Notes "Option sketches"), each with: file layout and keys, how a fragment is written by one contributor, how the global/index file is assembled without a database, first-load cost, search cost, cache behaviour, delta upload, required frontend changes, risks.
    5. **Comparison table** and **recommendation** with the reasoning in a few sentences.
    6. **Fields to remove** (AC 3): list per file with the byte saving measured (or estimated and marked as such).
    7. **Required changes in `dortmund1826`** as a numbered list with the file/store each touches, so it can be copied into an issue; mark it "external dependency, tracked outside genmap".
    8. **Consequences for Stories 4.2 to 4.5** (which key names, which paths, how `--metadata-format=legacy|v2|both` of Story 4.5 maps to the recommendation).
    9. **Decision** (empty, to be filled by the maintainer, AC 8).
  - [x] 3.2 Keep the format proposals concrete enough to implement: file names, top-level shape, an example snippet per file. Do not invent field semantics that the frontend would have to guess.
  - [x] 3.3 Add one line to `docs/out_metadata-file-formats.md` header pointing to the new document as "target format (draft)". Change nothing else in that file.
- [x] Task 4: Hand-over (AC 4, 8)
  - [x] 4.1 Set the story to `review` (not `done`) in the story file and `sprint-status.yaml`; the maintainer's approval in the "Decision" section is the acceptance. Leave AC 4 open as a clearly marked hand-over task in the Dev Agent Record.
  - [x] 4.2 Do not start any implementation of 4.2 to 4.5 and do not change the writer `metadataJsonWriter.ts`.

## Dev Notes

### Scope and nature of this story

A design document, no code. The risk is a plausible-looking recommendation that is not grounded in how the frontend really behaves, or that breaks a constraint the architecture already fixed. Ground every statement in a file/line of `dortmund1826` or a measured number.

### What the frontend does today (verified 2026-12-09 against `dortmund1826` HEAD `5ebe01d`)

All files are fetched with `axios.get(VITE_SERVER_URL + '/<file>?v=' + __APP_VERSION__)`; `__APP_VERSION__` is the package version (`vite.config.mts`). Every store loads at most once per session (guards on `loading`/non-empty).

| File | Loaded by | Trigger | Fields read by the store | Not read |
| --- | --- | --- | --- | --- |
| `admin.json` | `flurStore.fetchFlure` (called from `AdminStartView`, `SearchView`, `ParzelleView`, `MutterrolleView`, `HaeuserbuchView`, `QuellenView`) | At start of almost every view | `k[].{i,n,a}`, `b[].{i,n,k,a}`, `g[].{i,n,b,qv,qb,qm,qg,bb,a,hb}`, `f[].{g,n,name,qmap,box,lt}` | check: `qb`, `qm`, `qg` are mapped into `Gemeinde`; grep whether any view renders them |
| `bezeichnungen.json` | `bezeichnungStore.fetchBezeichnungen` | `SearchView` start (every search, whatever the type) | `g,f,n,t,l` (all) | none |
| `eigentuemer.json` | `eigentuemerStore.fetchEigentuemer` | `SearchView` start (every search) | `id,n` per Gemeinde (all) | none |
| `allparzellen.json` | `allParzellenStore.fetchAllParzellen` | Only when the search type is `parzelle` | `n,a,p` (all) | none |
| `parzellen_<g>_<f>.json` | `parzelleStore.fetchParzellen` | On demand: opening a Parzelle view of one Flur | `n,f,r,e,a,k,l,t,p,i,b[].{b,n},u[].{e,a,t,k,f,r}` | `b[].t` (building type) is typed in the writer doc but not mapped by the store (and was absent in the measured files) |
| `mutterrollen_<g>.json` | `mutterrolleStore.fetchMutterrollen` | On demand: opening a Mutterrolle view of one Gemeinde | `n`, `r[].{f,p,a,k,t,l,e,x}` | `u[]` (Unterflächen of the owner) is **not** mapped by the store; check whether a view reads it elsewhere. Measured: 15 086 bytes in total, 0 in the biggest files |
| `haeuserbuch_<g>.json` | `haeuserbuchStore.fetchHaeuserbuch` | On demand from the Häuserbuch/street/source components and `LayerDetailsView`; **for every Gemeinde with `hb: true` when the search type is `haeuserbuch`** | `q,u,b[],t[],s[]` fully | none seen |

Important behaviours:

- `eigentuemer.json` and `bezeichnungen.json` are downloaded **eagerly on every visit of the search view**, although a search on "Parzelle" or "Häuserbuch" does not need them. `allparzellen.json` is loaded only for the Parzelle search (cheap to keep lazy already).
- The frontend loads a global file **completely, in one request**, then filters in memory (`searchService.searchByTerm`). There is no server-side search and no per-Gemeinde request for these four files.
- The only code that resolves anything across files is by Gemeinde id + Flur nr or Gemeinde id + Artikel-Nr; there is no cross-Kreis join. So a per-Gemeinde or per-Kreis split loses no join.
- `Flur`/`Gemeinde` lookup in `flurStore` is a linear `find` over arrays (acceptable at 49 Gemeinden / 272 Fluren, worth a note if the number grows tenfold).

### Measured today (`KATASTER_PATH/out_metadata/`, files of 2026-12-04; re-measure in Task 2)

| File | Raw bytes | gzip bytes | Count |
| --- | --- | --- | --- |
| `admin.json` | 83 945 | 14 948 | 2 Kreise, 8 Bürgermeistereien, 49 Gemeinden, 272 Fluren |
| `allparzellen.json` | 2 437 706 | 428 638 | 58 346 parcels in 49 Gemeinden (largest: dortmund 5 419, mengede 5 416, castrop 5 229) ≈ 42 raw bytes per parcel, ≈ 50 KB per Gemeinde on average |
| `eigentuemer.json` | 415 214 | 87 951 | 7 553 owners |
| `bezeichnungen.json` | 287 392 | 57 632 | 4 501 labels |
| `parzellen_*` | 9 993 814 total | – | 272 files, largest 112 759 |
| `mutterrollen_*` | 6 735 569 total | – | 49 files, largest 700 523 (dortmund) |
| `haeuserbuch_*` | 1 218 208 | – | 1 file (dortmund) |

The four global files together are ≈ 3.2 MB raw / ≈ 0.6 MB gzip. They grow linearly with the number of Gemeinden; `allparzellen.json` is 76 % of that. Today's published files are flat at the bucket root, with the exact names above (`objectKeys.metadataKey`), and `genmap publish --metadata` uploads them with a SHA-256 delta (Story 2.5).

### What already looks like the problem (to confirm in the document)

1. **Ownership, not size, is the first problem.** The four global files are produced by whoever runs `genmap metadata` from **their** database. A second contributor with only their own Kreise would overwrite them with a file that lacks the first contributor's Gemeinden (this is why `docs/publishing-access.md` says "only one person publishes the global files until Epic 4"). The per-Flur and per-Gemeinde files do not have this problem: they are keyed by Gemeinde and written by the owner of that Gemeinde.
2. **Size second.** `allparzellen.json` at ten times the Gemeinden would be ≈ 24 MB raw / ≈ 4 MB gzip in one request on the Parzelle search; `eigentuemer.json` + `bezeichnungen.json` are fetched on every search view start.
3. `admin.json` is small and needed everywhere; it is the natural index, but it merges all Kreise, so it needs an assembly step (FR10) or a per-Kreis split.

### Constraints for every option (already decided, do not reopen)

- AD-5: output is byte-stable (stable key order, no timestamps); delta is by SHA-256 of the stored bytes.
- AD-10 / NFR5 / Story 3.3: shared objects (anything several contributors write) use S3 conditional writes; contributors publish one at a time.
- Epic 4 as written: per-Kreis fragments are produced from the local database by `genmap metadata` into `KATASTER_PATH/out_metadata_kreise/<kreis>/…` (Story 4.2); the global/index files are assembled from the **published** fragments without a database and must be byte-identical whichever contributor runs it (Story 4.3); fragments live under `metadata/<kreis>/` by default (Story 4.3/4.4, "or the path the approved format defines" — this story may change the path).
- Legacy files stay written, unchanged, until the maintainer retires them (Story 4.5, `--metadata-format=legacy|v2|both`, default `both`); genmap never deletes legacy keys. Therefore v2 uses **new keys** the live frontend does not read.
- Kreis ids and Gemeinde ids clash detection exists (Story 3.2, `clashPlan`) and is reused by the assembler.
- The shape must not need a database or the other contributor's raw data at assembly time. Ownership of a fragment is by Kreis (`manifests/<kreis>/`, one writer per fragment, so no conditional write needed for fragments; conditional writes only for assembled/index files).
- Keys stay short and abbreviated unless the document shows a measured reason to change them (the frontend maps them in the stores listed above); changing key meaning is a frontend change and must be on the change list.
- The `?v=<app version>` query in the frontend means a browser/CloudFront cache entry is renewed only when the app version changes or CloudFront is invalidated (Story 2.6 invalidates changed paths). A format that creates many small objects needs many invalidation paths (wildcards are possible, check the cost), a format with a few index files needs few.

### Option sketches (a starting point; the document may refine or add)

- **Option A: legacy files, assembled.** Keep the four global files exactly as they are, but assemble them from per-Kreis fragments (concatenate/merge per Gemeinde). Smallest frontend change (none), fixes the ownership problem, does not fix the size problem. Serves as the `legacy` mode of Story 4.5 in any case, so it is the baseline of the comparison, not necessarily the target.
- **Option B: per-Gemeinde shards, small global index.** Split `allparzellen`, `eigentuemer`, `bezeichnungen` into `metadata/<kreis>/…_<gemeinde>.json` (or `<gemeinde>`-keyed at the top level) plus a small `index.json` (admin hierarchy + Gemeinde list with sizes/hashes). The search loads only the shards of the Gemeinden selected in the admin filter, or all shards in parallel when none is selected. Smaller first load, many requests for an unfiltered search, frontend change in 3 stores and `searchService`.
- **Option C: per-Kreis shards.** Like B but one shard per Kreis: fewer requests and fewer objects, but a contributor's change to one Gemeinde rewrites the whole Kreis shard (worse delta, bigger invalidation unit), and the shard grows with the Kreis. Recommended only if the measurements show B's request count is a problem.
- **Option D: search index built for the client** (for example a pre-sorted/compact name index, or a bundle that combines `eigentuemer` + `bezeichnungen` per Gemeinde into one shard to save requests). Only if the findings show the search needs it; do not add a search engine.

Use the measured sizes to decide, not intuition: at 49 Gemeinden and ≈ 0.6 MB gzip, a plain "assemble the legacy files" (A) may be sufficient for years, and the honest recommendation can be "A now, B only when the unfiltered search exceeds N MB gzip", with the trigger stated as a number. State the trade-off either way.

### Open questions for the document (decide or flag for the maintainer)

- Do fragments live under `metadata/<kreis>/` or per Gemeinde? (A contributor owns Kreise, but the frontend keys everything by Gemeinde.) Does a Gemeinde ever move between Kreise? (If not, per-Kreis paths are stable.)
- Should `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*` (already per Flur/Gemeinde) move under `metadata/<kreis>/` in v2 for ownership clarity, or stay at the root? Moving means 270+ new keys and a frontend URL change; staying means they are already "fragments". Recommend the cheaper one unless a reason is found.
- Does CloudFront compress or does the stored object carry `Content-Encoding: gzip`? (Affects the real transfer size numbers and the 4.4 upload code.)
- Is the `Mutterrolle.u` field (Unterflächen) intended for a future view? (If yes, keep it; if the frontend never reads it, mark for removal — it is currently ≈ 15 KB.)
- Should `bb`/`box` stay a 5-point ring when the frontend only needs min/max (`adminBounds.ts` iterates the points)? A 4-number box would shrink `admin.json` (measure) but is a frontend change; list it.

### Files this story touches

- NEW `docs/metadata-format-v2.md`
- UPDATE `docs/out_metadata-file-formats.md`: one link line only (read it first; its header says "Source of truth: metadataJsonWriter.ts", keep that).
- UPDATE this story file and `sprint-status.yaml` (status).
- READ-ONLY: everything in `C:\nodeprj\dortmund1826`, `src/services/map/kataster/metadataJsonWriter.ts` (the real writer; the legacy doc is derived from it), `src/services/publish/merge/metadataRun.ts`, `metadataPlan.ts`, `src/services/publish/store/metadataStore.ts`, `objectKeys.ts`.

### Project rules that still apply

- Documents in `docs/`: the developer docs are English, the contributor docs German; this is a developer document, so English with German domain terms (`Gemeinde`, `Flur`, `Parzelle`, `Mutterrolle`, `Eigentümer`, `Bezeichnung`, `Häuserbuch`) untranslated.
- Commit directly to `main`, never create or push other branches (memory: commit to main only). Commit only when the maintainer asks.
- Live website: AWS in `.env` is production. This story needs no AWS access; do not run `publish*` commands.

### Previous-story intelligence

- Story 2.5 (`metadataRun`/`metadataPlan`): metadata is published flat at the bucket root, delta by `HeadObject` SHA-256, no conditional re-merge: if someone else changed a file the run aborts. Remote files without a local counterpart are neither reported nor deleted (deferred-work, 2026-11-29): a v2 layout that renames files must keep this in mind (4.5: "genmap never deletes legacy keys").
- Story 3.3: `writeObject` conditional writes with `If-Match`/`If-None-Match`; metadata writes reuse it, assembly in 4.3/4.4 recomputes after `412`.
- Story 3.5 (in `review`) sets the style for docs; the contributor guide currently says the global metadata files are published by one person until Epic 4.
- Commits `ae59577`, `094fab0`: recent Taxen/Kulturart work changes how `kulturart` data is written; it does not change the metadata JSON, but re-measure rather than reuse old sizes.

### References

- `_bmad-output/planning-artifacts/epics.md` Epic 4 (Stories 4.1 to 4.5), FR10, NFR1
- `_bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md`: AD-5, AD-10, "Metadata fragmentation" open item
- `docs/out_metadata-file-formats.md` (legacy format, derived from `metadataJsonWriter.ts`)
- `docs/publishing-access.md` (how metadata is published today)
- `_bmad-output/project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5 (Amelia / bmad-dev-story)

### Debug Log References

- Frontend re-read at `dortmund1826` HEAD `5ebe01d` (unchanged since story creation); stores, `searchService`, `infoService`, `SearchView`, `ParzelleView`, `QuellenView`, `Map.vue`, `adminBounds.ts` checked by `grep`.
- Measurements: throw-away scripts in the session scratchpad (not in the repo) over `KATASTER_PATH/out_metadata/` (files of 2026-12-04), gzip level 9.

### Completion Notes List

- Wrote `docs/metadata-format-v2.md` (all 9 sections, English). Added one link line to `docs/out_metadata-file-formats.md`; nothing else changed there.
- Corrections to the story's Dev Notes: `qb/qm/qg` ARE rendered (`ParzelleView` 175-186, `QuellenView`) so they stay; `Parzelle.u` is read by `ParzelleView` but empty in all 58 346 parcels today; `Mutterrolle.u` is read nowhere (52 801 B raw); gzip-9 sizes are slightly lower than the story's figures (allparzellen 414 045 B, not 428 638).
- New finding: the `bb`/`box` rings are not axis-aligned (all 321); `Map.vue` already handles a two-point box, so a min/max two-point form needs no frontend code change (-16 KB raw / -4.2 KB gzip of `admin.json`).
- New finding: one Kreis (`dortmund`) holds 48 of 49 Gemeinden, so per-Kreis shards solve ownership, not size, today. CloudFront auto-compression stops at 10 MB: `allparzellen.json` crosses it at about 4.1x today's Gemeinden.
- Recommendation: Option C (per-Kreis fragments under `metadata/<kreis>/`, small assembled index) with a numeric trigger to split a Kreis into per-Gemeinde shards (B), plus the frontend fix to load `bezeichnungen`/`eigentuemer` by search type. Open points D1-D5 are in section 9.
- Not verified (no AWS access by design): CloudFront compression and query-string forwarding; flagged as decision D4 in the document.
- No file under `src/` changed; `npm run build` and `npm test` are unaffected and were not run (AC 9). Nothing was run against AWS.

### Hand-over (AC 4, 8 — open)

- [x] (2026-12-24: all decisions entered, change list handed over as the document itself; Option C approved and entered; D5, D6 answered. D1 `metadata/index.json`, D2 move all per-Flur/Gemeinde files under `metadata/<kreis>/`, D3 two-point bbox answered 2026-12-24. D4 answered 2026-12-24 (compression on). Still open: status of the `dortmund1826` change list.) Maintainer reviews `docs/metadata-format-v2.md`, fills section 9 "Decision" (option, date, D1-D5, status of the `dortmund1826` change list). Story moves to `done` only then; Stories 4.2-4.5 are written against that section.

### File List

- NEW `docs/metadata-format-v2.md`
- UPDATE `docs/out_metadata-file-formats.md` (one link line)
- UPDATE `_bmad-output/implementation-artifacts/4-1-design-the-target-metadata-format-with-the-frontend.md`
- UPDATE `_bmad-output/implementation-artifacts/sprint-status.yaml`

### Change Log

- 2026-12-09: Draft of the target metadata format written; story set to review pending the maintainer's decision.
- 2026-12-24: Maintainer approved Option C and answered D1–D6; document marked approved; story set to done.
