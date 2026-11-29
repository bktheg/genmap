---
baseline_commit: 85b8783
---

# Story 2.5: Publish the metadata files with delta upload

Status: done

## Story

As the maintainer,
I want `genmap publish --metadata` to upload the files from `out_metadata/` only when they changed,
so that I can retire the old shell script (until Epic 4 for one person only).

## Acceptance Criteria

1. **Upload to the old keys.** **Given** files in `KATASTER_PATH/out_metadata/`, **when** `genmap publish --metadata` runs, **then** each file goes to the key equal to its file name at the bucket root (`admin.json`, `parzellen_dortmund_1.json`, …, the same keys the frontend `dortmund1826` requests via `VITE_SERVER_URL + '/<file>'`) with `Content-Type: application/json` **and** the SHA-256 of the file bytes is stored as object metadata (`sha256`) and used to skip unchanged files.
2. **Dry run.** **Given** `--dry-run`, **when** it runs, **then** it lists new, changed and unchanged files and writes nothing.
3. **Reminder and changed paths.** **Given** the command output, **when** it finishes, **then** it reminds in German that global files are published by one person until fragments exist (Epic 4), **and** it makes the list of changed paths (new + changed, as CloudFront paths like `/admin.json`) available to the invalidation step of Story 2.6 as a returned value.

Derived from the epic text and the existing system (the dev owns these, they are part of "working end to end"):

4. **Which files.** Every `*.json` file directly in `out_metadata/` is published (the folder holds `admin`, `allparzellen`, `bezeichnungen`, `eigentuemer` plus `parzellen_<gemeinde>_<flur>`, `mutterrollen_<gemeinde>`, `haeuserbuch_<gemeinde>`: 322 files, ~21 MB today). Sub-folders and other extensions are ignored; a name that does not match `^[A-Za-z0-9_.-]+\.json$` is skipped with a German warning naming it (never becomes a key). A missing or empty folder aborts with a German message pointing at `genmap metadata`.
5. **Idempotent.** A second run right after a successful one reports every file as unchanged and writes nothing. An aborted run can be repeated safely.
6. **Safe writes.** Existing objects are replaced with `IfMatch` (the ETag read by the preceding `HeadObject`), new ones created with `IfNoneMatch: '*'`. A conflict (412/409/NoSuchKey) is **not** retried and **not** overwritten: the run aborts naming the key, with a German message "someone else changed this file, run it again". (Story 3.3 deepens this; do not build retry logic here.)
7. **Failures name the key.** A 403 on `HeadObject` is never treated as "file does not exist" (without `s3:ListBucket` S3 answers 403 for a missing key; see Pitfalls): the run stops with `accessCheck.describeReadFailure`. Network errors, write errors: German message naming the object key (`describeWriteFailure`).
8. **Verification.** After writing, every written key is read back (`HeadObject`) and its `sha256` metadata and `ContentLength` compared with what was uploaded; discrepancies are listed and the exit code is non-zero.
9. **Combined with tiles.** `genmap publish <kreise> --metadata` runs the tile publication first and the metadata only if it succeeded; `genmap publish <kreise>` behaves exactly as after 2.4. `genmap publish` with neither kreise nor `--metadata` fails with a German usage message. `--dry-run` and `--yes` apply to both parts.
10. **Policy documented.** `docs/publishing-access.md` lists the IAM statements needed for the delta (see Dev Notes: `GetObject` on the metadata keys, and the key patterns of all metadata file families).
11. **Tests.** Pure helpers have specs (file selection, name validation, classification new/changed/unchanged, changed-path list, plan text); the I/O module is exercised with a folder-backed or in-memory fake S3 (throw-away script, as in 2.4), run for real and reported honestly.

## Tasks / Subtasks

- [x] Task 1: Pure helpers `src/services/publish/merge/metadataPlan.ts` (AC: 1, 2, 3, 4, 5)
  - [x] No `#` imports (a `.cjs` spec cannot load them; see Testing). Functions: `isPublishableName(name)` (regex above), `selectFiles(entries:{name:string, isFile:boolean}[]):{ files:string[], skipped:string[] }` (sorted by code-unit `<`, never `localeCompare`), `classify(local:{sha256}, remote:{sha256:string|null}|null):'new'|'changed'|'unchanged'` (remote object without `sha256` metadata, e.g. uploaded by the old script, counts as `changed`), `changedPaths(plan):string[]` (`'/' + key`, new + changed, sorted), `formatPlan(plan, verbose):string[]` (German lines: counts, first 20 per category, "… und n weitere", like `manifestDiff.formatDiff`), `REMINDER` text.
  - [x] Spec `src/test/metadataPlan.spec.cjs` (see Testing).
