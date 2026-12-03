---
baseline_commit: 6db6bef0deaf03135cf3e780e09c0383819d790e
---
# Story 3.3: Shared objects are written with conditional writes

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As the maintainer,
I want shared files written only if nobody changed them since I read them,
so that two overlapping publications never silently lose each other's update.

## Acceptance Criteria

From the epic (`epics.md` Story 3.3):

1. **Conditional writes.** **Given** a final tile that already exists, **when** it is merged and written, **then** the write sends `If-Match` with the ETag read before the merge; a new tile is written with `If-None-Match: *` **and** the same applies to `tilejson.json` and the global metadata files.
2. **Re-merge and retry.** **Given** the store answers `412 Precondition Failed` or `409 Conflict`, **when** the write is attempted, **then** the public tile is re-read, the features of the published Kreis are merged into it anew, and the write is retried up to three times **and** after the third failure the run aborts naming the object key.
3. **tilejson recompute.** **Given** the write of `tilejson.json` fails with `412`, **when** the retry runs, **then** the manifests of all Kreise are read again and `bounds` is recomputed before the next write.
4. **Concurrency test on a test endpoint.** **Given** a test endpoint (`S3_ENDPOINT`, optional, path-style addressing) that supports conditional writes, **when** two publications of different Kreise touch the same tile or the tilejson concurrently, **then** the final tile and the tilejson contain the data of both Kreise.
5. **Skip without support.** **Given** the test endpoint does not support conditional writes, **when** the concurrency test runs, **then** it is skipped with an explanatory message and does not fail.

Derived from the existing system (the dev owns these; most of AC 1–3 already exists, see Dev Notes "What is already there"):

6. **tilejson ETag is read before the manifests (race fix).** Today `tilejsonRun.publishTilejson` lists the manifests first and reads the tilejson ETag (`headObject`) **afterwards**. If another contributor writes a new tilejson between the two reads, our write carries the *new* ETag, succeeds, and overwrites their `bounds` with ours, computed from a manifest list that lacks their Kreis: exactly the lost update this story forbids. Per attempt the order must be: `headObject(TILEJSON_KEY)` → `listRemoteManifests` → compute → classify → conditional write with the ETag from that first head. Everything else in the function (dry run, `unchanged`, `onWritten`, read-back check, German messages) stays.
7. **Attempt count aligned with the AC.** Tiles use `MAX_ATTEMPTS = 5` today (`publishRun.ts`); set it to **3** (three write attempts in total; the third conflict aborts), the same as `tilejsonRun.ts`. The abort message keeps naming the key (`objectKeys.tileKey(tile)`) and the count, and still says the manifest was not published. Do not change the retry logic itself (re-read via `computeTile` with the same `involvedByTile` entry, backup replaced by the re-read bytes, re-check of all invariants).
8. **Metadata files: conditional, no blind retry.** `publish --metadata` already writes each file with `IfMatch` (ETag from the plan's `headMetadata`) or `IfNoneMatch: '*'` and aborts on a conflict with a German message naming the file. **Keep that**: a metadata file is a whole file owned by one person until Epic 4 (there is nothing to merge, a retry would overwrite the other person's version). Only check that the message also says that nothing was overwritten and what to do (re-run `genmap metadata` / ask who published). The `If-Match` part of AC 1 is satisfied by the existing code; pin it in the fake-store spec (AC 11).
9. **`S3_ENDPOINT` (optional, test only).** New optional `.env` setting, not part of `PUBLISH_VARIABLES` (those are mandatory). `publishConfig.readS3Endpoint(env):string|null` (pure, like `readTileCacheSeconds`): empty/missing → `null`; otherwise must match `^https?://[^/\s]+/?$` (scheme + host[:port], no path), else a German error naming `S3_ENDPOINT`. Stored as `PublishConfig.s3Endpoint` (null by default). `createS3Client` uses `endpoint: config.s3Endpoint` **and** `forcePathStyle: true` when set, otherwise exactly the current AWS endpoint (`https://s3.<region>.amazonaws.com`, no path style). The CloudFront client is **not** affected. The Story 2.1 rule stays: the SDK must never pick up `AWS_ENDPOINT_URL*` or a profile; `S3_ENDPOINT` is our own variable, read only from our config.
10. **A set `S3_ENDPOINT` is always visible.** Every command that builds the store (`getStore()` path: `publish`, `publish-check`, `publish-verify`, `publish-restore`) prints one German warning when `S3_ENDPOINT` is set, e.g. `S3_ENDPOINT ist gesetzt: es wird NICHT der echte Speicher verwendet, sondern <url> (nur für Tests).` A stray test setting must never be mistaken for a real publication. Put the line where the store is created once (e.g. in `getStore()` via `consola.warn`, or in the CLI helper that calls it) — one place, not per command.
11. **Always-on spec of the conditional-write paths (no endpoint needed).** New `src/test/conditionalWrites.spec.cjs` that loads the **built** modules from `dist/` (`await import(pathToFileURL(...))`, because `tileStore`, `publishRun`, `tilejsonRun` use `#` aliases that `.cjs` specs cannot `require`; `npm run create` builds before testing; if the `dist` file is missing the spec fails with "bitte zuerst npm run build"). It uses an in-memory fake S3 (`store.s3.send` dispatching on `command.constructor.name`, honouring `IfMatch`/`IfNoneMatch` with 412, `IfMatch` on a missing key → `NoSuchKey`, ETags changing on every write) and proves:
    - `writePublicTile`: existing tile → `IfMatch` with the ETag read; new tile → `IfNoneMatch: '*'`; 412 and 409 (`ConditionalRequestConflict`) → `'conflict'`; 403 → German error naming the key.
    - `writeMetadata`/`writeObject`: same header rules.
    - `publishRun`, two Kreise A and B touching one shared tile: A's `confirm` callback (called after phase 1, before any write) runs B's complete `publishRun` first; A's write then gets 412, re-reads, re-merges and the final tile holds the features of **both** Kreise; the run succeeds with A's manifest written.
    - Three consecutive conflicts on a tile (fake forces 412) → error naming `tilesets/kataster1826/<z>/<x>/<y>.pbf`, no manifest written.
    - `publishTilejson`: per attempt the tilejson `HeadObject` is sent **before** the `ListObjectsV2` of `manifests/` (command order recorded by the fake); a manifest of a second Kreis added **after** our listing (via the test hook of AC 12) plus a foreign tilejson write → our write gets 412, the next attempt lists again and the final `bounds` is the union of both Kreise; three conflicts → error naming `tilesets/kataster1826/tilejson.json`.
