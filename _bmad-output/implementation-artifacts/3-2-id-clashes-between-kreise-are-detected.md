---
baseline_commit: 74d329773d11214c24d2d529c46f9ece8188673d
---

# Story 3.2: Id clashes between Kreise are detected

Status: done

## Story

As the maintainer,
I want publishing to refuse ids that already belong to another Kreis,
so that two contributors cannot silently corrupt each other's data by reusing a Gemeinde, Bürgermeisterei or id prefix.

## Acceptance Criteria

1. **The manifest carries what the check needs.** **Given** the manifest of a Kreis, **when** the contribution is created (Story 2.2), **then** it lists the Gemeinde ids, the Bürgermeisterei and Kreis ids used in the admin layer, the `fid` prefixes and the bounding box of the Kreis. **This is already the case** (`manifestVersion: 1`: `gemeinden[{id,fidPrefix}]`, `adminIds` as `"<type>:<id>"` with the types `gemeinde`, `buergermeisterei`, `kreis`, `bbox`); the story adds **no manifest key and no version bump**. A spec pins that a manifest built from the three admin types exposes all of them (see Task 4.3).
2. **Clash with another Kreis aborts the run.** **Given** `genmap publish X`, **when** the manifests of all other Kreise in `manifests/` are read before anything is merged, **then** a Gemeinde, Bürgermeisterei or Kreis id of X that appears in another Kreis's manifest aborts the run **and** a `fid` prefix shared with another Kreis aborts the run, in both cases naming ids and Kreise, with a German hint how to resolve it.
3. **Moved Gemeinde.** **Given** a Kreis whose Gemeinde was moved to another Kreis, **when** the old Kreis's manifest still lists that Gemeinde, **then** the message names the old Kreis whose manifest and features must be removed first.
4. **Unit-tested.** **Given** manifest fixtures, **when** the clash detection runs, **then** it is unit-tested for each clash type and for no clash.

Derived from the epic text and the existing system (the dev owns these):