- [x] Task 2: Object keys and store functions (AC: 1, 6, 7, 8)
  - [x] `objectKeys.ts`: add `metadataKey(fileName)` (identity; throws on a name that fails `isPublishableName` is NOT needed here, selection already filtered; keep it a one-liner next to the others and add a spec case to `objectKeys.spec.cjs`).
  - [x] New `src/services/publish/store/metadataStore.ts` (`#` imports allowed, thin): `headMetadata(store, key):{ etag, sha256:string|null, contentLength }|null` (`HeadObjectCommand`; `null` on `accessCheck.isNoSuchKey`; other errors → `describeReadFailure`, lower-case `Metadata.sha256`), `writeMetadata(store, key, bytes, sha256, etag|null):'written'|'conflict'` (`PutObjectCommand`: `ContentType: 'application/json'`, `CacheControl: 'no-cache'`, `Metadata:{sha256}`, `IfMatch`/`IfNoneMatch:'*'`, same shape as `tileStore.writePublicTile`; conflict via `accessCheck.isConflict`, other errors `describeWriteFailure`).
  - [x] Check `accessCheck.isNoSuchKey` treats a `HeadObject` 404 (name `NotFound`, no body) as missing; if it does not, fix it there and add a spec case (HeadObject errors carry `name: 'NotFound'` and `$metadata.httpStatusCode: 404`).
- [x] Task 3: Orchestration `src/services/publish/merge/metadataRun.ts` (AC: 1–8)
  - [x] `publishMetadata(store, { dir, dryRun, confirm })` → `{ new, changed, unchanged, written:string[], changedPaths:string[] }`.
  - [x] Steps: read the folder (`fs.readdirSync(dir, { withFileTypes: true })`, guard `ENOENT`), `selectFiles`, warn for skipped; for each file read bytes and hash (`tileStore.sha256Of`), `headMetadata` with `concurrency.forEachLimit(…, 4, …)` (files are up to ~2.4 MB; do not hold all bytes: hash first, re-read the file only when it must be uploaded); classify; print `formatPlan`; if `dryRun` stop here ("Trockenlauf beendet, es wurde nichts geschrieben."); if nothing to write say so; otherwise `confirm()` (same contract as `publishRun`: `--yes` or interactive `y/N`, no TTY → German error, nothing written); write with `forEachLimit(…, 4, …)`; on `conflict` throw the German key-naming error; verify every written key (AC 8); print the reminder.
  - [x] Hash re-check: if the file changed between hashing and upload (re-read bytes hash differs) abort naming the file (Dropbox may touch files; cheap guard).
- [x] Task 4: CLI (AC: 2, 3, 9)
  - [x] `src/cli.ts`: change `publish <kreise>` to `publish [kreise]`, add `--metadata` boolean (German description). Validate: neither given → throw German usage error (caught by the existing `catch`, exit code 1). Keep the whole existing tile block unchanged but run it only `if( argv.kreise )`; then `if( argv.metadata )` run `metadataRun.publishMetadata(store, { dir: path.join(process.env.KATASTER_PATH, 'out_metadata'), dryRun: dry, confirm })` using the **same** `store`, and the same `confirm` closure (extract it so both parts share it; for `publish <kreise> --metadata` without `--yes` the user is asked twice, once per part: acceptable, say so in the dry run text).
  - [x] `readTileCacheSeconds` stays tile-only. `warnAboutOverriddenVariables()` stays called once before the store is created.
  - [x] The final lines: success message with counts, the reminder, and `consola.info('Geänderte Pfade für die Auffrischung der Auslieferung: …')` only in verbose mode (the invalidation itself is Story 2.6; do not call CloudFront here).
