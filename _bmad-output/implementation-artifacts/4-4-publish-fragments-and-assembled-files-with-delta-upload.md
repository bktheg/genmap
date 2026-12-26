---
baseline_commit: 85211ac52cc73ddc90ef93c0473099a6d92ea795
---

# Story 4.4: Publish fragments and assembled files with delta upload

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a contributor,
I want `genmap publish` to upload my metadata fragments and update the assembled files,
so that I no longer need a separate script and only changed files are transferred.

## Scope decision (read first)

"Assembled files" in this story means **the v2 index `metadata/index.json` only**. Every object this story writes lies under `metadata/`, so the live website cannot be affected (format doc section 5a, "Disjoint keys").

- The assembled **legacy** root files (`admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`) and `--metadata-format=legacy|v2|both` belong to **Story 4.5** (its ACs say exactly this).
- Therefore `publish --metadata` (flat upload of `out_metadata/`) stays as it is, and so does the single-person reminder. The epic's last AC of 4.4 ("the reminder no longer appears") moves to 4.5, because the reminder is about the legacy global files.
- Approved by the maintainer on 2026-12-26.

## Acceptance Criteria

1. **Fragments are uploaded by `publish <kreise>`.** **Given** `out_metadata_kreise/<kreis>/` with a `manifest.json`, **when** `genmap publish <kreise>` runs (no new option), **then** after the tiles and the tilejson, every file listed in that manifest is uploaded to `metadata/<kreis>/<name>` if its SHA-256 differs from the stored object (`x-amz-meta-sha256`), with `Content-Type: application/json`, `Cache-Control: no-cache`, no `Content-Encoding` (D4).
2. **Manifest last.** Per Kreis the order is: all other files, then `admin.json`, then `manifest.json`. The index is written after all manifests. An aborted run is repeated safely; unchanged objects are skipped.
3. **Index.** `metadata/index.json` is assembled with `metadataAssemble.assemble(fragments, 'v2')` from the requested Kreise (local fragments) plus all other Kreise (published fragments). It is written only if it differs, with a conditional write; after a conflict the index is re-read, the other Kreise are re-read and it is recomputed, at most 3 attempts.
4. **Dry run.** **Given** `--dry-run`, **then** per Kreis the new, changed and unchanged metadata files are listed (20 per group, all with `--verbose`), remote objects under `metadata/<kreis>/` without a local counterpart are listed as "nicht mehr erzeugt" (never deleted), the index state (neu/geändert/unverändert) and the paths a real run would refresh are shown, and nothing is written.
5. **Invalidation.** **Given** metadata objects were written, **then** only their paths are invalidated, together with the other changed paths of the run, in one request. More than 50 paths under one `/metadata/<kreis>/` become `/metadata/<kreis>/*`. Never `/*` or `/metadata/*`. Paths already written are invalidated even if the run fails later.
6. **Own data checked before any write.** **Given** a requested Kreis whose local fragments are damaged (a listed file missing or with another hash, a file name that is not a fragment file, unreadable manifest, `checkFragment` violation) or whose ids clash with another published Kreis (`findFragmentClashes`), **then** the run aborts with a German message **before any tile or metadata write**.
7. **Missing fragments do not block tiles.** **Given** a requested Kreis without a local `manifest.json`, **then** a German warning says to run `genmap metadata`, the tiles are published as today and no fragment of that Kreis is touched. Its published fragments (if any) stay in the index.
8. **Another contributor's broken fragment does not block my tiles.** **Given** another Kreis' published fragment cannot be verified (e.g. half uploaded), **then** tiles and own fragments are published, the index is **not** written, the message names that Kreis and says to repeat later, exit code 1. Published Kreise without `manifest.json` are skipped with a warning.
9. **Website check.** **Given** the index was compared or written in a real run (not with `S3_ENDPOINT`), **then** `<SERVER_URL>/metadata/index.json` is fetched and must answer 200 with JSON whose `s` holds the published Kreise with their hashes. Old hashes are a warning (refresh still running). HTML or a non-200 status is an error (format doc section 2: a CloudFront Function `spa…` might rewrite the path).
10. **Policy.** `genmap publish-policy` grants `s3:GetObject`/`s3:PutObject` on `metadata/<kreis>/*` for the own Kreise and on `metadata/index.json`. `publish-check --kreis` probes the write right on `metadata/<kreis>/`.
11. **Nothing else changes.** Tiles, manifests, tilejson, `publish --metadata` (root keys), `metadata-assemble`, `metadata`, `publish-verify`, `publish-restore` behave as before. No legacy key is ever written by the new code; nothing is ever deleted under `metadata/`.
12. **Quality gate.** `npm run create` passes; new logic has specs; no spec and no development run writes to the production bucket.
13. **New access policy rolled out, with the agent's help.** **Given** AC 10 is implemented, **when** the story is completed, **then** the dev agent has generated the new policy for the colleague's Kreis(e) and guided the maintainer step by step in replacing the old one in the AWS console, **before** the colleague updates genmap. The maintainer makes the change in AWS; the agent changes nothing there. The story is not `done` until the maintainer confirms the replacement, or explicitly defers it (recorded with date in the Completion Notes).

