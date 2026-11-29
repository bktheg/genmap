---
baseline_commit: 6b15c91
---

# Story 2.3: Compare with the published state in a dry run

Status: done

## Story

As the maintainer,
I want `genmap publish <kreis>[,…] --dry-run` to show which tiles of my Kreise changed since the last publication,
so that I see the effect before anything is written.

## Acceptance Criteria

1. **Given** the contribution exists locally (`KATASTER_PATH/out_kreise/<kreis>/` with `manifest.json`), **when** `genmap publish <kreise> --dry-run` runs, **then** the local `manifest.json` is compared with `manifests/<kreis>/manifest.json` in the public bucket, **and** each tile is classified as new, changed, unchanged or removed, grouped by Kreis, with counts, **and** nothing is written or deleted (no `PutObject`, `DeleteObject`, CloudFront call, and no file or folder is created or changed locally).
2. **Given** no manifest exists yet for a Kreis (`NoSuchKey`), **when** the dry run runs, **then** every local tile counts as new **and** the German output says it is a first publication.
3. **Given** a network error on one request, **when** the retries are exhausted, **then** the run aborts naming the object key, with a German message, exit code 1.

Added by this story (not in the epic text, needed so the dry run is honest and safe to build 2.4 on): a Kreis without a local contribution, a stale or tampered contribution, an unreadable remote manifest and `publish` without `--dry-run` all stop with a German message (see Design decisions).

## Tasks / Subtasks

- [x] Task 1: Pure object-key helpers `src/services/publish/store/objectKeys.ts` (AC: 1)
  - [x] No imports. `TILESET_PREFIX = 'tilesets/kataster1826/'` (moved from `accessProbe.ts`, which now imports it), `MANIFEST_PREFIX = 'manifests/'`, `manifestKey(kreis) = 'manifests/<kreis>/manifest.json'`, `tileKey(tile) = 'tilesets/kataster1826/<z>/<x>/<y>.pbf'` for a `"z/x/y"` tile key.
  - [x] Move `CONTRIBUTION_FOLDER = 'out_kreise'` and `MANIFEST_FILE = 'manifest.json'` from `contribution.ts` into `contributionManifest.ts` (exported); `contribution.ts` imports them from there. Reason: `publish/merge` must not import `contribution.ts` (it imports the database and `map/kataster`, AD-3).
- [x] Task 2: Pure comparison `src/services/publish/merge/manifestDiff.ts` (AC: 1, 2)
  - [x] No `#` imports and no SDK/DB import (a `.cjs` spec must be able to `require` it). Declare the few structural types it needs itself (or use `import type` from the pure `contributionManifest.ts` only if that works for the `.cjs` spec; otherwise keep it self-contained).
  - [x] `parseManifest(text:string, source:string):ContributionManifest`: `JSON.parse`; German `Error` naming `source` (a local path or an S3 key) for: invalid JSON, not an object, `manifestVersion !== 1` (a number above 1: a newer genmap wrote it, please update genmap; anything else: "unbekanntes Format"), `kreis` not a string, `tiles` not an object, a tile key not matching `^\d+/\d+/\d+$`, a hash not matching `^[0-9a-f]{64}$`, `gemeinden`/`adminIds` not arrays. The first problem found is enough, but always name `source`.
  - [x] `compareManifests(local, remote|null):ManifestDiff` returns `{ firstPublication:boolean, tiles:{ new:string[], changed:string[], unchanged:string[], removed:string[] }, gemeinden:{ added:string[], removed:string[] }, adminIds:{ added:string[], removed:string[] }, fidPrefixChanged:string[] }`. `new` = in local, not in remote; `changed` = both, different hash; `unchanged` = both, same hash; `removed` = in remote, not in local. With `remote == null`: `firstPublication = true`, all local tiles `new`, everything else empty (do not report all Gemeinden as "added"). Tile lists are sorted numerically by `z`, `x`, `y` (not as strings), id lists by code unit (`a < b`, never `localeCompare`). `fidPrefixChanged` = Gemeinde ids present on both sides with a different `fidPrefix` (informational; real clash detection is Story 3.2).
  - [x] `summarize(diff)` helper returning the four counts, used by the CLI output.
  - [x] Throws if `local.kreis !== remote.kreis` (a manifest under `manifests/X/` that claims another Kreis; German message naming the key).