- [x] Task 5: Docs (AC: 10)
  - [x] `docs/publishing-access.md`: replace the `MetadatenSchreiben` statement by one granting `s3:GetObject` and `s3:PutObject` on `admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, `parzellen_*.json`, `mutterrollen_*.json`, `haeuserbuch_*.json` (wildcards are valid in the object ARN: `arn:aws:s3:::<PUBLIC_BUCKET>/parzellen_*`). Explain in the plain-German style of the file why reading is needed (compare before uploading). Mention that `publish --metadata` is for one person only until Epic 4. Check the `ListBucket` condition note (see Pitfalls) and adjust the doc if a root-level prefix is needed.
  - [x] Add a short German section on `genmap publish --metadata [--dry-run] [--yes]` to wherever 2.4 documented `publish` (check `README.md` and `docs/`; do not invent a new file).
- [x] Task 6: Verify for real (AC: 1, 2, 5, 8, 11)
  - [x] 6.1 Run `npm run create`; report the number of passing specs.
  - [x] 6.2 Throw-away script (scratchpad, not in the repo) against an in-memory fake S3 honouring `IfMatch`/`IfNoneMatch`/`HeadObject` metadata, against the built `dist/`, with the real `out_metadata` folder (322 files): first run → 322 new; second run → 322 unchanged, no write; change one file → exactly one `changed`; a pre-existing object without `sha256` metadata → `changed`; a conflict on one key aborts naming it; 403 on head aborts, never "new"; skipped names warn.
  - [x] 6.3 `genmap publish --metadata --dry-run` against the real bucket (reads only, safe): report the counts. Expect 322 new or changed (the old script's objects have no `sha256`), not unchanged.
  - [x] 6.4 **Real upload only after the maintainer's explicit go-ahead** (`.env` is production, memory `feedback_live_website`; this overwrites the live metadata the website uses right now). Ask first; suggest comparing the dry run against what the website serves. If approved: run once, then once more (expect 322 unchanged), and report what was and was not run.
  - [x] 6.5 Say in the completion notes whether the first real upload changed content vs. the old script (compare a downloaded `admin.json` with the local file before overwriting, if approved).
- [x] Task 7: Housekeeping
  - [x] Bump nothing (no format change). Update `deferred-work.md` only with real leftovers. Fill the Dev Agent Record and File List honestly.

## Dev Notes

### Scope boundary (what this story does NOT do)

- No CloudFront invalidation and no tilejson (2.6): only **return** the changed paths. No deletion of remote files that no longer exist locally. No fragments, no split files, no new format (Epic 4: the files are uploaded exactly as `genmap metadata` wrote them). No `publish-verify` (2.7). No retry-after-conflict logic and no ownership/Kreis checks (3.1, 3.3). No change to the tile publication, the contribution format, or `genmap metadata` itself. No new `.env` variable.
- The old shell script is **not in this repository** (and not in `dortmund1826` or `transcribe`); its exact `Content-Type`, `Cache-Control` and compression are unknown. Do not look for it in the code; the maintainer retires it by hand once this works. The keys are known from the frontend (`dortmund1826/src/stores/*.ts` request `/admin.json`, `/allparzellen.json`, `/eigentuemer.json`, `/bezeichnungen.json`, `/parzellen_<gemeinde>_<flur>.json`, `/mutterrollen_<gemeinde>.json`, `/haeuserbuch_<gemeinde>.json`, each with `?v=<appVersion>`).

### Current state of the files you touch (read before editing)

- `src/cli.ts` `publish <kreise>` (≈ line 187–260): validates ids, `dryRun.defaultBaseDir()`, `warnAboutOverriddenVariables()`, `s3Client.getStore()`, `dryRun.dryRun(...)`, prints diffs, then either "Trockenlauf beendet" or the real run with a `confirm` closure (`--yes`, else `process.stdin.isTTY` prompt via `consola.prompt`, else a German error), `publishRun.publishRun(...)`, success line, backup info, the info line "tilejson und Metadaten werden erst von späteren Schritten veröffentlicht" (**adjust this line**: metadata is now published by `--metadata`; tilejson still later), `finally { s3Client.destroyStore() }`, `catch` → `consola.error(e.message)`, `process.exitCode = 1`. `publish` has `--dry-run`, `--yes`; `verbose` is global. Preserve all behaviour for the tile part.
- `src/services/publish/store/tileStore.ts`: pattern to copy for `metadataStore.ts` (conditional write, `describeWriteFailure`, `verifyWritten` re-reads the object). `sha256Of`, `TILE_CONTENT_TYPE`.
- `src/services/publish/store/accessCheck.ts`: `isNoSuchKey`, `isConflict` (includes `NoSuchKey`), `describeReadFailure`, `describeWriteFailure` (German, name the key).
- `src/services/publish/store/objectKeys.ts`: constants and key builders; never build keys inline.
- `src/services/publish/store/s3Client.ts`: `getStore()` → `{ config, s3, cloudFront }`; do not change.
- `src/services/utils/concurrency.ts`: `forEachLimit(items, limit, fn)` (first error stops new work).
- `src/services/map/kataster/metadataJsonWriter.ts`: writes `KATASTER_PATH/out_metadata/<file>` via `JSON.stringify(...)`; read-only for this story. Publishing must not import `#kataster/*` (AD-3: `merge/` imports no DB/`map/kataster` module; `mergeImports.spec.cjs` enforces this for `merge/`, so `metadataRun.ts` and `metadataPlan.ts` must stay clean; compute the folder path in `cli.ts` and pass it in).
- `publishConfig.ts`: `PUBLISH_VARIABLES` (mandatory six), `readTileCacheSeconds` (optional, tiles only).

### Design decisions already taken (do not re-open)

- **Delta by stored hash.** Key = file name; `Metadata.sha256` on the object is the SHA-256 of the exact bytes uploaded (AD-5 hashes of stored bytes). No ETag/MD5 shortcut: objects from the old script have no `sha256` and are uploaded once more (one-time cost, ~21 MB).
- **Files are uploaded as they are**, uncompressed (no `Content-Encoding`), `Content-Type: application/json`, `Cache-Control: no-cache` (like the manifests: browsers revalidate by ETag, CloudFront can be refreshed by invalidation in 2.6, and a stale file never outlives a publish). Confirmed by the live check below.
- **Top-level `*.json` only**, filtered by a strict name pattern. No sub-folders.
- **Conditional write, abort on conflict** (AD-10 for global files; retry/proof is Story 3.3). The `HeadObject` ETag is passed back unchanged (it includes quotes).
- **Plan, confirm, write, verify** is the same rhythm as 2.4 (AD-11); metadata writes need no backup folder (the previous content is the output of `genmap metadata` and reproducible). Say so in the completion notes.

### Pitfalls

- `lib` is `es2017`: no `Object.fromEntries`, `Array.prototype.flat`, `replaceAll`. `strictNullChecks` off, `noImplicitReturns` on. Path aliases only (`#services/…`, `#utils/…`), namespace imports, `consola` with German messages, `process.exitCode`, never `process.exit()`. 4-space indent, no semicolons in `publish/` (except `contributionManifest.ts`).
- Specs are `.cjs` and run `.ts` as ESM: a module under test with a `#` import fails to load (`ERR_MODULE_NOT_FOUND`). `metadataPlan.ts` must be import-free; `metadataStore.ts` and `metadataRun.ts` are verified through the throw-away script (as in 2.4).
- `HeadObject` on a missing key without `s3:ListBucket` returns **403**, not 404 (found in 2.3). 403 must stop the run, never mean "new" (the later `IfNoneMatch: '*'` would still protect, but the plan would be wrong). The policy's `ListBucket` has `StringLike s3:prefix` conditions for `tilesets/kataster1826/*` and `manifests/*` only; metadata keys live at the bucket root, so a restricted user may get 403 for a missing metadata key. Check this with the maintainer's key (reads are safe); if the policy needs an extra root-level `ListBucket` prefix (or a condition-less `ListBucket`), document it in `docs/publishing-access.md`. Real restricted-user behaviour cannot be proven now (deferred to Story 3.4); say so in the notes.
- Windows/Dropbox: `out_metadata` lives in Dropbox. Read with `fs.readFileSync`, never move/rename files, tolerate `EBUSY`/`EPERM` with a German error naming the file. File names on disk are case-insensitive on Windows but S3 keys are case-sensitive: use the names exactly as `readdirSync` returns them.
- Do not hold all 322 files in memory; hash, drop, re-read on upload.
- `JSON.stringify` output of `genmap metadata` must be byte-stable between runs, otherwise "changed" appears every time. Verify in 6.2/6.3 by running the dry run twice; if some file flips, report the file (do not fix the writer here, note it in deferred work).
- `HeadObject` returns `Metadata` keys in lower case; `ContentLength` is a number.
- Live website: `.env` is production. Reads and the dry run are free; the first real upload replaces the metadata the site serves **now**. Ask before 6.4.
- The old tile `publish` text says metadata comes later; update it, or the output contradicts the new command.

### Architecture requirements

- AD-3 (merge imports no DB module), AD-5 (byte-stable, hashes of stored bytes), AD-10 (conditional writes on global files), AD-11 (one command, dry run, plan before writes), NFR3 (German, `.env` only, safe to repeat), NFR4 (policy limits writes to metadata paths), FR7 (only changed files uploaded).
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.5, #Additional Requirements; architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-5, #AD-10, #AD-11; docs/out_metadata-file-formats.md §2; docs/publishing-access.md (policy)]

### Testing standards

- Mocha + Chai `expect`, specs `src/test/*.spec.cjs` requiring TypeScript through `ts-node/register`. New spec `metadataPlan.spec.cjs`: name validation (accepts `parzellen_dortmund_1.json`, rejects `a/b.json`, `..json`-style traversal, spaces, `.txt`, upper/lower mix allowed), selection ignores directories and sorts by code units, `classify` for remote `null`, hash equal/different, remote without `sha256`, `changedPaths` prefix `/` and order, `formatPlan` truncation. Extend `objectKeys.spec.cjs` and `accessCheck.spec.cjs` (HeadObject `NotFound`) if touched. `mergeImports.spec.cjs` must still pass.
- No mocking framework, no new test dependency. Deterministic, independent of locale, `KATASTER_PATH` and network. `npm run create` (build + test) is the gate; 239 specs passed after 2.4.
- [Source: project-context.md#Testing Rules]

### Project Structure Notes

- New: `merge/metadataPlan.ts`, `merge/metadataRun.ts`, `store/metadataStore.ts`, spec `metadataPlan.spec.cjs`. Modified: `cli.ts`, `objectKeys.ts`, possibly `accessCheck.ts`, `docs/publishing-access.md`, `README.md` (if it documents `publish`).
- Variance: the epic title says `genmap publish --metadata` without a Kreis; the 2.4 command is `publish <kreise>`, so the positional becomes optional.

### Previous Story Intelligence

- **2.4** (commit `85b8783`): plan → confirm (`--yes`/TTY) → write → verify is the established flow; `forEachLimit`, `tileStore` conditional write pattern, `IfMatch`/`IfNoneMatch` proven against production (throw-away key). Review findings to avoid repeating: runtime-only bugs and ticked tasks that contradict the notes: run 6.2/6.3 for real and report honestly; `forEachLimit` stops after the first failure; no `SlowDown` backoff beyond SDK defaults (deferred).
- **2.3:** `.cjs` specs cannot load `#` imports; use `Object.prototype.hasOwnProperty.call` for name-keyed lookups; validate remote data; throw German errors naming the key outside generic `try/catch` wrappers; 403 vs 404 without `ListBucket`.
- **2.1:** only `.env` credentials; `publish-check` probes write permissions with `IfMatch: '"publish-check"'`. It does **not** probe the metadata keys; consider (optional, small) adding a `s3:GetObject`/`PutObject` probe on a metadata key only if cheap; otherwise leave it and mention it.

### Git Intelligence

Recent commits are small, English, direct to `main`, with the `Co-Authored-By` trailer: `85b8783` (2.4: `publishRun`, `tileStore`, `tileMerge`, `tileCodec`, cli `publish` runs for real), `b42c75b` (dry run), `6b15c91`, `b4b6a64`, `2fa51df`. Extend the style of `85b8783`.

### Latest Technical Information

- `@aws-sdk/client-s3` ^3.1179.0: `HeadObjectCommand` → `{ ETag, ContentLength, Metadata }`; missing key → error `NotFound` (404, no body); `PutObjectCommand` supports `IfMatch`/`IfNoneMatch`; conflict → `PreconditionFailed` (412) or `ConditionalRequestConflict` (409). Node 24, `crypto`/`fs` suffice.
- Frontend requests metadata with `?v=<appVersion>` (cache busting): the query string alone does not make `no-cache` necessary, but it does not make a long `max-age` safe either.

### Verified facts about the live setup (read-only checks, 2026-11-29)

- Objects uploaded by `aws s3 cp --recursive` have **no** `Cache-Control`, `Content-Type: application/json`, no `Content-Encoding`, no `sha256` metadata (HeadObject on `admin.json`).
- The CloudFront distribution uses the managed cache policy **CachingOptimized** (`658327ea-f89d-4fab-a63d-7e88639e58f6`: min 1 s, default 24 h, max 1 year), `Compress` is on (the site answers with `br`/gzip). The query string is **not** part of the cache key (`?v=1` and `?v=zzz` returned the same cached copy), so the frontend's `?v=<appVersion>` does not bust the cache.
- Consequence: without an invalidation a changed metadata file stays up to 24 h at the edge. With `Cache-Control: no-cache` on the object CloudFront keeps it only the 1 s minimum, so a new upload becomes visible almost at once even before Story 2.6 adds the invalidation. Browsers revalidate with the ETag (cheap 304). This confirms the chosen `no-cache`.
- The IAM user in `.env` could read the distribution configuration; a restricted contributor user probably cannot (not needed by the code).

### Open questions for the maintainer (do not block the dev)

- Allowing `publish <kreise> --metadata` in one call (chosen: yes, tiles first).
- The IAM policy uses name patterns such as `parzellen_*` (one line instead of 268 single entries). Technical detail for `docs/publishing-access.md`, no decision needed from the maintainer.

### Project Context Reference

All rules of `_bmad-output/project-context.md` apply: path aliases (no `../`), namespace imports, `consola` with German messages, no `database.close()` in handlers, ESM only (the `.cjs` specs are the existing exception), no relative imports between source files, no `console.log`.

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5

### Debug Log References

- `npm run create`: build clean, 248 specs passing (239 before, 9 new: `metadataPlan.spec.cjs` x5, `objectKeys` extended; `accessCheck` already covered HeadObject `NotFound`).
- Throw-away script (deleted afterwards) against `dist/` with an in-memory fake S3 (honours `IfMatch`/`IfNoneMatch`/HeadObject metadata) and a copy of the real `out_metadata` (322 files): dry run writes nothing; first run 322 new written; second run 322 unchanged, 0 PUTs; one appended byte gives exactly one changed (and its `/path`); remote object without `sha256` counts as changed; 412 on PUT aborts naming the key; stale ETag (`IfMatch`) aborts, no overwrite; 403 on HeadObject aborts with the German permission message, never counted as new; bad names, `x.txt`, `sub.json/` folder ignored; declined confirm writes nothing; missing folder points at `genmap metadata`. All 12 checks OK.
- `genmap publish --metadata --dry-run` against the real bucket (HeadObject only, nothing written): 0 new, 322 changed, 0 unchanged, no 403 for missing keys with the maintainer's key. As expected: the old script's objects have no `sha256` metadata.
- `genmap publish` without arguments: German usage error, exit code 1 via the existing catch.

### Completion Notes List

- Implemented `metadataPlan.ts` (pure, import-free), `metadataStore.ts` (HeadObject/conditional PutObject, `Cache-Control: no-cache`, `Metadata.sha256`), `metadataRun.ts` (plan, confirm, write with 4 parallel, hash re-check before upload, read-back verification of sha256 and size, returns `changedPaths` for Story 2.6), CLI `publish [kreise] --metadata` (tiles first, same store, shared confirm; asks once per part without `--yes`, the CLI says so), `metadataKey` in `objectKeys.ts`, `docs/publishing-access.md` (GetObject+PutObject on all file families with wildcards, ListBucket/403 caveat, short command section; README has no `publish` section, so nothing added there).
- The old tile-only info line was adjusted (tilejson later, metadata via `--metadata`).
- No backup folder for metadata writes: the previous content is reproducible by `genmap metadata`.
- Byte stability of `genmap metadata` output was not re-checked by regenerating twice (not run).
- Optional `publish-check` probe for metadata keys not added.
- **6.4 done (maintainer approved):** real upload: 322 changed (0 new), verification passed; second run: 322 unchanged, nothing written. **6.5:** before uploading, the live `admin.json`, `allparzellen.json`, `bezeichnungen.json`, `eigentuemer.json` differed from local (sizes 83227 vs 83226 etc.; the live set was an older generation), `mutterrollen_dortmund.json` same size but different bytes. Live objects had no `Cache-Control`/`Content-Encoding`. Restricted-user 403 on a missing key cannot be proven now (Story 3.4).

### File List

- src/services/publish/merge/metadataPlan.ts (new)
- src/services/publish/merge/metadataRun.ts (new)
- src/services/publish/store/metadataStore.ts (new)
- src/services/publish/store/objectKeys.ts (modified)
- src/cli.ts (modified)
- src/test/metadataPlan.spec.cjs (new)
- src/test/objectKeys.spec.cjs (modified)
- docs/publishing-access.md (modified)
- _bmad-output/implementation-artifacts/sprint-status.yaml (modified)

### Change Log

- 2026-11-29: Added `genmap publish --metadata` with delta upload by stored SHA-256 (Story 2.5), real upload done.

### Review Findings

- [x] [Review][Decision→Patch] Resolved: allowlist of known families. Root-level key collisions: every `*.json` in `out_metadata/` goes to a bucket-root key, so a stray local file (e.g. `index.json`, `manifests.json`) could overwrite another root object. Options: (a) keep as is, (b) allowlist of the known families (`admin`, `allparzellen`, `bezeichnungen`, `eigentuemer`, `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*`), (c) denylist of reserved names. AC4 currently says every `*.json`. (blind+edge)
- [x] [Review][Decision] Resolved: ran genmap metadata twice, see last patch item. Task 6.3 is ticked, but the Completion Notes say byte stability of `genmap metadata` output was not re-checked (Pitfalls require running it twice). Options: run it twice now and compare, or untick and accept the risk that unchanged files re-upload. (auditor)
- [x] [Review][Patch] `formatPlan` never lists unchanged files without `--verbose` (only the count), contradicting AC2 and Task 1 ("first 20 per category") [src/services/publish/merge/metadataPlan.ts:57]
- [x] [Review][Patch] If one write fails/conflicts, the error loses the list of already-written files and they are not read back (AC8); report written/remaining names and verify the written ones before rethrowing [src/services/publish/merge/metadataRun.ts:79]
- [x] [Review][Patch] Non-TTY without `--yes` fails only after the tiles were already written (confirm is checked lazily); check up front when `!dry && !yes` [src/cli.ts:210]
- [x] [Review][Patch] `KATASTER_PATH` unset with `--metadata` gives a cryptic TypeError from `path.join`; throw a clear German message [src/cli.ts:214]
- [x] [Review][Patch] Nits: unused `PlanEntry` type; `byCodeUnit` duplicated (export it from metadataPlan and reuse) [src/services/publish/merge/metadataPlan.ts:3, src/services/publish/merge/metadataRun.ts:65]
- [x] [Review][Defer] `docs/publishing-access.md` ListBucket policy JSON still restricts prefixes while the prose says unconditioned `ListBucket` is needed for first-time metadata keys [docs/publishing-access.md] — deferred, spec allows proof in Story 3.4
- [x] [Review][Defer] Remote metadata files that no longer exist locally are neither reported nor removed [src/services/publish/merge/metadataRun.ts] — deferred, not in AC
- [x] [Review][Defer] No rollback/backup for partially written metadata, no checksum sent on PUT [src/services/publish/store/metadataStore.ts] — deferred, belongs to Story 3.3
- [x] [Review][Patch] Implement the allowlist of known metadata file families (admin, allparzellen, bezeichnungen, eigentuemer, parzellen_*, mutterrollen_*, haeuserbuch_*) in `selectFiles`/`isPublishableName`; other `*.json` names are skipped with the German warning [src/services/publish/merge/metadataPlan.ts:24]
- [x] [Review][Patch] Byte stability (genmap metadata run twice, 2026-11-29): 321 of 322 files identical, `eigentuemer.json` differs between runs (order from `mutterrolle.getAllEigentuemer()` not deterministic), so it re-uploads on every publish and breaks AC5 for that file; sort deterministically in `writeMutterrollenEigentuemer` [src/services/map/kataster/metadataJsonWriter.ts:291]