## Tasks / Subtasks

- [x] Task 1: Read the code this story builds on (all ACs)
  - [x] `merge/fragmentSource.ts`, `merge/metadataAssemble.ts`, `merge/metadataRun.ts`, `merge/tilejsonRun.ts` (retry pattern: read ETag before reading inputs), `store/metadataStore.ts`, `merge/tilejsonPlan.ts` (`invalidationPaths`), `merge/siteCheck.ts`, the `publish` command in `src/cli.ts`, `src/test/fragmentSource.spec.cjs` (stub store).
- [x] Task 2: Combined source (AC 3, 6-8)
  - [x] `fragmentSource.ts`: `combinedSource(local, remote, requested)`: `listKreise` = remote Kreise plus requested Kreise that have a local manifest; `readFile` uses `local` for those, `remote` otherwise. Local Kreise that were not requested never appear.
- [x] Task 3: Pure planning (AC 1, 2, 4, 6)
  - [x] New `merge/fragmentPlan.ts`: upload order, classification (reuse `metadataPlan.classify`), orphan list, plan lines, changed paths.
- [x] Task 4: Run (AC 1-4, 6-8)
  - [x] New `merge/fragmentRun.ts`: `prepare` (read only: verify local folders, load published others, clash check, compare) and `publish` (uploads, read-back check, index). Appends to a `writtenPaths` array as `publishMetadata` does.
- [x] Task 5: CLI, invalidation, website check (AC 5, 7, 9, 11)
  - [x] `cli.ts` wiring (see "Order in `publish`"), update the command description and the hint "Die Metadaten gehen mit --metadata." (it now refers to the old-format files only).
  - [x] `tilejsonPlan.invalidationPaths`: wildcard per `/metadata/<kreis>/`.
  - [x] `siteCheck.ts`: index check.
- [x] Task 6: Policy and probe (AC 10): `publishPolicy.ts`, `accessProbe.ts`, `publishPolicy.spec.cjs`.
- [x] Task 7: Tests (AC 12)
- [x] Task 8: Docs
  - [x] `docs/veroeffentlichen.md`: `genmap metadata` before publishing, the extra confirmation, new output lines, the sentence "Die Metadaten der Karte (`--metadata`) veröffentlicht vorerst nur der Betreuer" (now: old format only).
  - [x] `docs/publishing-access.md`: new rights; **the maintainer must attach the regenerated policy before a contributor updates genmap**, otherwise the metadata step fails after the tiles (repeating is safe). v2 objects are removed only by hand in the AWS console (prefix `metadata/<kreis>/` or `metadata/index.json`); genmap never deletes them.
  - [x] `docs/metadata-format-v2.md` section 8: subsection "Publishing (Story 4.4)"; record the removal decision for the open point there.