12. **Test hook for the tilejson interleave.** `TilejsonOptions.afterManifests?:(attempt:number) => Promise<void>`, called right after the manifests were listed and the bounds computed, before the write. Production code never sets it. It exists so that both specs can force "someone else publishes between our read and our write" deterministically (with the old order of AC 6 the spec must fail: the dev verifies this once by temporarily swapping the order back, and says so in the completion notes).
13. **Endpoint concurrency spec (AC 4, 5).** New `src/test/concurrentPublish.spec.cjs`, skipped (`this.skip()` with a printed reason) unless `S3_ENDPOINT` is set **in the process environment** (mocha never loads `.env`; do not add dotenv to the spec). Safety: it refuses to run (fails) if the endpoint host ends with `amazonaws.com` or `cloudfront.net`; it uses `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` from the environment, `AWS_REGION` default `us-east-1`, bucket `S3_TEST_BUCKET` default `genmap-concurrency-test`, creates the bucket if missing and deletes only objects under `tilesets/kataster1826/` and `manifests/` of **that** bucket before each case. Support probe first: `PutObject` of a probe key with `IfNoneMatch: '*'` twice; if the second does not answer 412/409 (or `IfMatch` with a wrong ETag is accepted), skip with `Der Test-Speicher unterstützt kein bedingtes Schreiben (If-Match/If-None-Match), Test übersprungen.` Cases: (a) the forced interleave of AC 11 for one shared tile, against the real endpoint; (b) A and B run `publishRun` + `publishTilejson` **truly concurrently** (`Promise.all`) on fixtures sharing one tile; afterwards the tile decodes and holds the features of both Kreise, the tilejson `bounds` is the union of both manifests' `bbox`. Both use the same fixture builder as AC 11 (shared helper file, see Tasks).
14. **No behaviour change on AWS.** Without `S3_ENDPOINT` the S3 client options are byte-for-byte what they are today (pin with a pure spec of a small `s3ClientOptions(config)` helper if you extract one; otherwise state it in the notes). Manifests stay unconditional (only the owner writes `manifests/<kreis>/`, AD-15). `publish-restore` already writes conditionally: unchanged.
15. **Docs.** `.env.example`: commented `# S3_ENDPOINT=` with a German one-line note "nur für Tests, z. B. http://localhost:9000; leer lassen für den echten Speicher". `docs/publishing-access.md`: two or three German sentences in the contributor part: the warning "wurde zwischenzeitlich verändert … Versuch n von 3" means someone else published at the same time, genmap merges again by itself; if it aborts after three attempts, simply run `genmap publish` again later; publish one Kreis list at a time. The full test-endpoint setup is Story 3.4's documentation, do not write it here beyond one sentence pointing to the spec.
16. **Build and tests green.** `npm run create` passes (spec count before this story: 356). No output format changes → no version bump (stays 0.3.0).