5. **Pure, `.cjs`-loadable detection.** New `src/services/publish/merge/clashPlan.ts` with only `import type` at runtime (like `verifyPlan.ts`, `manifestDiff.ts`; specs cannot resolve `#` aliases). `findClashes(local:ContributionManifest[], others:{ kreis:string, manifest:ContributionManifest }[]):Clash[]` and `formatClashes(clashes:Clash[]):string[]` (German lines). Deterministic: clashes sorted (kind, then id, then Kreis, code-unit order, no `localeCompare`), so the same input gives the same text.
6. **What is compared.** For every requested (local) Kreis X, against every **other** Kreis Y (all published manifests whose Kreis is **not** among the requested Kreise, **plus** the other requested Kreise' *local* manifests — two Kreise published in one call must not clash either):
   - **Gemeinde:** an id in `X.gemeinden` that is in `Y.gemeinden`.
   - **Verwaltungseinheit:** an entry of `X.adminIds` with type `buergermeisterei` or `kreis` that is in `Y.adminIds`. Entries of type `gemeinde` are reported only if the same id was not already reported as a Gemeinde clash (the Gemeinde appears in both lists; one message per problem, not two). An admin key of an unknown type is compared like the others and reported as "Verwaltungseinheit".
   - **fid prefix:** a `fidPrefix` of an X Gemeinde equal to the `fidPrefix` of a Y Gemeinde **with a different id** (the same id is already the Gemeinde clash). Compare the `fidPrefix` numbers stored in the manifests, **not** a recomputed hash: the published value is what is in the tiles (a Gemeinde whose id was renamed keeps its old prefix in Y's old manifest until Y republishes).
   - The Kreis id of X in another manifest's `adminIds` as `kreis:<X>` is a Verwaltungseinheit clash. A manifest's own `kreis` field is not compared with the folder name here (that is `compareManifests`' job).
   - A Kreis is never compared with **itself** (its own previous manifest is the comparison base of the diff, not a clash). A Gemeinde that left X and is listed by nobody else is not a clash.
7. **Moved Gemeinde (AC 3) is the Gemeinde clash with a hint.** The message for a Gemeinde (or Bürgermeisterei) clash names the Kreis that still lists it and says, in German: if the Gemeinde was moved from `Y` to `X`, `Y` must be published first without it (the person responsible for `Y` runs `publish-prepare Y` and `publish Y`; then its features are removed from the tiles and its manifest no longer lists the Gemeinde), then `X` can be published. Otherwise the id is used twice and one of the two Kreise must rename it. Wording example (adapt, keep the three facts: what, which Kreise, what to do): `Gemeinde "<id>" steht in Kreis "X" und im veröffentlichten Manifest von Kreis "Y". Wurde sie von "Y" nach "X" verschoben, muss "Y" zuerst ohne diese Gemeinde veröffentlicht werden; sonst wird die Id zweimal verwendet und muss in einem der Kreise umbenannt werden.` For a clash between two requested Kreise the second sentence changes to "Beide Kreise werden gerade zusammen veröffentlicht: die Id muss in einem der beiden geändert werden."
8. **Where it runs.** `publish <kreise>` reads the manifests of the other Kreise **after** the local contributions and the comparison with each Kreis's own manifest (`dryRun.dryRun`) have been read, **before** any line of the diff is printed, before `publishRun`, before any S3 write, before the tilejson step and before the `--yes`/confirmation question. `publish --dry-run` runs the same check and fails the same way (exit code 1, nothing was written anyway) so a clash is found before the real run. `publish --metadata` alone (no Kreise) is not subject to the check. `publish-prepare` is local and is **not** extended (it has no S3 access, AC of Story 2.2); the check at `publish` is the gate.
9. **Abort text.** One `Error` thrown to the existing `runError` handling in `cli.ts` (printed with `consola.error`, exit code 1). Format: first line `Es wurde nichts veröffentlicht: <n> Id-Konflikt(e) mit anderen Kreisen.`, then one block per clash (at most 20 lines are listed, then `… und <m> weitere`, like `formatNotes` in `publishRun.ts`), then one closing line `Bitte zuerst klären, danach "genmap publish-prepare" und "genmap publish" erneut ausführen.` (adapt to the case that nothing needs re-preparing; do not claim a re-run is needed if the fix is on the other Kreis's side).
10. **Reading the other manifests.** A new `src/services/publish/merge/clashRun.ts` (`checkClashes(store, locals):Promise<void>`) uses `manifestStore.listRemoteManifests(store)` (read-only: list + get, one new use, no new S3 command and no new IAM permission, because Story 2.6 already lists `manifests/` for the tilejson `bounds`), filters out the requested Kreise, calls `findClashes`, throws on any clash. A manifest that does not parse aborts with the existing German message naming its key (we cannot prove there is no clash), **plus** a hint to run `genmap publish-verify`; do not use `listRemoteManifestsTolerant` here. A manifest folder without `manifest.json` is already skipped with a warning by `listRemoteManifests`. No other Kreis published yet (listing empty) is **not** an error, there is simply nothing to clash with. A permission error on the listing is the existing German read-failure message (`accessCheck.describeReadFailure`).
11. **No new S3 write, no change to merge/diff/manifest.** `compareManifests`, `publishRun`, `tileMerge`, the manifest format and the tilejson step stay as they are. The existing `mergeImports.spec.cjs` rules for `publish/merge` (no `database`, `#kataster`, `contribution`, `tileExporter`, `gemeindeType` imports; verify/plan modules have no S3 write command) must stay green with the two new files; `clashRun.ts` does only reads.
12. **`publish-verify` stays as is.** It already reports ids that are in several manifests (`verifyPlan.ownerConflicts`); do not change it. (`fid` prefix equality across Kreise is not reported there today; adding it is out of scope, see Dev Notes.)
13. **Docs.** `docs/publishing-access.md` gets two or three German sentences (in the contributor part, next to the ownership note): what an Id-Konflikt message means, that Gemeinde, Bürgermeisterei and Kreis ids are unique across all Kreise, and what to do for a moved Gemeinde (publish the old Kreis first). Nothing else changes.
14. **Build and tests green.** `npm run create` passes; no format change → no version bump.

## Tasks / Subtasks

- [x] Task 1: Pure detection `src/services/publish/merge/clashPlan.ts` (AC 2–7, 9)
  - [x] 1.1 Types: `ClashKind = 'gemeinde' | 'admin' | 'fidPrefix'`, `Clash { kind, id:string, kreis:string, other:string, otherLocal:boolean, extra?:string }` (for `fidPrefix`: `id` = the prefix as text, `extra` = the two Gemeinde ids). Input `LocalManifest = ContributionManifest` (only `import type`).
  - [x] 1.2 `findClashes(local, others)`: build, per candidate Kreis (requested X vs `others` = published manifests of non-requested Kreise, and X vs the other requested Kreise), maps `id → kreis` for `gemeinden`, `adminIds`, `fidPrefix → {kreis, gemeindeId}`. Never compare a Kreis with itself. Dedupe the `gemeinde:<id>` admin entry when the Gemeinde clash for the same id and the same pair of Kreise exists. Result sorted (AC 5).
  - [x] 1.3 `formatClashes(clashes)`: German lines per AC 7/9; for a Gemeinde/Bürgermeisterei clash with a published Y the "moved" hint, for `otherLocal` the "gleichzeitig veröffentlicht" hint, for `fidPrefix` the hint that the prefix derives from the Gemeinde id (`areaFid.gemeindePrefix`, first 33 bits of SHA-256) and that one of the two Gemeinde ids has to be changed or the maintainer asked (there is **no** override mechanism yet, AD-13 says it is added only when a clash happens; do not invent one).
  - [x] 1.4 `summaryError(clashes):string` building the whole abort text of AC 9 (so the CLI/`clashRun` only throw it).
- [x] Task 2: Reading and checking `src/services/publish/merge/clashRun.ts` (AC 8, 10, 11)
  - [x] 2.1 `checkClashes(store:Store, locals:ContributionManifest[]):Promise<void>`: `manifestStore.listRemoteManifests(store)`, filter out the Kreise of `locals`, `findClashes`, throw `new Error(summaryError(...))` if any.
  - [x] 2.2 Broken other manifest: let the parse error propagate, wrapped with the `publish-verify` hint (one `try/catch` around the list call; do not swallow, do not tolerate).
- [x] Task 3: CLI wiring `src/cli.ts` (AC 8)
  - [x] 3.1 In `publish`, right after `const results = await dryRun.dryRun(store, kreise, baseDir)` and before the diff lines are printed: `await clashRun.checkClashes(store, results.map(r => r.local))`. Add the namespace import next to the other `#services/publish/merge/…` imports. Nothing else in the handler changes; the thrown error lands in the existing `runError` path (exit code 1, no tilejson step, no invalidation, no website check).
  - [x] 3.2 Make sure the dry run prints a progress line before the extra read (`consola.start('Prüfe auf Id-Konflikte mit anderen Kreisen')`), and a success line (`consola.success('Keine Id-Konflikte mit anderen Kreisen')`) so a clean run is visible; both go in `clashRun` or the CLI, pick one place.
- [x] Task 4: Tests (AC 1, 4–6)
  - [x] 4.1 New `src/test/clashPlan.spec.cjs` (`require('../services/publish/merge/clashPlan')` and `buildManifest` from `contributionManifest` for fixtures): no clash (two Kreise, disjoint ids and prefixes); Gemeinde clash (message names both Kreise and the id, contains the "zuerst … veröffentlicht" hint when Y is published); Bürgermeisterei clash; Kreis-id clash (`kreis:x` in Y's adminIds); `gemeinde:` admin entry not reported twice; fid prefix clash (different Gemeinde ids, same `fidPrefix`; message names both ids, both Kreise and the prefix); same Gemeinde id and same prefix is reported once as Gemeinde clash, not additionally as prefix clash; a Kreis is not compared with itself (its own old manifest in `others` with the same Kreis id is ignored — also pin that `clashRun` filters it); two requested Kreise that clash with each other (`otherLocal`, "gleichzeitig" hint); a Gemeinde that **left** X and is in nobody's manifest is no clash; a Gemeinde moved from Y to X while Y's local manifest (also requested) no longer lists it is no clash; deterministic order and text for shuffled input; truncation after 20 lines with the `… und n weitere` line; the abort text starts with `Es wurde nichts veröffentlicht`.
  - [x] 4.2 `clashRun` with a fake store is not required (no mocking pattern in the project, see Dev Notes); instead extend `src/test/mergeImports.spec.cjs` read-only list with `clashPlan.ts` and `clashRun.ts` (no `PutObject|DeleteObject|CreateInvalidation|writePublicTile|deletePublicTile|writeManifest|invalidatePaths`, no `client-s3`/`client-cloudfront` import in `clashPlan.ts`; `clashRun.ts` imports no SDK either, it goes through `manifestStore`).
  - [x] 4.3 In `contributionManifest.spec.cjs` (or the new spec) add the AC 1 pin: `buildManifest` with `adminIds` `['gemeinde:g1','buergermeisterei:b1','kreis:k']`, two Gemeinden with `fidPrefix` and a `bbox` returns all of them in the specified order (the existing spec may already do this; do not duplicate, only add what is missing).
- [x] Task 5: Docs (AC 13) `docs/publishing-access.md`.
- [x] Task 6: Verification (AC 14). Honest reporting: tick only what ran.
  - [x] 6.1 `npm run create` (record the new spec count; 338 before this story).
  - [x] 6.2 Real, read-only against the live bucket (AWS in `.env` is **production**: only `publish <kreis> --dry-run`, never a real `publish`): with the one local Kreis (`dortmund`) a dry run lists the published manifests and prints `Keine Id-Konflikte` (dortmund itself is excluded from the comparison). Report the number of other manifests read.
  - [x] 6.3 A clash cannot be provoked against the live bucket without writing a manifest, which is forbidden. Prove the abort path with a **local** scratch script outside the repo that feeds fixtures through `clashPlan.summaryError`, or by temporarily copying a contribution under another Kreis name is **not** allowed (it would be a real publish). If no safe end-to-end proof exists, say so in the completion notes (unit specs cover the logic; the wiring is one call).

### Review Findings

- [x] [Review][Patch] fid-prefix collision missed when the other Kreis has several Gemeinden with the same prefix (`yPrefixes` keeps only the first) [src/services/publish/merge/clashPlan.ts:comparePair]
- [x] [Review][Patch] `Clash.extra` packs two ids into a tab-separated string; use two typed fields (`formatClash` can print "undefined", dedup key is fragile) [src/services/publish/merge/clashPlan.ts]
- [x] [Review][Patch] Moved-Gemeinde hint does not say that the old Kreis's manifest/features are removed by publishing it and who runs the commands (AC 3, AC 7) [src/services/publish/merge/clashPlan.ts:resolveHint]
- [x] [Review][Patch] `publish-verify` hint is appended to every listing error, including permission/network errors; only parse errors should get it, permission errors the plain read-failure message (AC 10) [src/services/publish/merge/clashRun.ts]
- [x] [Review][Patch] Swapped Gemeinden (x to y and y to x) or longer cycles cannot be resolved by "publish the other first"; hint/docs must say to publish all involved Kreise in one call [src/services/publish/merge/clashPlan.ts, docs/publishing-access.md]
- [x] [Review][Patch] Test gaps: `local[j].kreis !== local[i].kreis` guard (two local manifests of one Kreis), `clashRun` own-Kreis filter, order of local-vs-local pairing (shuffle `local` too) [src/test/clashPlan.spec.cjs]
- [x] [Review][Defer] Published Kreis invisible to the check (folder without `manifest.json`, malformed folder name, publish interrupted before the manifest); success line prints only the read count, not the skipped folders [src/services/publish/store/manifestStore.ts:listRemoteManifests] — deferred, accepted by AC 10 (strict list, skipped folders only warn)
- [x] [Review][Defer] Duplicate Kreis ids in the request (`publish x x`) not covered by a spec; unverified whether `validateKreisIds` deduplicates [src/cli.ts] — deferred, unlikely input
- [x] [Review][Defer] `kreis:<y>` in x's adminIds is only caught if y's manifest lists its own Kreis key [src/services/publish/merge/clashPlan.ts:comparePair] — deferred, `buildManifest` always writes it

## Dev Notes

### Scope boundary (what this story does NOT do)

- No change to the manifest format, `compareManifests`, `publishRun`, `tileMerge`, the tilejson or metadata steps. No version bump.
- No conditional writes or race handling (Story 3.3): another Kreis may publish between this check and the merge. Serial publishing (AD-10) and Story 3.3 cover that; this check is about **ids**, not about timing.
- No automatic fix. The command only names the problem and what to do.
- No fid-prefix override mechanism (AD-13 adds one only when a real clash happens).
- `publish-verify`/`ownerConflicts` unchanged (it reports id clashes already published; the new check prevents them). A prefix-equality report in `publish-verify` would be a separate small story.
- The ownership warning (3.1) is independent: it runs earlier (`checkOwnership`) and is unchanged.

### Current state of the files you touch (read before editing)

- `src/cli.ts`, `publish [kreise]` handler (≈ 270–375): inside `try { if( kreise.length > 0 ) { consola.start('Vergleiche Beitrag …'); const results = await dryRun.dryRun(store, kreise, baseDir); const total = …; for( const result of results ) { manifestDiff.formatDiff … } … if( dry ) {…} else {… publishRun …} } if( metadataDir ) {…} } catch( e ) { runError = e }`. Everything after the catch (invalidation, error printing, `process.exitCode = 1`, website check only if `!runError`) already handles a thrown error: **reuse that path, do not add a second one**. The new call is the first statement after `dryRun.dryRun`.
- `src/services/publish/merge/dryRun.ts`: `dryRun(store, requested, baseDir)` returns `KreisDiff[]` with `local` (parsed, hash-verified local manifest) and `remote` (that Kreis's own published manifest or null). `results.map(r => r.local)` is the list for the check. It reads only the Kreis's own remote manifest; the others come from `listRemoteManifests`.
- `src/services/publish/store/manifestStore.ts`: `listRemoteManifests(store)` → `RemoteManifest[]` (`{ kreis, manifest }`, sorted, 4 parallel reads, folders without manifest skipped with a warning, malformed Kreis folder names ignored with a warning). `readRemoteManifest` for single reads. Used already by `tilejsonRun` (Story 2.6).
- `src/services/publish/contribution/contributionManifest.ts`: `ContributionManifest` (`kreis`, `gemeinden:{id,fidPrefix}[]`, `adminIds:string[]` as `"<type>:<id>"`, `bbox`, `tiles`), `adminKey(type,id)`. `src/services/publish/contribution/contribution.ts` `buildKreisManifest` already rejects a `fidPrefix` clash **inside one Kreis** (`areaFid.findPrefixClashes`) and a repeated admin key; across Kreise nothing checks it until this story. `kataster_tile_admin` rows have `type` in (`gemeinde`, `buergermeisterei`, `kreis`) (`tileTables.ts`).
- `src/services/publish/merge/verifyPlan.ts`: `ownerIndex`/`ownerConflicts` show the existing wording style ("Gemeinde x steht in den Manifesten von a, b"); keep consistent, do not import from it (it is a different concern and imports types of tile decoding).
- `src/services/map/kataster/areaFid.ts`: `gemeindePrefix(id)` (first 33 bits of SHA-256), `findPrefixClashes`. The merge layer must not import it (AD-3, `mergeImports.spec.cjs` forbids `#kataster`): compare the stored `fidPrefix` numbers instead.
- `docs/publishing-access.md`: German; contributor part has `### Eigene Kreise eintragen (empfohlen)`; add the new short section after it.

### Architecture compliance

- AD-2: Kreis, Bürgermeisterei, Gemeinde and Flur ids are globally unique; the per-Kreis manifest (ids, fid prefixes, bbox) is the data this check reads. AD-13: two Gemeinde ids with the same prefix are a clash that "merge detects"; this story is that detection (the story title "Id clashes" in the epic). AD-3: the merge layer reads public manifests and the local contribution only, no database. AD-10/AD-15: the manifest is uploaded last, so a clash found before any write leaves the public state untouched.
- German messages, `consola`, path aliases (`#services/…`), namespace imports, no `console.log`, no `database.close()` in handlers (project-context). Domain terms stay German.
- The check is an abort, not a question (no `--yes` bypass): an id clash silently corrupts data (both Kreise would write features with the same owner id and the merge would replace the other's features). Do not add an override flag.

### Previous Story Intelligence

- **3.1** (`74d3297`): decision logic kept pure and `.cjs`-loadable by passing/avoiding `#` imports (`publishConfig.ts`, `publishPolicy.ts` took `validateIds` as input). For `clashPlan.ts` there is nothing to inject: types only. Its review kept finding "uncertain input treated as ok"; here: a manifest that cannot be read or parsed aborts, an empty list of others is fine because that is the known first-publication case, but an **error** while listing never means "no clash". Also: the review flagged branching left untested in `cli.ts`; keep the CLI change to one call.
- **2.7/2.6:** manifests are read with the existing tolerant/strict readers; strict `listRemoteManifests` is the one for "must be correct". AWS in `.env` is production (memory: only read-only/non-mutating tests, ask before any write): the live check in 6.2 is `--dry-run` only.
- **2.2:** the manifest already contains everything (decision there: `adminIds` as `type:id` because the same id may exist for different types). A Bürgermeisterei and a Gemeinde with the same id are therefore **not** a clash; only the same `type:id` is.
- **Deferred (2.2):** "fid prefix uniqueness across Kreise is not checked (belongs to Story 3.2)" — this story closes that item; update `deferred-work.md` is not needed (leave it, the review will).
- Pitfalls: specs load `.ts` through `ts-node` but cannot resolve `#` aliases at runtime; `mergeImports.spec.cjs` scans all files in `publish/merge` for forbidden imports, so a `#utils/database` or `#kataster` import in the new files fails the build.

### Git Intelligence

Recent commits (`74d3297` 3.1, `f8cc5c3` verify/restore, `7b1fb8f`/`d35abea`/`e030667` metadata): small English messages, one commit per story directly on `main` (memory: commit to main only), trailer `Co-Authored-By`. Version stays `0.3.0` (no format change).

### Latest Technical Information

Nothing external is involved (no new library, no new AWS call: `ListObjectsV2` with `Prefix: manifests/` and `Delimiter: /` and `GetObject` of `manifests/<kreis>/manifest.json` are already used by `listRemoteManifests` and permitted by the documented policy: `UebersichtenAllerKreiseLesen` and `AuflistenNurInDenBenutztenOrdnern`). Verify the policy text of `publishPolicy.ts` has `s3:ListBucket` with `s3:prefix` covering `manifests/` and `manifests/*` before relying on it (Story 2.6 relies on the same).

### Open questions for the maintainer (do not block the dev)

- Should a clash between a Kreis and a published manifest that is **older than the local data** (the other Kreis already removed the Gemeinde locally but has not published yet) be a hard abort? Chosen: yes; only the published manifest counts, and the message says whom to ask.
- Should the check also warn when the only reason for a clash is a stale manifest folder of a Kreis that no longer exists? Chosen: no special case; the message names the manifest, the maintainer can delete it.

### Project Context Reference

All rules of `_bmad-output/project-context.md` apply: path aliases (no `../`), namespace imports, `consola` with German messages, no `console.log` in service code, ESM only (the `.cjs` specs are the existing exception), `strictNullChecks` off (guard `null` yourself), no `database.close()` in handlers.

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5

### Debug Log References

- `npm run create`: build OK, 356 specs passing (338 before; +18 incl. `clashPlan.spec.cjs`). One initial failure was a wrong wording expectation in my spec ("gleichzeitig" vs the specified "zusammen veröffentlicht"), fixed in the spec.
- Live, read-only: `genmap publish dortmund --dry-run` printed "Keine Id-Konflikte mit anderen Kreisen (0 andere(s) Manifest gelesen)"; only dortmund is published, so nothing else was read and the clash path was not exercised live.

### Completion Notes List

- `clashPlan.ts` (pure, type-only imports): `findClashes`, `formatClashes`, `summaryError`; compares Gemeinde ids, admin keys (incl. `kreis:<X>` in another manifest), fid prefix numbers (different Gemeinde ids only); never compares a Kreis with itself; published manifests of requested Kreise are ignored in favour of the local ones; two requested Kreise are compared locally (once per pair). Output sorted by code units, truncated at 20 lines.
- `clashRun.ts`: `checkClashes` uses `listRemoteManifests` (strict); read/parse errors propagate with a `publish-verify` hint; progress and success lines live here.
- `cli.ts`: one call right after `dryRun.dryRun`; reuses the `runError` path (also for `--dry-run`).
- Specs: `clashPlan.spec.cjs` (no clash, Gemeinde, Bürgermeisterei, Kreis id, prefix, dedupe, self, requested-Kreis filtering, local-vs-local, moved Gemeinde, determinism, truncation, AC 1 pin); `mergeImports.spec.cjs` read-only list extended.
- Docs: new short section "Id-Konflikte mit anderen Kreisen" in `docs/publishing-access.md`.
- 6.3: no safe end-to-end proof of the abort path against the live bucket exists (it would need a written manifest, forbidden). The abort text is covered by the unit specs; the wiring is a single call. `clashRun` itself has no spec (no mocking pattern in the project).
- No format change, no version bump (0.3.0). Not committed.

### File List

- src/services/publish/merge/clashPlan.ts (new)
- src/services/publish/merge/clashRun.ts (new)
- src/cli.ts
- src/test/clashPlan.spec.cjs (new)
- src/test/mergeImports.spec.cjs
- docs/publishing-access.md
- _bmad-output/implementation-artifacts/sprint-status.yaml
- _bmad-output/implementation-artifacts/3-2-id-clashes-between-kreise-are-detected.md

## Change Log

- 2026-12-02: Story created.
- 2026-12-02: Implemented clash detection (clashPlan, clashRun, CLI wiring, specs, docs); status review.