- [x] Task 9: Manual check against a local test store (`S3_ENDPOINT`, `docs/zwei-mitwirkende-test.md`): dry run, real run, second run uploads nothing, `metadata-assemble --source public --format v2` gives the same bytes as the uploaded index. The production upload is a separate step that needs the maintainer's explicit confirmation.
- [ ] Task 10: Roll out the new policy together with the maintainer (AC 13; after Tasks 6-9, interactive, in German)
  - [x] Ask for the colleague's Kreis id(s) and the AWS account number. Run `npm run build`, then `publish-policy <kreis>`; replace `<ACCOUNT_ID>` and check that no other placeholder is left. Write `policy.json` outside the repository as UTF-8 without BOM, do not commit it, and give the maintainer the full path.
  - [x] Show what is new compared with the old policy, then guide through the AWS console: IAM, the colleague's user, edit the inline policy, JSON editor, paste, save. Wait for the maintainer's confirmation.
  - [ ] Verify: the colleague runs `publish-check --kreis <kreis>` with the updated genmap; all checks pass, including the new one for `metadata/<kreis>/`. It changes nothing. It does not probe the write right on `metadata/index.json`, so compare that entry in the console by eye.
  - [ ] Ask whether the maintainer's own access or any other user is restricted by such a policy; if so, repeat for it.

### Review Findings

Code review 2026-12-26 (Blind Hunter, Edge Case Hunter, Acceptance Auditor).

- [x] [Review][Patch] (Medium) `index.json` can be written without the second confirmation: the question depends on `hasChanges` from `prepare`, but `publishIndex` recomputes the index after the tiles [src/cli.ts:422]
- [x] [Review][Patch] (Medium) `publishIndex` re-reads the own local fragments without comparing them with the hashes verified in `prepare`; after a concurrent `genmap metadata` the index names a state that was never uploaded, and a vanished manifest switches to the published copy or ends in a TypeError [src/services/publish/merge/fragmentRun.ts:300]
- [x] [Review][Patch] (Medium) Success line always says "(einschließlich Index)", also when the index was unchanged or not written; a run without changes prints "0 Dateien veröffentlicht" [src/cli.ts:431]
- [x] [Review][Patch] (Medium) A broken other Kreis is silently left out of the clash check in `prepare`, and a real run shows "nicht berechenbar" without the reason before asking [src/services/publish/merge/fragmentRun.ts:204]
- [x] [Review][Patch] (Low) A clash found at index time returns the bare `clashError` text, without saying that the index was not written and that tiles and fragments are published [src/services/publish/merge/fragmentRun.ts:150]
- [x] [Review][Patch] (Low) A read error on the local `manifest.json` aborts with a raw Node error instead of a German message (AC 6) [src/services/publish/merge/fragmentRun.ts:90]
- [x] [Review][Patch] (Low) Section 8 says the removal of v2 objects is decided and, in the same bullet, still "To decide in 4.4" [docs/metadata-format-v2.md:233]
- [x] [Review][Patch] (Low) Guide says a real run shows the same plan as the dry run before asking; the fragment and index lines appear only after the tiles [docs/veroeffentlichen.md:114]
- [x] [Review][Patch] (Low) Missing specs: new access probe, `siteCheck.checkIndex`, the "no local manifest" warning, the Gemeinde mismatch warning (AC 12) [src/test/fragmentRun.spec.cjs]
- [x] [Review][Defer] (Low) Publishing very many Kreise at once could exceed CloudFront's limit for wildcard invalidations (limit not verified) [src/services/publish/merge/tilejsonPlan.ts:100] — deferred, only with more than about 15 Kreise in one run

## Dev Notes

### Order in `publish <kreise>`

1. `dryRun.dryRun` and `clashRun.checkClashes` (existing, read only).
2. **New:** `fragmentRun.prepare` (read only). Own-data problems throw here (AC 6).
3. Tiles (`publishRun`), then tilejson (existing).
4. **New:** fragments per Kreis, then index.
5. `--metadata` flat upload (existing, unchanged).
6. One invalidation for all paths (existing block: add the fragment paths to `metadataPaths`).
7. Website check (existing, plus index).

