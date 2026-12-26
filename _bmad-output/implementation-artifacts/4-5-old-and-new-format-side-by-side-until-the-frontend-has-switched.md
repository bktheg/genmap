---
baseline_commit: 360955a3d5ecf9d5fd6907417826c20931940f70
---

# Story 4.5: Old and new format side by side until the frontend has switched

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As the maintainer,
I want the legacy and the new metadata format published in parallel,
so that the live website keeps working while `dortmund1826` is adapted.

## Read first: this story writes the files the live website reads

Until now `publish <kreise>` wrote only under `metadata/` (nothing live reads it). After this story a plain `publish <kreise>` **overwrites the root files of the live site** (`admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*`), and those objects have no backup today. Three hazards follow, each covered by an AC:

1. A Kreis without published fragments would silently vanish from the global files (AC 6).
2. The assembled `admin.json` of Story 4.3 is ordered by id. The live frontend does not sort: the search filter tree (`SearchView.vue` `calcFilterOptions`, ~line 147) is built in file order, so Gemeinden and Bürgermeistereien would appear scrambled (AC 4).
3. A wrong file is live within seconds (AC 7).

**No run against the production store during development.** Test against the local test store (`S3_ENDPOINT`). The first production upload is a separate step that needs the maintainer's explicit confirmation.

## Acceptance Criteria

1. **Option.** `genmap publish <kreise> [--metadata-format=legacy|v2|both]`; without it the format is `both`. It is rejected (German message) without Kreise or with any other value or when given twice.
2. **Fragments always.** In every format the fragments of the requested Kreise are uploaded to `metadata/<kreis>/` as in Story 4.4. Without this another contributor would assemble the global files from a stale state of my Kreis and undo my changes. The format only selects what is **derived** from the fragments:
   - `v2`: `metadata/index.json`. No root key is written or invalidated.
   - `legacy`: the root files. `metadata/index.json` is not written.
   - `both`: both.
3. **Legacy files from the fragments.** For `legacy`/`both`: the four global files are `metadataAssemble.assemble(fragments, 'legacy')` over the requested Kreise (local, verified) and all other published Kreise; the per-Gemeinde files `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*` of the requested Kreise are the fragment bytes under their root names. Old keys, `Content-Type: application/json`, `Cache-Control: no-cache`, `x-amz-meta-sha256`, written only if the SHA-256 differs.
4. **Live order kept.** The assembled legacy `admin.json` has the order of today's writer (`metadataJsonWriter.ts`): `k` by name; `b` by Kreis, then name; `g` by Kreis name, Bürgermeisterei name, name; `f` by Kreis name, Bürgermeisterei name, Gemeinde name, Flur nr. The comparison is machine independent (no `localeCompare`, no `Intl`): lower case, `ä/ö/ü` → `a/o/u`, `ß` → `ss`, then code unit order, ties by id. `metadata/index.json` keeps its id order (its bytes must not change).
5. **Shared files are written conditionally.** The four global files and the index: each attempt reads all their ETags **before** reading the other Kreise, assembles, writes only differing files, and after a `'conflict'` starts over, at most 3 attempts. Order of writes: fragments → per-Gemeinde root files → `allparzellen`, `eigentuemer`, `bezeichnungen` → `admin.json` → index. A conflict on a per-Gemeinde root file (one writer) aborts, no retry.
6. **Nothing disappears from the live site unnoticed.** Before writing global files, the live root `admin.json` is read. If it holds a Gemeinde or a (Gemeinde, Flur) that the assembled one lacks, they are listed in German (with the likely cause: fragments of that Kreis not published yet) and a separate question with default "Nein" is asked. `--yes` does **not** answer it; without a terminal the global files are not written. If the live file cannot be read or parsed, the global files are not written. If it does not exist, there is nothing to protect. Another Kreis' unverifiable fragment or an id clash: global files and index are not written, exit code 1 (as for the index in 4.4).
7. **Backup before overwrite.** Every existing root file that a run is about to overwrite is first saved, unchanged, to `KATASTER_PATH/out_backup_metadata/<run>/<name>` (run name as in `out_backup`). If the backup fails, the file is not overwritten. The run prints the folder. Not under `out_backup/` (that folder belongs to `publish-restore`).
8. **Dry run and confirmation.** `--dry-run` shows fragments and index as today, the four global files (neu/geändert/unverändert), per-Gemeinde file counts per family (names: 20 per group, all with `--verbose`), the result of the check of AC 6, and the paths that would be refreshed; it writes nothing, also no backup. The metadata question of a real run says clearly that files the live website reads now get overwritten (when `legacy`/`both` and something would change there).
9. **`--metadata` becomes the fallback.** `publish --metadata` (without Kreise) keeps uploading `out_metadata/` flat, gets the check of AC 6 and the backup of AC 7 for the files it overwrites, and no longer prints the single-person reminder (moved here from Story 4.4). Together with Kreise it is rejected: the old-format files are now written by `publish <kreise>` itself, and two sources must not write the same keys in one run.
10. **Invalidation and website check.** Written root paths join the one invalidation request (the existing `/parzellen_*` etc. wildcards apply). After writing `admin.json` the public `<SERVER_URL>/admin.json` is fetched: not 200 or not JSON with `k,b,g,f` is an error, old content a warning. Not with `S3_ENDPOINT`.
11. **Restricted users can do it.** The generated policy lets `s3:ListBucket` also list the root prefixes `admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*`. `publish-check --kreis` probes listing and writing for the old-format files without changing anything.
12. **Migration documented.** `docs/` explains how to switch the frontend, how to check it, how to turn `legacy` off later, and how to restore the old files. **genmap never deletes legacy keys** (nor any other metadata key).
13. **Version** `0.5.0` → `0.6.0` in `package.json` and `package-lock.json` (the content of the root files changes: two-point `bb`/`box`, dropped fields).
14. **Policy rolled out with the agent's help.** As in 4.4 AC 13: after AC 11 the agent generates the new policy for the colleague's Kreis(e) and guides the maintainer through replacing it in the AWS console, before the colleague updates genmap. The agent changes nothing in AWS. Done only when the maintainer confirms or explicitly defers it (record date).
15. **Quality gate.** `npm run create` passes; new logic has specs; nothing touches the production bucket.