- [x] Task 3: Local contribution reader `src/services/publish/merge/localContribution.ts` (AC: 1)
  - [x] Imports only `fs`, `path`, `sha256Hex`/`MANIFEST_FILE` from `contributionManifest`, `parseManifest`, and `objectKeys`. No `database`, no `#kataster/…` (AD-3; the import test of Story 2.4 will cover the whole `merge/` folder).
  - [x] `readLocalContribution(baseDir, kreis)`: the folder `baseDir/<kreis>` must exist and contain `manifest.json`, otherwise `Für den Kreis "<kreis>" gibt es keinen Beitrag in <folder>. Bitte zuerst "genmap publish-prepare <kreis>" ausführen.` Resolve and check containment in `baseDir` even though the id is already validated by `validateKreisIds`.
  - [x] The manifest's `kreis` must equal the requested id.
  - [x] Integrity check: for every tile in the manifest the file `<z>/<x>/<y>.pbf` exists and its SHA-256 equals the manifest value; no `.pbf` file exists that the manifest does not list. Report all problems (cap at 10 names plus "und n weitere"), then abort: `Der Beitrag von Kreis "<kreis>" stimmt nicht mehr mit seiner manifest.json überein (<n> Abweichungen: …). Bitte "genmap publish-prepare <kreis>" erneut ausführen.` About 4400 files / 25 MB take a second or two: hash file by file, never hold all files in memory. An OS error on one file (`EBUSY`, `EPERM`, Dropbox) is reported with the file name.
- [x] Task 4: Remote manifest reader in the store (AC: 1, 2, 3)
  - [x] `src/services/publish/store/manifestStore.ts` (SDK and `#` imports, verified manually): `readRemoteManifest(store, kreis):Promise<ContributionManifest|null>`. One `GetObjectCommand` for `manifestKey(kreis)`, body via `await response.Body.transformToString('utf-8')`, then `parseManifest(text, key)`. `NoSuchKey` (or a 404 that is not `NoSuchBucket`) returns `null`. Extract that test from `checkReadObject` in `accessProbe.ts` into a pure `isNoSuchKey(error)` in `accessCheck.ts` and use it in both places.
  - [x] Every other failure becomes an `Error` from a new pure `describeReadFailure(key, error)` in `accessCheck.ts`: German text that names the object key and reuses `classifyAwsError` + `problemMessage` (`denied` → "Es fehlt die Berechtigung: Lesen von <key>"; `network`, `invalid-key`, `wrong-secret`, `clock`, `region`, `expired`, `no-bucket` as today; `unknown` → `Unerwarteter Fehler beim Lesen von <key> (<name>, HTTP <status>)`). For `network` the message must also contain the key (AC3). A 403 is never treated as "no manifest yet": S3 answers 403 instead of 404 when `s3:ListBucket` is missing, and treating it as a first publication would make the dry run lie.
  - [x] The client already retries (`maxAttempts: 3`, timeouts in `s3Client.ts`); do not add a second retry loop. AC3 is satisfied by wrapping the final error. An undefined `Body` is an error.