- A dry run runs 1 and 2, prints the plan, writes nothing.
- A real run without `--yes` asks a separate question before step 4 (only if something would be written), like `publishMetadata` does. Saying no aborts the metadata part only. The non-TTY guard in `cli.ts` already covers it.
- The website check currently runs only when `siteTilejson !== null`; keep that, and the `runError` gate.
- Errors in step 4 go into `runError`, so invalidation of already written paths still happens.

### Fragment facts

- Local layout: `KATASTER_PATH/out_metadata_kreise/<kreis>/` with `admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*`, `manifest.json`. Real data today: bochum plus dortmund, 335 files, about 20 MB.
- **The manifest is the upload list.** Files in the folder that it does not list are ignored. Accept only names for which `metadataFragments.isOwnedFragmentFile(name)` is true (and not the manifest itself). Verify every listed file against its hash before any write, and again when reading it for upload (as `publishMetadata` does).
- `loadKreisFragment(source, kreis, 'v2')` verifies only `admin.json`; the check of all other files is new code. It returns `null` without a manifest.
- `generate <gemeinde>` does not rewrite fragments (only `generate` without argument calls `generateMetadata`). Warn if the Gemeinde ids of the local fragment manifest differ from those of the tile contribution manifest (`KreisDiff.local`); do not abort.

### Delta and existence

- List `metadata/<kreis>/` once (`ListObjectsV2`, paged). This gives existence and the orphans. `headObject` only the keys that exist (for `sha256` and ETag); a key not listed is new. Determine the existence of `metadata/index.json` the same way (prefix = the key).
- Reason: without an unconditioned `ListBucket`, a HEAD of a missing key can answer 403 instead of 404 (`docs/publishing-access.md`, "Fehlende Metadaten-Datei"), and `headObject` rightly treats 403 as an error. The policy allows listing `metadata/*`.
- Concurrency 4 with `concurrency.forEachLimit`.
- Write with `metadataStore.writeObject(store, objectKeys.fragmentKey(kreis, name), bytes, sha256, etag)` (`etag === null` for new). A `'conflict'` on a fragment means someone else publishes this Kreis: abort naming the key, no retry. Verify written objects with `headObject` (sha256 and length).

### Index

- Read the index ETag **before** reading the fragments of the other Kreise (same reasoning as `publishTilejson`).
- Assemble with `metadataAssemble.assemble(fragments, 'v2')`; do not write a second serialiser or union. `h` comes from each fragment manifest, which is why manifests are uploaded first.
- Load the other Kreise one by one with `loadKreisFragment` + `checkFragment` so a failure can be attributed to a Kreis (AC 8); `loadAllFragments` throws on the first one.
- `publicSource` already ignores `metadata/index.json` (it is not a folder).
- A clash found at this stage (published after the preflight) also means: do not write the index, report it with `clashError`.

### Invalidation

`invalidationPaths` counts only root families (`parzellen_` etc.), so `/metadata/…` paths are never collapsed today. A first publication is about 330 paths. Group paths matching `^/metadata/<kreis>/` and collapse a group above `WILDCARD_THRESHOLD`; `/metadata/index.json` stays exact. `invalidatePaths` already accepts a trailing `*` and skips CloudFront with `S3_ENDPOINT`. Keep `tilejsonPlan.ts` free of imports (its spec requires it directly).

### Policy and probe

- Add to `publishPolicy.buildPolicy` a statement (e.g. `EigeneMetadatenFragmente`) for `metadata/<kreis>/*` per own Kreis plus `metadata/index.json`, Get and Put. Keep `MetadatenFragmenteLesen` and `MetadatenSchreiben`. No `DeleteObject`. The spec compares the statement list exactly and one test uses `Statement[1]`, so append rather than insert at the front.
- `accessProbe.checkAccess`: add `checkWrite(..., 'metadata/<kreis>/' + PROBE_FILE, ...)` next to the manifest probe. **Never probe `metadata/index.json` itself** (a store that ignores the condition would overwrite it with an empty file).