## Tasks / Subtasks

- [x] Task 1: Read before changing (all ACs): `merge/fragmentRun.ts`, `fragmentPlan.ts`, `fragmentSource.ts`, `metadataAssemble.ts`, `metadataRun.ts`, `metadataPlan.ts`, `tilejsonPlan.ts` (`invalidationPaths`), `siteCheck.ts`, `store/metadataStore.ts`, `publishPolicy.ts`, `accessProbe.ts`, the `publish` command in `src/cli.ts`, the order functions in `metadataJsonWriter.ts`.
- [x] Task 2: Live order (AC 4): pure comparator and legacy admin sort in `metadataAssemble.ts` (legacy branch only). Spec with umlauts, "Gericht Castrop" and names whose id order differs from name order.
- [x] Task 3: Pure planning (AC 3, 6, 8): names and root keys of per-Gemeinde files, classification (reuse `metadataPlan.classify`), lost Gemeinden/Fluren between two admin objects, plan lines.
- [x] Task 4: Run (AC 2, 3, 5-8): read-only prepare, then publish; generalise `publishIndex` into one retry loop for "assembled files" instead of adding a second one.
- [x] Task 5: `cli.ts` (AC 1, 8, 9, 10): option, messages, `--metadata` rules, remove the hint "… gehen mit --metadata." and `metadataPlan.REMINDER`; command description.
- [x] Task 6: Website check for `admin.json` (AC 10).
- [x] Task 7: Policy and probe (AC 11) with `publishPolicy.spec.cjs`.
- [x] Task 8: Specs (AC 15), see Testing.
- [x] Task 9: Docs and version (AC 12, 13).
- [x] Task 10: Manual check against the local test store (`docs/zwei-mitwirkende-test.md`), with a copy of today's `out_metadata` uploaded as the "live" state: dry run; real run; second run writes nothing; backup holds the old bytes; compare each root file semantically with `out_metadata` (two-point boxes, dropped `u`/`t`/empty `i`, inner sort) and `admin.json` order **exactly**; a run with one Kreis' fragments missing triggers AC 6. Optional but valuable: point a local `dortmund1826` dev server at the result and click through search, Parzelle, Mutterrolle, Häuserbuch, Quellen (read-only there).
- [x] Task 11: Policy rollout with the maintainer (AC 14, in German). Same steps as 4.4 Task 10; `policy.json` outside the repository, UTF-8 without BOM, never committed.

### Review Findings