- [x] Task 5: Orchestration and CLI `publish` (AC: 1, 2, 3)
  - [x] `src/services/publish/merge/dryRun.ts`: `dryRun(store, kreise, baseDir)`: read **all** local contributions first (cheap, no network) so a missing or damaged contribution aborts before any request; then, per Kreis in the given order, read the remote manifest and `compareManifests`. Only `GetObjectCommand` is ever sent.
  - [x] `formatDiff(kreis, diff, verbose):string[]` (pure, in its own file or exported from `manifestDiff.ts`) returns the German output lines so the layout is unit-testable.
  - [x] `src/cli.ts`: new command `publish <kreise>` with option `--dry-run` (boolean) plus the global `--verbose`. Handler: `setLogLevel`, `validateKreisIds`, **first** the `--dry-run` guard, then `warnAboutOverriddenVariables()`, `s3Client.getStore()` in `try`/`finally destroyStore()` (the `publish-check` pattern), on error `consola.error(e.message)` and `process.exitCode = 1` (no stack trace for the user; `consola.debug(e)` for `--verbose`). **Without `--dry-run` the command stops before reading anything**: `Das eigentliche Veröffentlichen ist noch nicht freigeschaltet. Bitte mit --dry-run aufrufen.`, exit code 1. Story 2.4 replaces this guard.
  - [x] No database access: the new modules must not import `contribution.ts`, `gemeindeType` or `tileExporter`; `KATASTER_PATH` is read from `process.env` with the same German error as `prepareContributions`. `database.close()` in the CLI wrapper is harmless without a client (as for `publish-check`).
  - [x] Output (German, `consola`): start line `Vergleiche Beitrag mit dem veröffentlichten Stand (nichts wird geschrieben)`. Per Kreis a heading, then `neu: n, geändert: n, unverändert: n, entfernt: n`. With `firstPublication`: `Kreis <kreis>: Erstveröffentlichung, es gibt noch keinen veröffentlichten Stand; alle <n> Kacheln sind neu`. List the tiles of `neu`, `geändert` and `entfernt` as `neu 14/8530/5451` etc., up to 20 per category with `… und n weitere (alle mit --verbose)`; with `--verbose` list every tile including `unverändert`. Under the counts print Gemeinde and admin id differences (`Gemeinden hinzugekommen: …`, `Gemeinden entfallen: …`, same for `adminIds`) only when non-empty, and a `consola.warn` when `fidPrefixChanged` is non-empty. Totals over all Kreise when more than one. Final line: `Trockenlauf beendet, es wurde nichts geschrieben.`
- [x] Task 6: Tests (AC: 1, 2, 3)
  - [x] `src/test/manifestDiff.spec.cjs`: `parseManifest` happy path and each rejection (message names the source); `compareManifests` for all four classes, numeric tile order (`2/10/1` after `2/9/1`), first publication (`remote == null`: all new, `gemeinden.added` empty), identical manifests (all unchanged, empty id diffs), Gemeinde and admin additions and removals, `fidPrefixChanged`, kreis mismatch throws; inputs are not mutated.
  - [x] `src/test/objectKeys.spec.cjs`: `manifestKey`, `tileKey`, prefix constants (guards the key layout of AD-2/AD-6).
  - [x] `src/test/accessCheck.spec.cjs` (extend): `isNoSuchKey` (404 `NoSuchKey` → true, 404 `NoSuchBucket` → false, 403 → false), `describeReadFailure` names the key for denied, network and unknown.
  - [x] `src/test/localContribution.spec.cjs` with a temp folder from `os.tmpdir()` created and removed inside the test: valid folder, missing folder, missing tile file, wrong hash, extra `.pbf`, manifest of another Kreis. Independent of `KATASTER_PATH`.
  - [x] Formatter spec for `formatDiff`: first-publication line, cap at 20 with the "und n weitere" line, `--verbose` lists unchanged.
  - [x] A spec asserting that no file under `src/services/publish/merge/` imports `database`, `#kataster`, `contribution` or `tileExporter` (read the source text; Story 2.4 reuses and extends it).