## Tasks / Subtasks

- [x] Task 1: `S3_ENDPOINT` config (AC 9, 10, 14)
  - [x] 1.1 `publishConfig.ts`: `readS3Endpoint(env)` (pure, German error), `s3Endpoint:string|null` in `PublishConfig`, filled in `readPublishConfig`. Strip one trailing `/`.
  - [x] 1.2 `s3Client.ts` `createS3Client`: `endpoint: config.s3Endpoint || 'https://s3.' + config.region + '.amazonaws.com'`, `forcePathStyle: !!config.s3Endpoint`. CloudFront client untouched.
  - [x] 1.3 One German warning when set (AC 10), one place.
  - [x] 1.4 `src/test/publishConfig.spec.cjs`: missing/empty → null; `http://localhost:9000` ok; trailing slash stripped; path, no scheme, spaces → error naming `S3_ENDPOINT`; `readPublishConfig` without `S3_ENDPOINT` → `s3Endpoint === null`.
- [x] Task 2: tilejson race fix and hook (AC 3, 6, 12)
  - [x] 2.1 `tilejsonRun.ts`: per attempt `const remote = await metadataStore.headObject(...)` **first**, then `computeBounds`, then `options.afterManifests?.(attempt)`, then render/hash/classify/write with `remote.etag`. Keep a comment why the head comes first (non-obvious).
  - [x] 2.2 Dry run: the order change is harmless (read-only); keep the dry-run result identical.
- [x] Task 3: tile attempts (AC 2, 7) — `publishRun.ts` `MAX_ATTEMPTS = 3`; message unchanged apart from the count. Check `consola.warn('… (Versuch n von 3)')` still reads right.
- [x] Task 4: metadata conflict message (AC 8) — `metadataRun.ts`: extend the conflict text: nothing was overwritten, re-run later or ask who published the file. No retry.
- [x] Task 5: fixtures + fake S3 helper (AC 11, 13)
  - [x] 5.1 `src/test/support/publishFixtures.cjs` (no `describe`, so mocha loading it is harmless): `loadDist(relPath)` (dynamic import from `dist/`, clear error if missing), `fakeS3()` (in-memory: `GetObject`, `HeadObject`, `PutObject`, `DeleteObject`, `ListObjectsV2` with `Prefix`/`Delimiter`/`CommonPrefixes`; conditional headers; `failNext(key, n)` to force conflicts; records `{ name, key }` per call), `makeKreis(baseDir, kreis, gemeinde, fidPrefix, tiles)` writing contribution tiles (`tileCodec.encodeTile` + `tileBytes.gzipTile`) and `manifest.json` (`contributionManifest.buildManifest` + `manifestText`) under `<baseDir>/<kreis>/`, so `dryRun.dryRun(store, [kreis], baseDir)` produces real `KreisDiff`s. Use distinct Gemeinde ids, admin ids, fid prefixes and a `bbox` per Kreis; one tile (e.g. `10/530/340`) shared by both.
  - [x] 5.2 Store object for publishRun: `{ config: { publicBucket, ... , s3Endpoint: null }, s3: fake, cloudFront: null }`; backups into a temp dir (`fs.mkdtempSync(os.tmpdir())`), removed after the spec.