### Constraints and existing behaviour

- `publish/merge` must not import database or `map/kataster` except `#kataster/metadataFragments` (guard in `mergeImports.spec.cjs`).
- `messageWording.spec.cjs` scans `src/services/publish/**`: German messages without `Bucket`, `IAM`, `S3`, `412`, `409`, `ETag`, "bedingt". Say "öffentlicher Speicher".
- `twoContributors.spec.cjs` and `concurrentPublish.spec.cjs` call `publish` with a `KATASTER_PATH` that has no `out_metadata_kreise`. AC 7 keeps them green. Their `emptyPrefixes` default does not include `metadata/`; a new test that uses it must pass the prefix explicitly.
- No version bump: the fragment, manifest and index formats are unchanged (0.5.0).
- Line endings: the neighbouring files use CRLF; keep them.
- Path aliases, `import * as x`, `consola` only, `strictNullChecks` is off (guard nulls by hand).

### Previous story intelligence (4.3 and earlier)

- 4.3 built `FragmentSource` so that 4.4 can combine local and public sources. `assembleRun.ts` writes local folders and is not needed here.
- 4.3 review findings that apply again: do not silently drop a skipped Kreis (report it at the end), handle non-`Error` throws and repeated CLI options, test paged listings and read errors other than not-found.
- 2.5/3.3: metadata objects have no backup and are not re-merged. Acceptable here because fragments have one writer and nothing live reads `metadata/`.
- Deferred work 2.5 ("remote metadata objects without a local file are not reported") is closed for `metadata/` by AC 4.
- Git: recent commits `85211ac` (4.3), `da16278`, `29c47e4`, `87ebd4b` (4.2). Commit to `main` only, when the maintainer asks.

### Testing

- Specs are `.cjs` files in `src/test/` loading from `dist/`; run `npm run create` (`npm test` alone tests a stale build).
- `fragmentRun.spec.cjs` with a stub store (as in `fragmentSource.spec.cjs`) and real fragment folders written by `kreisFragmentWriter.writeKreisFragments` on a temp dir: first run uploads all in the required order (manifest last, index after), second run writes nothing, one changed file writes that file plus manifest, dry run sends no `PutObject`, orphans reported, damaged own file aborts before any `PutObject`, missing local manifest warns, broken other Kreis leaves the index alone, index conflict is retried and fails after 3, no key outside `metadata/` is ever written.
- `tilejsonPlan.spec.cjs`: 50 vs 51 paths per Kreis, two Kreise, index exact. `publishPolicy.spec.cjs`: new statement. Pure spec for the index check evaluation.
- No library changes: `@aws-sdk/client-s3` and `client-cloudfront` as installed.

### Files

- NEW `src/services/publish/merge/fragmentPlan.ts`, `fragmentRun.ts`
- UPDATE `merge/fragmentSource.ts`, `merge/tilejsonPlan.ts`, `merge/siteCheck.ts`, `store/publishPolicy.ts`, `store/accessProbe.ts`, `src/cli.ts`
- NEW/UPDATE specs as above; UPDATE the three docs, `sprint-status.yaml`, this story
- NOT touched: `merge/metadataRun.ts`, `metadataPlan.ts` (reused only), `publishRun.ts`, tile merge, `metadataFragments.ts`, `kreisFragmentWriter.ts`, `mapGenerator.ts`, preview, `dortmund1826`

### Project Structure Notes

Follows the existing split in `publish/`: pure `*Plan.ts`, I/O in `*Run.ts`, S3 helpers in `store/`, wiring only in `cli.ts`. No variance.

### References