- [x] Task 7: Manual verification, reported honestly (AC: 1, 2, 3). **AWS is production: read-only calls only.**
  - [x] 7.1 `npm run create` green (state the test count).
  - [x] 7.2 `node dist/cli.js publish dortmund --dry-run` against the real bucket with the `dortmund` contribution of Story 2.2 (re-run `publish-prepare dortmund` first if `out_kreise/dortmund` is gone). Expected today: first publication, 4364 tiles new (compare with the manifest), exit code 0. Record the output.
  - [x] 7.3 Prove read-only: before and after, `ListObjectsV2` on `manifests/` and `tilesets/kataster1826/` (key count and newest `LastModified`) is unchanged and no new CloudFront invalidation exists (read-only listing). Or run with a throw-away `dist` patch that makes every non-`GetObjectCommand` `send` throw. Say which you did.
  - [x] 7.4 `publish dortmund` without `--dry-run`: German refusal, exit 1, no request sent.
  - [x] 7.5 `publish nonsense --dry-run`, `publish dortmund,,x --dry-run`: German error, no request. `publish arnsberg --dry-run` (valid id, no local contribution): German "bitte zuerst publish-prepare" message before any request.
  - [x] 7.6 Integrity, on a **copy** of the contribution folder (point `baseDir` at the copy, or restore afterwards): change one byte of one tile, delete one tile, add a stray `.pbf`; each gives the German deviation message.
  - [x] 7.7 AC3: one run with an unreachable setup (disconnect the network, or a one-off shell environment variable `AWS_REGION` set to a wrong region; do not edit `.env`): German message naming `manifests/dortmund/manifest.json`, exit 1, no stack trace.
  - [x] 7.8 `changed`, `unchanged` and `removed` cannot be produced against the real bucket without writing a manifest. **Do not write one.** They are proven by the unit tests and by a local run with a fake store whose `send` returns a modified copy of the local manifest (small script in the scratchpad importing the compiled `dryRun`). State this limitation in the Completion Notes; the first real end-to-end check of the changed path happens with Story 2.4.
  - [x] Tick 7.x only for what actually ran (the review of Story 1.6 found ticks that contradicted the notes).
- [x] Task 8: Housekeeping
  - [x] No version bump: no file format changes (`manifestVersion` stays 1). No new dependency. `docs/publishing-access.md` is not touched (the contributor guide is Story 3.5); mention `publish --dry-run` in the Completion Notes only.
  - [x] Do not commit `TODO.txt`, `_bmad-output/`, `docs/`, `public/` unless the maintainer asks (untracked on purpose). Commit to `main` only, English message, `Co-Authored-By` trailer, `npm run create` first.

## Dev Notes

### Scope boundary (what this story does NOT do)

- No write to S3, no `PutObject`/`DeleteObject`, no CloudFront, no local file written. No reading of public **tiles**: the comparison is manifest against manifest. Reading and merging tiles is Story 2.4.
- No `publish` without `--dry-run` (2.4), no ownership warning (3.1), no id-clash detection (3.2; `fidPrefixChanged` is informational only), no metadata files (2.5/Epic 4), no tilejson (2.6).
- No change to the manifest format, the renderer, `publish-prepare` or `publish-check` behaviour (only the moved constants of Task 1).

### Current state of the files you touch (read before editing)