- [x] Task 6: `src/test/conditionalWrites.spec.cjs` (AC 11, 12) — the cases listed in AC 11. Assert on decoded features (gemeinde values of both Kreise present in the shared tile), not on bytes alone.
- [x] Task 7: `src/test/concurrentPublish.spec.cjs` (AC 4, 5, 13) — real `S3Client` built through dist `s3Client.createS3Client` with a config object pointing at `S3_ENDPOINT`; safety refusal for AWS hosts; probe/skip; cases (a) and (b); clean only the two prefixes of the test bucket.
- [x] Task 8: Docs (AC 15).
- [x] Task 9: Verification (AC 16). Honest reporting: tick only what ran.
  - [x] 9.1 `npm run create`; record the spec count (356 before) and that `concurrentPublish` was skipped (or ran).
  - [x] 9.2 Prove AC 12's claim once: swap the tilejson order back temporarily, the spec fails; restore. Note it.
  - [x] 9.3 Run the endpoint spec against a local MinIO under **Podman** (installed on the maintainer's machine; Docker is not). On Windows the Podman VM must be running first: `podman machine start` (if `podman machine list` shows none, `podman machine init` once). Then `podman run -d --name genmap-minio -p 9000:9000 quay.io/minio/minio server /data` (default credentials `minioadmin`/`minioadmin`). Run the specs with the variables set **only for that command** (bash: `S3_ENDPOINT=http://localhost:9000 AWS_ACCESS_KEY_ID=minioadmin AWS_SECRET_ACCESS_KEY=minioadmin npm test`; PowerShell: set `$env:` values, run `npm test`, then remove them, so the production `.env` values are never shadowed in a later `genmap` call). Report whether the probe passed and both cases ran. Afterwards `podman rm -f genmap-minio`. If the container cannot start, say so; do **not** point the spec at AWS. Record the working commands in the Completion Notes: Story 3.4 documents the test endpoint for contributors and reuses them.
  - [x] 9.4 Live and read-only only (AWS in `.env` is **production**): `genmap publish dortmund --dry-run` still works without `S3_ENDPOINT` and prints no endpoint warning; tilejson line unchanged. Never a real `publish`.

### Review Findings

- [x] [Review][Patch] Read-back check after a write accepts a superset (decided D1=1): when the stored tile differs, decode it and accept it if it holds every feature of our Kreise; for tilejson accept bounds containing ours [src/services/publish/merge/publishRun.ts:364, src/services/publish/merge/tilejsonRun.ts:69]
- [x] [Review][Patch] Skip the CloudFront invalidation when `S3_ENDPOINT` is set, with a German info line (decided D2=1, intent of AC 9 over its letter) [src/cli.ts:360]
- [x] [Review][Patch] Docs paragraph is wrong: metadata aborts and does not re-merge (AC 8), and a tilejson abort happens after the manifest was already published [docs/publishing-access.md:131]
- [x] [Review][Patch] Endpoint probe fails instead of skipping when the store rejects conditional headers with a status other than 412/409; the probe object leaks [src/test/concurrentPublish.spec.cjs:41]
- [x] [Review][Patch] `HeadBucket` catch-all turns 403/network errors into a misleading `CreateBucket` [src/test/concurrentPublish.spec.cjs:111]
- [x] [Review][Patch] Endpoint spec AWS guard can be bypassed (trailing-dot FQDN, `amazonaws.com.cn`, `on.aws`, no scheme) and skips `readS3Endpoint`; also refuse `S3_TEST_BUCKET` equal to `AWS_PUBLIC_BUCKET` [src/test/concurrentPublish.spec.cjs:92]
- [x] [Review][Patch] `readS3Endpoint` accepts userinfo, query, fragment and invalid ports, and accepts AWS hosts, so the "not the real store" warning can lie [src/services/publish/store/publishConfig.ts:63]
- [x] [Review][Defer] Specs run against a stale `dist/` when `npm test` runs without a build (only a missing file is detected) [src/test/support/publishFixtures.cjs:12] — deferred, pre-existing
- [x] [Review][Defer] No backoff or jitter between conflict retries (3 attempts in lockstep under real contention) [src/services/publish/merge/publishRun.ts:17] — deferred, pre-existing
- [x] [Review][Defer] `publishMetadata` conflict path (new text, no retry) is not spec-tested; only store-level headers are pinned [src/services/publish/merge/metadataRun.ts:98] — deferred, pre-existing

## Dev Notes

### What is already there (read before editing — do not rebuild it)

- **Tiles (AC 1, 2): implemented in Story 2.4.** `publishRun.computeTile` reads the public tile with its ETag (`tileStore.readPublicTile`, throws if S3 sends no ETag), merges and checks in phase 1; phase 2 writes with `tileStore.writePublicTile(..., plan.etag, ...)` → `IfMatch` for existing, `IfNoneMatch: '*'` for new; deletes with `deletePublicTile(..., etag)` (`IfMatch`). `'conflict'` (412, 409 `ConditionalRequestConflict`, `NoSuchKey` on `IfMatch`, see `accessCheck.isConflict`) → `computeTile` again for that tile (re-read + re-merge of **all** requested Kreise touching it + all invariant checks), backup replaced, retry; exhausted → German error with the key, manifest not written. The only change here is `MAX_ATTEMPTS` 5 → 3 (AC 7).
- **Proven on production in 2.4 (8.4):** `IfNoneMatch: '*'` on an existing key → 412; stale `IfMatch` → 412; conditional delete honoured. So no live write test is needed or allowed here.
- **tilejson (AC 1, 3): implemented in Story 2.6**, with one ordering bug (AC 6). The recompute loop already re-lists `manifests/` on each attempt (`computeBounds` inside the loop) and stops after 3.
- **Metadata (AC 1): implemented in Story 2.5** (`metadataRun.publishMetadata`, `metadataStore.writeMetadata`), conditional, abort on conflict. 2.6's story fixed the decision "Metadata files stay abort on conflict (3.3)"; AC 8 confirms it.
- **Manifests** are written unconditionally by design (only the owner writes `manifests/<kreis>/manifest.json`, AD-15). Not a shared object; do not change.
- **Restore** (`restoreRun.ts`, 2.7) writes conditionally already.

So the real work is: the tilejson order fix (a genuine lost-update race), the attempt count, the optional test endpoint, and **automated proof** (fake-store spec always, endpoint spec when available). Earlier stories proved conditional writes only with throw-away scratch scripts (2.4 Completion Notes, 2.6 Task 9.2); this story turns that into repo specs.

### Why the tilejson order matters (AC 6)

Current per attempt: `listRemoteManifests` → render → `headObject(tilejson)` → write `IfMatch: etag`. Interleaving: A lists {A}; B publishes manifest B and tilejson {A,B} (ETag e1); A heads → e1; A writes {A} with `IfMatch: e1` → **accepted**, B's bounds lost. With the head first, A's ETag is e0, its write gets 412 and the next attempt lists {A,B}. Correctness argument: every contributor writes its manifest before its tilejson step (`publishRun` phase 4, then `cli.ts` calls `publishTilejson`), so whichever tilejson write lands last was computed from a listing taken after its own ETag read, which includes every manifest written before any tilejson it could have overwritten.

### Files to touch

- `src/services/publish/store/publishConfig.ts` — pure, no imports, loadable from `.cjs` specs; add `readS3Endpoint` next to `readTileCacheSeconds`.
- `src/services/publish/store/s3Client.ts` — `createS3Client`, `getStore`. Keep the explicit `endpoint` (2.1 Task 7.2: leaving it unset let `AWS_ENDPOINT_URL` redirect traffic).
- `src/services/publish/merge/tilejsonRun.ts` — reorder + hook.
- `src/services/publish/merge/publishRun.ts` — `MAX_ATTEMPTS`.
- `src/services/publish/merge/metadataRun.ts` — conflict text.
- `src/test/support/publishFixtures.cjs`, `src/test/conditionalWrites.spec.cjs`, `src/test/concurrentPublish.spec.cjs`, `src/test/publishConfig.spec.cjs` (extend).
- `.env.example`, `docs/publishing-access.md`.
- `src/cli.ts` only if the AC 10 warning is placed there.

Must be preserved: `mergeImports.spec.cjs` rules (no `database`/`#kataster`/`contribution.ts`/`tileExporter`/`gemeindeType` imports in `publish/merge`; verify/plan modules have no write commands). `tilejsonRun` stays free of `map/kataster` (the CLI injects `renderTilejson`; the specs inject a trivial renderer, e.g. `bounds => JSON.stringify({ bounds })`).

### Testing notes and pitfalls

- `.cjs` specs `require` `.ts` files through ts-node only when those files have **no `#` imports** (tileMerge, tileCodec, publishConfig, contributionManifest, tileBytes are fine). `tileStore`, `metadataStore`, `publishRun`, `tilejsonRun`, `dryRun`, `s3Client` need `dist/` via dynamic `import()` (ESM from CommonJS works in Node 24; `dist/package.json` carries the `imports` map). Do not mix: fixture tiles encoded with the `src` codec and decoded by `dist` code are compatible (same libraries), but prefer loading everything from `dist` inside these two specs for consistency.
- `ts-node/register` must not try to compile the dist `.js` files (it only handles `.ts` by default); if mocha complains, load via `import()` which bypasses `require` hooks.
- The fake S3: ETag values with quotes (`'"' + n + '"'`) like S3; `GetObject` returns `Body.transformToByteArray()`; `HeadObject` returns `Metadata` lower-case keys (`sha256`); errors as objects with `name` and `$metadata.httpStatusCode` (412 `PreconditionFailed`, 409 `ConditionalRequestConflict`, 404 `NoSuchKey`, 403 `AccessDenied`) so `accessCheck` classifies them like real SDK errors.
- `publishRun` writes backups and `run.json` under `options.backupRoot`: always pass a temp dir.
- The forced interleave via `confirm` is deterministic: `confirm` is called after phase 1 (ETags read) and before phase 2 (writes) — the exact window AD-10 protects.
- Concurrency limit 8 in `publishRun`: with one or two tiles that is irrelevant.
- Endpoint compatibility: MinIO documents `If-Match`/`If-None-Match` on PutObject; the probe (AC 13) decides at runtime, so any S3-compatible server works or is skipped. AWS returns 412 for a failed condition and may return 409 for concurrent conditional requests (both are `'conflict'` already).
- Never use the production `.env` in specs. The endpoint spec reads only the process environment and refuses AWS hosts.

### Architecture compliance

- AD-10: conditional writes (`If-Match` on the ETag read, `If-None-Match: *` for creation), 412 → re-read, re-merge, retry; contributors publish one at a time (docs sentence). AD-15: manifest last, merge idempotent, tile left without features deleted (conditionally). AD-3: merge layer imports no DB. AD-5: the merged tile stays canonical, so re-merging after 412 is safe. AD-11: config only from `.env`; the new optional `S3_ENDPOINT` does not read any AWS profile and never changes the CloudFront client. Consistency conventions: bounded retries, abort naming the key, German `consola` messages.
- Project context: path aliases, namespace imports, `consola` (no `console.log` in service code; the specs may print the skip reason via mocha), German messages, 4-space indent, ESM in `src`, `.cjs` only for specs.

### Previous Story Intelligence

- **3.2** (`6db6bef`): kept logic pure and `.cjs`-loadable; reviews repeatedly flagged "uncertain input treated as ok" and untested CLI branching — keep CLI changes minimal; an endpoint that cannot prove support is a **skip**, never a pass.
- **2.4**: the 412 path and backup replacement exist and were scratch-tested; 2.4 review: missing ETag must never become an unconditional write (already guarded). Store functions could not be spec-tested because of `#` imports — the `dist` import approach of this story is the answer; mention it in the notes as the pattern for later stories.
- **2.6**: tilejson content is a pure function of the manifests and the code, so recomputing after 412 is always safe.
- **2.1**: explicit `endpoint` is required; `AWS_ENDPOINT_URL*` must stay ignored. The new variable must not be named `AWS_ENDPOINT_URL*` (the SDK would read that itself).
- Deferred items this story touches: "Metadata writes … send no `ChecksumSHA256` on PUT; post-write verification compares only our own sha256 (Story 3.3)" — out of scope here unless trivial; leave it deferred and say so. "No retry/backoff for S3 `SlowDown`/503" stays deferred.

### Git Intelligence

One commit per story on `main` (memory: commit to main only, never branch), English message, `Co-Authored-By` trailer. Recent: `6db6bef` (3.2), `74d3297` (3.1), `f8cc5c3` (2.7). Version 0.3.0 unchanged (no format change).

### Latest Technical Information

- AWS S3: conditional writes on `PutObject` with `If-None-Match: *` and `If-Match: <etag>`; a failed condition is `412 Precondition Failed`; concurrent conditional requests on the same key can return `409 ConditionalRequestConflict`, retry recommended. Installed `@aws-sdk/client-s3` ^3.1179.0 exposes `IfMatch`/`IfNoneMatch` on `PutObjectCommand` and `IfMatch` on `DeleteObjectCommand` (verified in 2.4).
- `forcePathStyle: true` is the S3Client option for path-style addressing (needed by MinIO and most local S3 servers).
- MinIO supports `If-Match`/`If-None-Match` on PutObject; behaviour of the community server should still be checked by the probe.

### Open questions for the maintainer (do not block the dev)

- "Retried up to three times, after the third failure abort": implemented as **three write attempts in total** (as tilejson already does). If you meant one attempt plus three retries, change `MAX_ATTEMPTS` to 4 in both places.
- Metadata files keep "abort on conflict" instead of retry (nothing to merge until Epic 4). Confirm.
- ~~Is Docker/MinIO available?~~ Answered 2026-12-03: Podman is installed; 9.3 runs MinIO under Podman.

### Project Structure Notes

- New spec helper under `src/test/support/` (new folder; the mocha glob `src/test/**/*.cjs` loads it, harmless without `describe`).
- No new runtime dependency.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 3.3] ACs; NFR5.
- [Source: _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-10, #AD-15, #AD-11, Consistency Conventions (Errors)]
- [Source: _bmad-output/implementation-artifacts/2-4-merge-your-features-into-the-public-tiles.md] conditional tile writes, 8.4 production proof.
- [Source: _bmad-output/implementation-artifacts/2-6-tilejson-cloudfront-invalidation-and-a-website-check.md] AC 8 tilejson recompute.
- [Source: _bmad-output/implementation-artifacts/2-1-publishing-access-configured-only-through-env.md] explicit endpoint, Task 7.2.
- [Source: src/services/publish/merge/publishRun.ts, tilejsonRun.ts, metadataRun.ts; src/services/publish/store/tileStore.ts, metadataStore.ts, s3Client.ts, publishConfig.ts, accessCheck.ts]
- AWS conditional writes: https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html
- MinIO conditional writes: https://www.min.io/blog/leading-the-way-minios-conditional-write-feature-for-modern-data-workloads

### Project Context Reference

All rules of `_bmad-output/project-context.md` apply: path aliases (no `../` in `src`), namespace imports, `consola` with German messages, ESM only (the `.cjs` specs are the existing exception), `strictNullChecks` off (guard `null` yourself), no `database.close()` in handlers.

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5 (claude-sonnet-5-5)

### Debug Log References

- Red phase: the 6 new `publishConfig` specs failed (`readS3Endpoint`/`s3EndpointOptions` not a function) before the implementation.
- AC 12 proof (9.2): with `headObject(TILEJSON_KEY)` moved back after the listing, `conditionalWrites.spec.cjs` fails 2 of 12: the order case (`ListObjectsV2` before `HeadObject`) and the lost-update case (only one attempt, the write with the fresh ETag is accepted and B's bounds are lost). Order restored, rebuilt, 12/12 green.
- Python edits normalised CRLF to LF once; original line endings restored per file (tilejsonRun/publishConfig/s3Client/publishConfig.spec are CRLF, publishRun/metadataRun LF), diffs are minimal.

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created
- **Task 1 (AC 9, 10, 14):** `publishConfig.readS3Endpoint(env)` (pure; empty → null; `^https?://[^/\s]+$` after stripping one trailing `/`; German error naming `S3_ENDPOINT`), `PublishConfig.s3Endpoint`, and a pure `s3EndpointOptions(config)` used by `createS3Client`: without `S3_ENDPOINT` exactly `{ endpoint: 'https://s3.<region>.amazonaws.com' }` (no `forcePathStyle` key, pinned by spec), with it `{ endpoint, forcePathStyle: true }`. CloudFront client untouched. The warning `S3_ENDPOINT ist gesetzt: es wird NICHT der echte Speicher verwendet, sondern <url> (nur für Tests).` is printed once in `getStore()`, the one place every store command (`publish`, `publish-check`, `publish-verify`, `publish-restore`) goes through.
- **Task 2 (AC 3, 6, 12):** `publishTilejson` now heads the tilejson first, then lists manifests, then calls the test hook `afterManifests(attempt)`, then renders/classifies/writes with the ETag of that first head. Comment explains why. Dry-run result unchanged (verified live, see 9.4).
- **Task 3 (AC 7):** tile `MAX_ATTEMPTS` 5 → 3; messages unchanged apart from the count (`Versuch 1 von 3`, `Versuch 2 von 3`, then the abort naming the key, "3 Mal", manifest not published).
- **Task 4 (AC 8):** metadata conflict text now: `… gerade geändert. Die Datei wurde nicht überschrieben. Bitte später "genmap metadata" und den Befehl erneut ausführen oder klären, wer die Datei veröffentlicht hat.` No retry.
- **Task 5/6 (AC 11):** `src/test/support/publishFixtures.cjs` (dist loader with "bitte zuerst npm run build" error, in-memory fake S3 with conditional headers, forced 412/409/403 via `failNext`, call recording, Kreis fixtures written with the real codec/manifest code so `dryRun` produces real `KreisDiff`s). `conditionalWrites.spec.cjs`: 12 specs (tile and metadata header rules, 412/409 → conflict, 403 → German error with key; publishRun interleave via `confirm` keeps both Kreise' features (asserted on decoded `gemeinde` values); 3 conflicts → abort naming `tilesets/kataster1826/10/530/340.pbf`, no manifest; 2 conflicts then success; tilejson head-before-list order per attempt; tilejson lost-update interleave → bounds union; 3 tilejson conflicts → abort naming `tilesets/kataster1826/tilejson.json`). **Pattern for later stories:** store/run modules with `#` imports are spec-tested by `import()`ing them from `dist/` (see `loadModules`).
- **Task 7 (AC 4, 5, 13):** `concurrentPublish.spec.cjs`: skipped with a printed reason when `S3_ENDPOINT` is not in the process environment; refuses (fails) for `*.amazonaws.com`/`*.cloudfront.net` (verified: fails before any request); creates the bucket if missing; probe (`IfNoneMatch: '*'` twice, `IfMatch` with a wrong ETag) → skip with the specified German message if not supported; cleans only `tilesets/kataster1826/` and `manifests/` of the test bucket; cases (a) forced interleave and (b) truly concurrent `Promise.all` of publishRun + publishTilejson for two Kreise.
- **9.1:** `npm run create` green: **378 passing, 2 pending** (the endpoint spec, skipped without `S3_ENDPOINT`). Baseline measured with the test changes stashed was **360** (the story's 356 predates the 3.2 review fixes); +18 from this story (6 publishConfig, 12 conditionalWrites).
- **9.3 deviation — MinIO not available, ran against Adobe S3Mock instead:** Podman 5.8.3, `podman machine start` worked. Pulling MinIO failed on every source: `quay.io/minio/minio` (latest and `RELEASE.2025-04-22T22-12-26Z`) → `unauthorized`, `docker.io/minio/minio` (latest and the same release tag) → `requested access to the resource is denied` (MinIO no longer distributes community images). Since the probe decides support at runtime, I used `docker.io/adobe/s3mock:latest` (accepts any credentials). **Probe passed** (S3Mock answers 412 to both conditions) and **both cases (a) and (b) ran and passed**, 4 runs in a row. Never pointed at AWS. Working commands for Story 3.4 (bash):
  - `podman machine start`
  - `podman run -d --name genmap-s3mock -p 9090:9090 docker.io/adobe/s3mock:latest`
  - `S3_ENDPOINT=http://localhost:9090 AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test npx mocha -r ts-node/register src/test/concurrentPublish.spec.cjs` (or `npm test` with the same prefix)
  - `podman rm -f genmap-s3mock`
  - Story 3.4 should decide whether S3Mock is the documented test endpoint or another MinIO source (e.g. a self-built image).
- **9.4 (live, read-only):** `genmap publish dortmund --dry-run` without `S3_ENDPOINT`: works, no endpoint warning, `neu: 0, geändert: 0, unverändert: 4364, entfernt: 0`, `tilejson: geändert`, 1 invalidation path. The same dry run with the pre-story code (src stashed, rebuilt) printed the identical tilejson lines, so `geändert` is the existing production state, not caused by this story. With `S3_ENDPOINT=http://localhost:1` the warning appears and the request goes to localhost (connection refused), nothing to AWS. No real `publish` was run.
- Deferred, unchanged: metadata PUTs still send no `ChecksumSHA256`; no retry/backoff for `SlowDown`/503. Open questions from the story stay open for the maintainer (3 attempts in total; metadata abort instead of retry). No format change → version stays 0.3.0.

### File List

- `src/services/publish/store/publishConfig.ts` (modified)
- `src/services/publish/store/invalidation.ts` (modified, review)
- `src/services/publish/store/metadataStore.ts` (modified, review)
- `src/services/publish/merge/tileMerge.ts` (modified, review)
- `src/services/publish/merge/tilejsonPlan.ts` (modified, review)
- `src/cli.ts` (modified, review)
- `src/test/tileMerge.spec.cjs` (modified, review)
- `src/test/tilejsonPlan.spec.cjs` (modified, review)
- `src/services/publish/store/s3Client.ts` (modified)
- `src/services/publish/merge/tilejsonRun.ts` (modified)
- `src/services/publish/merge/publishRun.ts` (modified)
- `src/services/publish/merge/metadataRun.ts` (modified)
- `src/test/publishConfig.spec.cjs` (modified)
- `src/test/support/publishFixtures.cjs` (new)
- `src/test/conditionalWrites.spec.cjs` (new)
- `src/test/concurrentPublish.spec.cjs` (new)
- `.env.example` (modified)
- `docs/publishing-access.md` (modified)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (modified)
- `_bmad-output/implementation-artifacts/3-3-shared-objects-are-written-with-conditional-writes.md` (this story)

## Change Log

- 2026-12-03: Story created.
- 2026-12-03: Implemented: tilejson ETag read before the manifest listing (lost-update race fix) with test hook, tile attempts 5 → 3, clearer metadata conflict text, optional `S3_ENDPOINT` test endpoint with path style and a visible warning, fake-store spec of all conditional-write paths, endpoint concurrency spec (ran against S3Mock; MinIO images unavailable), docs. Status → review.
- 2026-12-03: Code review: 7 patches applied. Read-back after a write accepts a concurrent re-merge (tile: features of our Kreise unchanged, `tileMerge.checkOwnedKept`; tilejson: stored bounds contain ours, `tilejsonPlan.boundsContain`); no CloudFront invalidation and no website check when `S3_ENDPOINT` is set; `readS3Endpoint` parses the URL and refuses AWS hosts (`isAwsHost`); endpoint spec: guard via `isAwsHost`/`readS3Endpoint`, refuses `S3_TEST_BUCKET == AWS_PUBLIC_BUCKET`, probe skips on 400/501 and always removes its object, `HeadBucket` creates only on 404; docs paragraph corrected (metadata aborts, tilejson abort after the manifest). `npm run create`: 388 passing, 2 pending; endpoint spec against S3Mock (Podman) 3/3 green. 3 items deferred. Status → done.