- [x] [Review][Patch] Check before writing any root file: if the global files are blocked (loss question declined, live `admin.json` unreadable, another Kreis' fragment unverifiable, id clash), write no per-Gemeinde root file either; fragments and tiles are still published. Decided 2026-12-26, goes beyond AC 6; update the docs and specs with it [src/services/publish/merge/fragmentRun.ts:578-581]
- [x] [Review][Patch] Documented restore fails when the backup holds no `admin.json`: the check reports "lokale admin.json fehlt" and writes no global file, although `admin.json` would stay as it is. The docs also do not say to start from an empty `out_metadata` (everything in it is uploaded) [src/services/publish/merge/metadataRun.ts:89-92, docs/publishing-access.md:213]
- [x] [Review][Patch] A stop after some global files were written is reported wrongly: a retry that blocks or is declined says they were "nicht geschrieben"; after 3 conflicts or a backup/write error nothing says which files were replaced, and an earlier `blocked` reason is lost [src/services/publish/merge/fragmentRun.ts:489-561]
- [x] [Review][Patch] Missing specs: `--yes` / no terminal do not answer the loss question (`confirmLoss` in `cli.ts` is untested); `--metadata` with a missing or broken local `admin.json`; restart after a mismatch on the check after writing; ok and stale output of `checkAdmin` [src/cli.ts:386-391]
- [x] [Review][Patch] Stale docs: conflict behaviour of the global files (recomputed up to 3 times) and the "only one person publishes the global files" rule [docs/publishing-access.md:151, docs/zwei-mitwirkende-test.md:9]
- [x] [Review][Patch] Dry run lists global files under the paths to refresh even when the live check is `unreadable`, so a real run would never write them [src/services/publish/merge/fragmentRun.ts:377-382, src/services/publish/merge/metadataRun.ts:85]
- [x] [Review][Defer] The loss check covers only Gemeinden and Fluren of `admin.json`; empty or truncated `eigentuemer`, `allparzellen`, `bezeichnungen` would be published without a separate question [src/services/publish/merge/legacyPlan.ts:41-51] — deferred, goes beyond AC 6

## Dev Notes

### Current state and what changes

| File | Today | Change | Must stay |
| --- | --- | --- | --- |
| `merge/fragmentRun.ts` | `prepare` (verify own, clash check, plan, index state), `publish` (per Kreis upload, `publishIndex` retry loop) | format parameter; root files; loads `'legacy'` instead of `'v2'` for own and others when legacy is wanted | AC 6-8 of 4.4: own damage aborts before tiles; missing local fragments only warn; other Kreis broken does not block tiles |
| `merge/metadataAssemble.ts` | legacy and index share `unionAdmin` (id order) | legacy gets name order | index bytes unchanged; `metadata-assemble` follows the new legacy order |
| `merge/metadataRun.ts` | flat upload of `out_metadata/`, reminder | check of AC 6, backup, no reminder | delta by SHA-256, abort on conflict |
| `src/cli.ts` `publish` | tiles → tilejson → fragments/index → `--metadata` → invalidation → site check | format option, rules of AC 9 | errors after writes still invalidate written paths (`writtenFragments`/`writtenMetadata` pattern) |
| `store/publishPolicy.ts` | root write rights already in `MetadatenSchreiben`; `ListBucket` prefixes only tilesets, manifests, metadata | add root prefixes | append, do not reorder statements (spec uses indices) |

Consider new `legacyPlan.ts` (pure) and `legacyRun.ts` rather than growing `fragmentRun.ts` (~390 lines).

### Frontend compatibility (verified 2026-12-26, `dortmund1826` HEAD `5ebe01d`, unchanged since 4.1; v2 is not read there yet)

- `Map.vue` lines 156-168: `location.length > 2` → ring corners 0 and 2; else array of arrays → both points. Two-point `bb`/`box` work. `adminBounds.ts` takes min/max of all points.
- `parzelleStore`: absent `u`, `i`, `b` handled (`p.u == null ? [] : …`, `mapInfos(undefined)`); `b[].t` not mapped. `mutterrolleStore` never reads `u`, sorts rows itself.
- `flurStore` pushes `k,b,g,f` in file order; `SearchView` builds the filter tree from that order (AC 4).
- Order inside `allparzellen`, `eigentuemer`, `bezeichnungen`, `parzellen_*` changes to the fragment order (e.g. Artikel "1","10","2"). This only changes the order of equally ranked search hits. Accept it and name it in the docs; do not re-sort the fragments.

### Legacy order vs. Story 4.3

4.3 said "never fix the order back to legacy" because `localeCompare` depends on the machine. AC 4 keeps that rule (no locale API) and restores the visible order. The 4.3 anchor spec compares after sorting and stays green; add the exact-order assertion for `admin.json`. The legacy writer sorts `b` by Kreis **id** then name, `g` and `f` by Kreis **name**: copy what it does. Names come from the `k`, `b`, `g` entries of the union, no `gemeindeType` import (guard `mergeImports.spec.cjs`).

### Root keys, existence, permissions

- A HEAD of a missing key answers 403 for a restricted user. As in 4.4: list first (`ListObjectsV2` with prefix = each global name, `parzellen_`, `mutterrollen_`, `haeuserbuch_`), `headObject` only listed keys, everything else is new. This needs AC 11; the existing `metadata/*` condition does not cover root keys. Reuse `listNames` from `fragmentRun.ts`.
- `--metadata` (`metadataRun`) still HEADs directly; switch it to the same existence lookup.
- Write with `metadataStore.writeObject` (`etag === null` for new), verify with `headObject` (sha256, length), and re-read on the post-write mismatch as `publishIndex` does.
- Probe: list with `Prefix: 'admin.json'`; write probe on `parzellen_.publish-check` through the existing conditional `checkWrite`. Never probe a real file name.
- Root files that no local fragment produces any more stay as they are (never delete, no orphan report needed for root keys).

### Semantics to document (not to code around)

- A `v2` run updates the fragments; the next `legacy`/`both` run of **anyone** carries that state into the live global files. "v2 only" means "this run changes nothing live", not "this data stays private". Test data that must never go live belongs in the test store.
- After a `v2`-only run the own per-Gemeinde root files stay older than the fragments until the next `legacy`/`both` run.
- Turning legacy off later: every contributor passes `--metadata-format=v2` (or a later release changes the default); the old root files remain until removed by hand.
- `docs/metadata-format-v2.md` 5a point 5 shows `--metadata --metadata-format=v2`; that combination is now rejected, correct the text.
- Restore: copy `out_backup_metadata/<run>/*` into `KATASTER_PATH/out_metadata/` (or re-run `genmap metadata`) and run `genmap publish --metadata`; AC 6 may ask when the restored state is older.

### Constraints

- Path aliases, `import * as x`, `consola` only, German messages, `strictNullChecks` off, keep CRLF where neighbours use it.
- `publish/merge` imports no database and no `map/kataster` module except `#kataster/metadataFragments`. Keep `tilejsonPlan.ts` import-free.
- `messageWording.spec.cjs`: no `Bucket`, `IAM`, `S3`, `412`, `409`, `ETag`, "bedingt" in `src/services/publish/**`; say "öffentlicher Speicher".
- No library changes.

### Previous story intelligence (4.4 review findings that apply again)

- Ask again if the set of files to write grew between plan and write; never write unasked.
- Re-verify own files against the hashes from `prepare` right before use (`loadVerifiedOwn`).
- Success lines must state what really happened (not "0 Dateien", no false "einschließlich …").
- A broken other Kreis must be named in the plan, not silently left out of checks.
- Read errors on local files get German messages.
- Write specs for every new message branch and probe; 4.4 was sent back for missing ones.
- `twoContributors.spec.cjs` and `concurrentPublish.spec.cjs` run without fragments and must stay green.
- Still open from 4.4: the colleague's `publish-check` (deferred). The new policy of this story replaces that one.

### Testing

- `.cjs` specs in `src/test/` loading `dist/`; run `npm run create`.
- Extend `fragmentRun.spec.cjs` (stub store, real fragments from `writeKreisFragments`): each format writes exactly its key set; `v2` writes no root key; default is `both`; second run writes nothing; order of writes; lost Gemeinde and lost Flur ask, and `--yes` does not answer; declined/no terminal leaves globals untouched; backup written before overwrite, backup failure blocks the write; conflict on a global retries and fails after 3; conflict on a per-Gemeinde file aborts; dry run sends no `PutObject`; nothing is ever deleted.
- `metadataPlan.spec.cjs` (reminder gone), `publishPolicy.spec.cjs`, pure spec for the `admin.json` website evaluation.

### Files

- UPDATE `merge/fragmentRun.ts`, `fragmentPlan.ts`, `metadataAssemble.ts`, `metadataRun.ts`, `metadataPlan.ts`, `siteCheck.ts`, `store/publishPolicy.ts`, `store/accessProbe.ts`, `src/cli.ts`; possibly NEW `merge/legacyPlan.ts`, `legacyRun.ts`
- UPDATE specs; `package.json`, `package-lock.json`; `docs/metadata-format-v2.md`, `docs/publishing-access.md` (also lines on `--metadata`, "only one person publishes the global files" and the `ListBucket` note), `docs/veroeffentlichen.md` (contributor guide, German); this story; `sprint-status.yaml`
- NOT touched: tile merge, `publishRun.ts`, `metadataJsonWriter.ts`, `metadataFragments.ts`, `kreisFragmentWriter.ts`, `mapGenerator.ts`, preview, `dortmund1826`

### References

- `_bmad-output/planning-artifacts/epics.md`: Epic 4, Stories 4.4 and 4.5
- `docs/metadata-format-v2.md`: sections 5a, 6, 7 (frontend change list), 8
- `_bmad-output/implementation-artifacts/4-4-publish-fragments-and-assembled-files-with-delta-upload.md`, `4-3-…md`, `deferred-work.md`
- `_bmad-output/project-context.md`; architecture spine AD-3, AD-5, AD-10

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.6 (claude-sonnet-5-6)

### Debug Log References

Task 10, 2026-12-26, S3Mock in Podman, copy of `KATASTER_PATH` in the session scratchpad, fake keys, `S3_ENDPOINT` set (production never addressed):

- "Live" state seeded with `publish --metadata` (326 files).
- `publish dortmund --dry-run` and a real run without a terminal, Bochum fragments not published: Gemeinde `somborn` reported lost, the four global files not written, exit code 1; 318 per-Gemeinde files written and saved first.
- With Bochum fragments: the four global files and the index written, backup of the four old files. Next run wrote nothing.
- All 326 root files equal `out_metadata` after reducing `bb`/`box` to the min/max box, dropping `u`/`t`/empty `i` and sorting inner lists. Order of `k`, `b`, `g`, `f` in `admin.json` identical. Backups byte-equal to the old files.

### Completion Notes List

Ultimate context engine analysis completed - comprehensive developer guide created.

- Tasks 1-10 done; `npm run create`: 550 passing, 6 pending. Task 11 (AC 14) confirmed, see below.
- New `legacyPlan.ts` (pure) and `legacyRun.ts` (root heads, live check, backup). `publishIndex` became `publishAssembled`, one retry loop for global files and index. A mismatch on the check after writing also starts the loop again (before: index accepted if it named the own Kreise, else error).
- `listNames` moved from `fragmentRun.ts` to `metadataStore.ts`.
- `metadataAssemble.spec.cjs`: the anchor compares `admin.json` content after sorting by id, the order has its own assertions.
- A lost-content refusal blocks only the four global files; per-Gemeinde files and the index are still written.
- Not verified: website check of `admin.json` against a real server (pure spec and a failing fetch only), `publish-check` against AWS, restore procedure, click-through in a local `dortmund1826`.
- The CLI option rules (AC 1, AC 9) have no spec; checked by running the five rejected combinations.
- 2026-12-26 (AC 14): policy for `wiedenbrueck` generated (only the `ListBucket` condition changed); the maintainer confirmed that it replaced the old one in AWS. Still open: the colleague's `publish-check --kreis wiedenbrueck` with genmap 0.6.0 (deferred since 4.4).

### File List

- `src/services/publish/merge/legacyPlan.ts` (new)
- `src/services/publish/merge/legacyRun.ts` (new)
- `src/services/publish/merge/fragmentRun.ts`
- `src/services/publish/merge/fragmentPlan.ts`
- `src/services/publish/merge/metadataAssemble.ts`
- `src/services/publish/merge/metadataRun.ts`
- `src/services/publish/merge/metadataPlan.ts`
- `src/services/publish/merge/siteCheck.ts`
- `src/services/publish/store/metadataStore.ts`
- `src/services/publish/store/publishPolicy.ts`
- `src/services/publish/store/accessProbe.ts`
- `src/cli.ts`
- `src/test/legacyPublish.spec.cjs` (new)
- `src/test/fragmentRun.spec.cjs`
- `src/test/metadataAssemble.spec.cjs`
- `src/test/metadataPlan.spec.cjs`
- `src/test/publishPolicy.spec.cjs`
- `package.json`, `package-lock.json`
- `docs/publishing-access.md`, `docs/veroeffentlichen.md`, `docs/metadata-format-v2.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml`

## Change Log

- 2026-12-26: Default of `--metadata-format` changed from `both` to `v2` on the maintainer's request (replaces AC 1): the old-format files are only written on request while v2 is tested.
- 2026-12-26: Code review findings applied (557 passing, 6 pending). A blocked run now writes no root file at all (goes beyond AC 6). Story done.
- 2026-12-26: Policy rolled out (AC 14), story moved to review.
- 2026-12-26: Tasks 1-10 implemented: `--metadata-format`, legacy files from fragments with loss protection and backup, `--metadata` fallback rules, policy and probe, docs, version 0.6.0.