- `src/cli.ts`: commands are chained `.command(...)`. `publish-check` (line ~130) is the pattern for an S3 command: `setLogLevel`, `warnAboutOverriddenVariables()`, `s3Client.getStore()`, work in `try`, `finally { s3Client.destroyStore() }`, `process.exitCode`. `publish-prepare <kreise>` shows the positional. Add `publish <kreise>` after `publish-prepare`, before `.option('verbose', …)`. Preserve all existing commands and the global `--verbose`.
- `src/services/publish/store/s3Client.ts`: `getStore()` builds the S3 and CloudFront clients from `.env` only (`maxAttempts 3`, connection timeout 10 s, request timeout 30 s); missing variables throw the German `readPublishConfig` error. Do not change it.
- `src/services/publish/store/accessProbe.ts`: exports `TILESET_PREFIX` and `PROBE_FILE` (nothing else imports `TILESET_PREFIX`); `checkReadObject` holds the 404/`NoSuchKey` test to extract. Preserve the probes' behaviour and messages (`accessCheck.spec.cjs` stays green).
- `src/services/publish/store/accessCheck.ts`: pure; `classifyAwsError`, `isGlobalProblem`, `describeError`, `problemMessage`. Extend, do not rewrite.
- `src/services/publish/contribution/contributionManifest.ts`: pure; manifest shape `{ manifestVersion:1, kreis, genmapVersion, gemeinden:[{id,fidPrefix}], adminIds:["type:id"…], bbox:[w,s,e,n], tiles:{"z/x/y":sha256} }`, written by `manifestText` (4-space JSON, trailing newline). `adminIds` carry `type:id` (maintainer decision of 2.2); compare them as opaque strings.
- `src/services/publish/contribution/contribution.ts`: defines `CONTRIBUTION_FOLDER` and `MANIFEST_FILE` privately; tile files are `<base>/<kreis>/<z>/<x>/<y>.pbf`, the manifest `<base>/<kreis>/manifest.json`, the base `KATASTER_PATH/out_kreise`.
- New folder `src/services/publish/merge/` (architecture seed): must never import `database`, `map/kataster` or `contribution.ts`.

### Design decisions already taken (do not re-open)