- `_bmad-output/planning-artifacts/epics.md`: Epic 4, Stories 4.4 and 4.5; NFR3, NFR5
- `docs/metadata-format-v2.md`: sections 2 (transport, CloudFront Function), 4, 5, 5a, 8, 9
- `_bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md`: AD-3, AD-5, AD-10, AD-11
- `_bmad-output/implementation-artifacts/4-3-assemble-the-global-metadata-files-from-fragments.md`, `deferred-work.md`, `_bmad-output/project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.6 (claude-sonnet-5-6)

### Implementation Plan

Pure planning in `fragmentPlan.ts`, I/O in `fragmentRun.ts` (`prepare` read only, `publish` writes), `combinedSource` in `fragmentSource.ts`, wiring in `cli.ts`. The index check is a separate `siteCheck.checkIndex`, its evaluation is pure in `fragmentPlan.ts`.

### Debug Log References

- Baseline `npm run create`: 482 passing, 6 pending. After the change: 511 passing, 6 pending.
- Task 9 (2026-12-26): S3Mock in Podman, run from a scratch folder without `.env` on copies of the data, `bochum` seeded as published fragments of another Kreis. Dry run: 324 new files, index new, paths `/metadata/dortmund/*`, `/metadata/index.json`, tilejson. Real run: 4364 tiles, 325 metadata objects. Second run: nothing written. `metadata-assemble --source public --format v2` is byte-identical to the uploaded index (68009 bytes, `bochum,dortmund`). `application/json`, `no-cache`, no encoding, no root keys. Nothing was sent to production.

### Completion Notes List

Ultimate context engine analysis completed - comprehensive developer guide created.

- Tasks 1-9 done (AC 1-12).
- 2026-12-26 (AC 13): policy for `wiedenbrueck` generated; the maintainer confirmed that it replaced the old one in AWS and is saved. Open in Task 10: the colleague's `publish-check --kreis wiedenbrueck` with the updated genmap, and whether another user has such a policy.
- 2026-12-26: the maintainer deferred the colleague's check: it is not possible for the foreseeable future, all stories have to be finished on our side first. Story moved to `review` with this check open; to be done when the colleague updates genmap. If a later story changes the policy, regenerate it before that. The question about other restricted users is unanswered.
- Own fragments are verified with the `legacy` format, so all four global files are checked, not only `admin.json`.
- A published Kreis that cannot be read at all (also a read error) is treated like a broken one: index not written, exit code 1.
- Saying no to the fragment question skips fragments and index, sets exit code 1, and the rest of the run continues.
- In a dry run a broken other Kreis is only a warning (exit code 0).
- `publish-check` was not run against the test store (it also calls CloudFront); the new probe has no spec of its own.
- The website check of the index is covered by the pure evaluation spec only; with `S3_ENDPOINT` it does not run.

### File List

- `src/services/publish/merge/fragmentPlan.ts` (new)
- `src/services/publish/merge/fragmentRun.ts` (new)
- `src/services/publish/merge/fragmentSource.ts`
- `src/services/publish/merge/tilejsonPlan.ts`
- `src/services/publish/merge/siteCheck.ts`
- `src/services/publish/store/publishPolicy.ts`
- `src/services/publish/store/accessProbe.ts`
- `src/cli.ts`
- `src/test/fragmentRun.spec.cjs` (new)
- `src/test/tilejsonPlan.spec.cjs`
- `src/test/publishPolicy.spec.cjs`
- `_bmad-output/implementation-artifacts/deferred-work.md`
- `docs/veroeffentlichen.md`
- `docs/publishing-access.md`
- `docs/metadata-format-v2.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml`
- `_bmad-output/implementation-artifacts/4-4-publish-fragments-and-assembled-files-with-delta-upload.md`

## Change Log

- 2026-12-26: Tasks 1-9 implemented: `publish <kreise>` uploads metadata fragments and `metadata/index.json`; invalidation, website check, policy, probe, specs and docs. Policy rollout (Task 10) pending.
- 2026-12-26: Code review: 9 patches applied, 524 passing, 6 pending; status `done`. The colleague's `publish-check` (Task 10) stays deferred. The new question before writing only the index is wired in `cli.ts` without a spec of its own, and the patched flow was not rerun against a test store.
- 2026-12-26: Policy replaced in AWS (confirmed by the maintainer); colleague's check deferred; status `review`.