- **The delta is the manifest comparison** (AD-15): `changed` means the SHA-256 of the contribution tile differs from the one in the public per-Kreis manifest, not from the public tile (which may also hold other Kreise's features). The public tile is read only in 2.4.
- **Exactly one object is read per Kreis:** `manifests/<kreis>/manifest.json` in the public bucket. The policy already grants read on `manifests/*`, so no IAM change.
- **403 is an error, 404/`NoSuchKey` means first publication.** See Task 4.
- **`publish` without `--dry-run` refuses** until 2.4 replaces the guard, so a half-working command cannot be used by accident. Deliberate and temporary; say so in the Completion Notes.
- **Listing:** AC 1 says "each tile is listed". A full list of 4364 `neu` lines buries the counts, so the default lists up to 20 per category and `--verbose` lists everything. This is the one interpretation choice in this story; for the literal reading, make the cap unlimited.
- **No database in the dry run** (AD-1: `publish` reads only the local contribution and the public bucket). The Kreis id is validated by format and by the existence of its local contribution folder, not by the Excel definitions.
- **The local integrity check runs in the dry run** because a contribution that no longer matches its manifest makes the output meaningless and would make 2.4 upload wrong hashes.

### Pitfalls

- `lib` is `es2017`: no `Object.fromEntries`, `Array.prototype.flat`, `replaceAll`, `Array.prototype.at`. `strictNullChecks` is off, `noImplicitReturns` is on.
- Sort tiles numerically on `z`, `x`, `y`; the `"z/x/y"` strings sort wrongly as text (`"2/10/1" < "2/9/1"`). Sort ids with `<`/`>` on code units, never `localeCompare` (machine locale; AD-5 spirit).
- `GetObjectCommand`'s `Body` is a stream mixin: use `await response.Body.transformToString('utf-8')`, do not call `.toString()` on it.
- `GetObject` of a missing key without `s3:ListBucket` permission is 403, not 404. The policy in `docs/publishing-access.md` grants `ListBucket` for `manifests/*`, a hand-made policy may not.
- Windows: `path.join`/`path.resolve`; manifest tile keys use forward slashes, split on `/` when building file paths.
- `process.exitCode`, never `process.exit()` (the wrapper must still close the pool). `consola` only, no `console.log`. Messages German; domain terms (`Kreis`, `Gemeinde`, `Kachel`, `Beitrag`) untranslated.
- Hash file by file, do not read all tiles at once.
- The S3 endpoint in `s3Client.ts` is fixed to `https://s3.<region>.amazonaws.com`: for AC3 testing change the region or cut the network, not the code.
- Live website (memory `feedback_live_website`): the AWS account in `.env` is production. Only `GetObject` and read-only `List…` calls while testing. Ask the maintainer before anything that writes.

### Architecture requirements

- AD-1: `publish` reads only the local contribution and the public bucket; it never triggers generation and never opens the database.
- AD-2: manifest key `manifests/<kreis-id>/manifest.json`, lowercase ids without spaces (`validateKreisIds` enforces `[a-z0-9_-]`).
- AD-3: `publish/merge` imports no `database`, no `map/kataster`, no Excel reader, not `contribution.ts`.
- AD-5: comparison by SHA-256 of the stored (gzip) bytes; no mtime; nothing in the output that varies per run is part of any compared data.
- AD-11: one command with `--dry-run`, listing path and action (neu/geändert/unverändert, plus entfernt); credentials only from `.env`.
- AD-15: the per-Kreis manifest is the delta; a tile in the remote manifest but absent locally is `removed` (2.4 rebuilds it without X's features or deletes it).
- Consistency conventions: errors name the object key; `consola`, German.
- [Source: ARCHITECTURE-SPINE.md#AD-1, #AD-2, #AD-3, #AD-5, #AD-11, #AD-15, #Consistency Conventions; epics.md#Story 2.3]

### Testing standards

- Mocha + Chai `expect`, specs `src/test/*.spec.cjs` requiring TypeScript modules through `ts-node/register`. Only modules without `#` imports can be required that way, hence the pure/impure split. No mocking framework, no DB harness, no new test dependency; the SDK part (`manifestStore.ts`, CLI wiring) is verified manually (Task 7). A plain object with a `send` function is fine as a hand-made fake for 7.8. Tests are deterministic and independent of locale, `KATASTER_PATH` and network.

### Project Structure Notes

- New: `src/services/publish/store/objectKeys.ts`, `src/services/publish/store/manifestStore.ts`, `src/services/publish/merge/manifestDiff.ts`, `src/services/publish/merge/localContribution.ts`, `src/services/publish/merge/dryRun.ts` (+ formatter), specs `manifestDiff`, `objectKeys`, `localContribution`, dry-run formatter, merge imports.
- Modified: `src/cli.ts` (`publish`), `accessProbe.ts` (imports `TILESET_PREFIX`, uses `isNoSuchKey`), `accessCheck.ts` (`isNoSuchKey`, `describeReadFailure`), `contributionManifest.ts` and `contribution.ts` (moved constants), `src/test/accessCheck.spec.cjs`.
- Path aliases only (`#services/…`, `#utils/…`), namespace imports for project modules, 4-space indent; follow each file's own style (`contributionManifest.ts` uses semicolons, `accessProbe.ts` and `cli.ts` do not).

### Previous Story Intelligence

- **2.2:** the contribution folder and manifest are byte-stable and verified (4364 tiles for `dortmund`, 25.5 MB, 56 admin ids, hashes re-computed from the files). Reuse `sha256Hex`; do not add a third hashing implementation (2.2's review already noted two). **Admin ids are `type:id` strings**: compare as-is. Only dortmund has done data locally, so a multi-Kreis run (`publish a,b --dry-run`) can be exercised only with a second contribution folder copied under another id and the manifest `kreis` edited by hand, or by unit tests; say which you did.
- `out_kreise` lies in the Dropbox folder, which repeatedly blocks deletes and renames (`EPERM`). The dry run only reads; an `EBUSY` on a file Dropbox is syncing must be reported with the file name, not crash.
- **2.1:** pure modules without `#` imports plus `.cjs` specs; SDK code verified manually; German messages; `process.exitCode`; client destroyed in `finally`; `warnAboutOverriddenVariables()` before `getStore()`. The 2.1 review also found that a missing permission must not be mistaken for success, the same principle as the 403/404 rule here. The failure cases of `publish-check` against real AWS are deferred to Story 3.4 (first restricted IAM user): **do not try to produce permission errors against the production account**; the 403 path is covered by the unit tests of `describeReadFailure`.
- **1.5/1.6/2.2 reviews** repeatedly found runtime-only bugs and ticked tasks that contradicted the notes. There is no SQL here; the equivalent risk is the SDK response shape (`Body`, error `name`/`$metadata`): run 7.2 and 7.7 for real.

### Git Intelligence

Recent commits are small, English, direct to `main`, with the `Co-Authored-By` trailer: `b4b6a64` (`publish-prepare`, contribution and manifest, refactored `tileExporter`), `674e520` (`publish-check`, store, `accessCheck`/`accessProbe`, `publishConfig`), `2fa51df`, `45f3a0e`, `166abfd`. The new code extends the style of `674e520` (CLI wiring, SDK usage, pure helpers with specs). HEAD at story creation: `6b15c91`.

### Latest Technical Information

- `@aws-sdk/client-s3` ^3.1179.0 is installed. `GetObjectCommand` returns `Body` as `SdkStreamMixin` (`transformToString`, `transformToByteArray`). Missing key: error `name === 'NoSuchKey'`, `$metadata.httpStatusCode === 404`. Missing key without `s3:ListBucket`: `AccessDenied`, HTTP 403.
- No new dependency; `@maplibre/vt-pbf`, `@mapbox/vector-tile`, `pbf` arrive with Story 2.4. Node 24 locally; `fs` and `crypto` are enough.

### Project Context Reference

All rules of `_bmad-output/project-context.md` apply: path aliases (no `../`), namespace imports, `consola` with German messages, no `database.close()` in handlers, ESM only, no `require()` in `src/` (the `.cjs` specs are the existing exception), no relative imports between source files.

### Open questions for the maintainer (do not block the dev)

- Is "up to 20 tiles per category, everything with `--verbose`" an acceptable reading of "each tile is listed"? (Chosen: yes.)
- Should `publish` without `--dry-run` refuse until 2.4 (chosen), or accept and ignore the missing flag? Refusing is the safe choice.

## Dev Agent Record

### Agent Model Used

claude-sonnet-5-5

### Debug Log References

- `npm run create`: build clean, 213 passing (0 failing).
- Specs that `require` a `.ts` module run it as ESM, so even a `#services/...` import breaks them. `localContribution.ts` therefore takes `sha256Hex`, `parseManifest` and the manifest file name as a `LocalTools` argument (`dryRun.ts` passes the real ones). The spec passes its own hash and `parseManifest`. No third hashing implementation.

### Completion Notes List

- Implemented `objectKeys`, `manifestDiff` (parse, compare, summarize, `formatDiff`), `localContribution` (integrity check), `manifestStore`, `dryRun`, and the `publish <kreise> --dry-run` command. `isNoSuchKey` and `describeReadFailure` were added to `accessCheck.ts`. `TILESET_PREFIX` moved to `objectKeys.ts`; `CONTRIBUTION_FOLDER` and `MANIFEST_FILE` moved to `contributionManifest.ts`.
- Specs added: `manifestDiff` (incl. `formatDiff`), `objectKeys`, `localContribution`, `mergeImports` (AD-3), plus `accessCheck` extensions.
- 7.2 ran against the real bucket with the `dortmund` contribution: first publication, 4364 tiles new, exit 0. The default output lists 20 tiles per category and "… und 4344 weitere (alle mit --verbose)".
- 7.3 done by the guard approach, not by before/after listings: a script wrapped `store.s3.send` so that every command other than `GetObjectCommand` throws, then ran the real dry run. Result: exactly one request (`GetObjectCommand`) was sent.
- 7.4 `publish dortmund` without `--dry-run`: German refusal, exit 1, no request. 7.5 `publish nonsense --dry-run` and `publish arnsberg --dry-run` give the German "bitte zuerst publish-prepare" message before any request, exit 1. `publish dortmund,,x` is rejected by `validateKreisIds`, exit 1.
- 7.6 ran against a copy of the contribution (a script calling `dryRun` with `baseDir` set to the copy; the CLI could not be pointed at a copy because it reads `KATASTER_PATH` at startup). A changed byte, a deleted tile and a stray `.pbf` each gave the German deviation message.
- 7.7 ran with a one-off `AWS_REGION` in the shell: `eu-central-1` gives the German region message and `xx-nowhere-1` the network message. Both name `manifests/dortmund/manifest.json`, exit 1, no stack trace.
- 7.8: `changed`, `unchanged` and `removed` were not exercised against the real bucket (that would need a write). They were checked with a fake store returning a modified copy of the local manifest: 1 new, 1 changed, 4362 unchanged, 1 removed, plus an `adminIds` difference. Only the unit tests and this fake cover them; the first real check of the changed path comes with Story 2.4.
- Multi-Kreis: only `dortmund` exists locally, so a multi-Kreis run was covered by unit logic only, not run end to end.
- `publish` without `--dry-run` refuses on purpose until Story 2.4. `publish --dry-run` should be mentioned in the contributor guide in Story 3.5 (`docs/publishing-access.md` not touched). No version bump, no new dependency.
- Not committed (the maintainer has not asked).

### File List

- src/services/publish/store/objectKeys.ts (new)
- src/services/publish/store/manifestStore.ts (new)
- src/services/publish/store/accessCheck.ts (isNoSuchKey, describeReadFailure)
- src/services/publish/store/accessProbe.ts (imports TILESET_PREFIX, uses isNoSuchKey)
- src/services/publish/merge/manifestDiff.ts (new)
- src/services/publish/merge/localContribution.ts (new)
- src/services/publish/merge/dryRun.ts (new)
- src/services/publish/contribution/contributionManifest.ts (moved constants)
- src/services/publish/contribution/contribution.ts (uses moved constants)
- src/cli.ts (publish command)
- src/test/manifestDiff.spec.cjs, objectKeys.spec.cjs, localContribution.spec.cjs, mergeImports.spec.cjs (new)
- src/test/accessCheck.spec.cjs (extended)
- _bmad-output/implementation-artifacts/sprint-status.yaml, 2-3-compare-with-the-published-state-in-a-dry-run.md

### Change Log

- 2026-11-29: Story created (ready-for-dev).
- 2026-11-29: Implemented `publish <kreise> --dry-run` (manifest comparison against the public bucket, local integrity check); status review.

### Review Findings

- [x] [Review][Patch] parseManifest does not validate `gemeinden`/`adminIds` elements (`id` string, `fidPrefix` number, adminIds strings): a malformed remote manifest throws a raw TypeError in compareManifests instead of a German message naming the key [src/services/publish/merge/manifestDiff.ts:59-64]
- [x] [Review][Patch] `listPbf` calls `readdirSync` unguarded: an OS error (EBUSY/EPERM, Dropbox) on a folder gives a raw non-German error instead of being collected in the deviation list; also skip symlinked directories [src/services/publish/merge/localContribution.ts:15-20]
- [x] [Review][Patch] Empty-`Body` error is thrown inside the `try`, so the `catch` wraps it in the generic "Unerwarteter Fehler" text; move the check outside the `try` [src/services/publish/store/manifestStore.ts:11-16]
- [x] [Review][Patch] Stray-file check uses `manifest.tiles[tile] === undefined`, so names like `constructor.pbf` at the root are missed; use `Object.prototype.hasOwnProperty.call` (same for the lookups in compareManifests) [src/services/publish/merge/localContribution.ts:65]
- [x] [Review][Patch] Gemeinde/admin id differences are printed after up to 60 tile lines, not "under the counts" as Task 5 requires; move the id block right after the counts line [src/services/publish/merge/manifestDiff.ts:148-174]
- [x] [Review][Patch] Duplicate Kreis ids (`publish a,a`) are processed and totalled twice; dedupe like `prepareContributions` does [src/services/publish/merge/dryRun.ts:24 / src/cli.ts]
