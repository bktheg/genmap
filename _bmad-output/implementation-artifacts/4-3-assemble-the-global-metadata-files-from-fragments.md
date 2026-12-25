---
baseline_commit: da1627849c5bf22d01d7d5516e48e7cea296447a
---

# Story 4.3: Assemble the global metadata files from fragments

Status: done

## Story

As the maintainer,
I want the global metadata files assembled from the fragments of all Kreise,
so that a contributor who owns only some Kreise still publishes correct global files.

## Acceptance Criteria

From the epic (`epics.md` Story 4.3), made concrete by the approved format `docs/metadata-format-v2.md` (Option C, sections 4, 8, 9) and by what Story 4.2 really writes (`out_metadata_kreise/<kreis>/…`, manifest, two-point `bb`/`box`):

1. **Assembly from published fragments, no database.** **Given** the fragments of all Kreise in the public bucket under `metadata/<kreis>/` (default location of the approved format), **when** the assemble step runs, **then** it builds the global files of the approved format from the fragments only: the v2 index `metadata/index.json` (D1) and the four legacy-shaped global files `admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`. It needs no database and no other input. The same step also works on a local folder `out_metadata_kreise/` (same layout), so it can be tested without AWS.
2. **Byte-identical whichever contributor runs it.** **Given** the same set of fragments, **when** the step runs on any machine, in any input order, **then** every assembled file is byte-identical (code unit orders only, never `localeCompare`; no timestamps, no paths, no genmap version; AD-5). The result depends only on the fragment bytes.
3. **Format option `legacy`.** **Given** the format option `legacy`, **when** the step runs for all Kreise, **then** the result equals the global files that `genmap metadata` writes today from a database holding all Kreise, as regression anchor. Because Story 4.2 writes `bb`/`box` as two points, the anchor is **semantic**, not byte-identical: equal after normalising `bb`/`box` of the legacy `admin.json` to the min/max box (`toTwoPointBox`) and sorting all arrays/keys by the code unit orders of `metadataFragments.ts`. The comparison is implemented as a spec (pure functions) and documented for a manual run on real data.
4. **Format option `v2`.** **Given** the format option `v2`, **when** the step runs, **then** it builds only `metadata/index.json`: `{ k, b, g, f, s }` — the union of the Kreis `admin.json` fragments (`k`, `b`, `g`, `f`, two-point `bb`/`box`, untouched) plus `s` = `[{ "k": "<kreis>", "p": "metadata/<kreis>/", "h": "<sha256 of that Kreis' admin.json fragment>" }]` sorted by `k`. `h` is taken from the Kreis manifest (`files["admin.json"]`), not recomputed from a second read. v2 never depends on the legacy files.
5. **Verified reads.** **Given** a fragment file whose bytes do not match the SHA-256 in its Kreis manifest (a publication that is half uploaded, or a damaged object), **when** the step reads it, **then** it aborts with a German message naming the Kreis and the file and saying to repeat later; nothing is assembled from unverified bytes. A Kreis folder without `manifest.json` is skipped with a German warning (as `listRemoteManifests` does for tiles); an unparseable manifest or fragment aborts.
6. **Id clash.** **Given** a Gemeinde id (or Bürgermeisterei id, or Kreis id) appears in two Kreise, **when** the step runs, **then** it aborts and names the id and both Kreise (same wording style as Story 3.2, `clashPlan.formatClash`; the check works on the fragment manifests and `admin.json` fragments, not on the tile manifests).
7. **Consistency of one fragment.** **Given** a Kreis fragment, **when** it is loaded, **then** the step checks that the manifest's `kreis` equals the folder name, that `admin.k` holds exactly that Kreis, that every `admin.b[].k` and every Gemeinde's Bürgermeisterei belongs to it, and that the Gemeinde ids of the manifest equal those of `admin.g`. A violation aborts with a German message naming the Kreis and the problem.
8. **Command for inspection.** A new command `genmap metadata-assemble` writes the assembled files into a local folder for inspection and for the regression run (see Dev Notes "CLI"). It never writes to AWS; with `--source public` it only reads (list and get).
9. **Nothing else changes.** `genmap metadata` (legacy `out_metadata/` and `out_metadata_kreise/`), `genmap publish`, `publish --metadata` and the preview server behave and write exactly as before (byte diff of `out_metadata/` and `out_metadata_kreise/` before and after the change on the same data).
10. **Version.** A new output format (the v2 index and the assembled global files) bumps `package.json` and `package-lock.json` from `0.4.0` to `0.5.0` (memory rule "version on format change").
11. **Quality gate.** `npm run build` and `npm test` pass; the new pure functions and the readers have specs (see Testing). No spec touches the real bucket.

## Tasks / Subtasks

- [x] Task 1: Read the code that this story builds on (AC all; do first)
  - [x] 1.1 Read completely: `src/services/map/kataster/metadataFragments.ts`, `kreisFragmentWriter.ts` (the exact layout, orders, manifest), `src/services/publish/merge/metadataPlan.ts`, `metadataRun.ts`, `clashPlan.ts` (+ `clashRun.ts`), `src/services/publish/store/metadataStore.ts` (`readObject`, `headObject`), `manifestStore.ts` (`listRemoteManifests`: the pattern for listing Kreis folders and tolerating a missing manifest), `objectKeys.ts`, `src/test/metadataFragments.spec.cjs` and `src/test/support/publishFixtures.cjs` (`loadDist`).
  - [x] 1.2 Run `genmap metadata` on the current code and keep a copy of `out_metadata/` and `out_metadata_kreise/` in the scratchpad: baseline for AC 3 (manual regression) and AC 9.
- [x] Task 2: Object keys (AC 1, 4)
  - [x] 2.1 `objectKeys.ts`: `METADATA_PREFIX = 'metadata/'`, `fragmentKey(kreis, name)` = `metadata/<kreis>/<name>`, `METADATA_INDEX_KEY = 'metadata/index.json'`. Do not touch `metadataKey` (legacy root keys, used by Story 2.5). Spec in `objectKeys.spec.cjs` (new keys; legacy `metadataKey` unchanged).
- [x] Task 3: Pure assembler (AC 2, 3, 4, 6, 7)
  - [x] 3.1 New `src/services/publish/merge/metadataAssemble.ts` (pure, no fs, no S3): types `KreisFragment` (`kreis`, parsed `manifest`, parsed `admin`, and for legacy the parsed `allparzellen`, `eigentuemer`, `bezeichnungen`), `checkFragment(f)` (AC 7), `findFragmentClashes(fragments)` + `formatFragmentClash` (AC 6), `assemble(fragments, format)` returning `Map<bucketKey, string>` (see Dev Notes "Assembler"). Reuse `metadataFragments` (`serializeMetadata`, the `slice*` helpers with the set of all Gemeinde ids, `toTwoPointBox` is not needed because fragments already hold two points) and `metadataPlan.byCodeUnit`; do not write another compare or serialiser.
  - [x] 3.2 `assemble` sorts its input by Kreis id first, so the result never depends on the order of the array.
- [x] Task 4: Fragment sources (AC 1, 5)
  - [x] 4.1 `src/services/publish/merge/fragmentSource.ts`: interface `FragmentSource { listKreise():Promise<string[]>, readFile(kreis, name):Promise<Buffer|null> }`; `localSource(dir)` (reads `out_metadata_kreise`), `publicSource(store)` (list `metadata/` with `Delimiter: '/'`, read through `metadataStore.readObject(store, objectKeys.fragmentKey(...))`; the `metadata/index.json` key is not a folder and is ignored; folder names must match `/^[a-z0-9_-]+$/`, others are ignored with a warning as in `listRemoteManifests`).
  - [x] 4.2 `loadKreisFragment(source, kreis, formats)`: reads `manifest.json` first, then only the files the format needs (v2: `admin.json`; legacy: the four global files), verifies each against `manifest.files[name]` (AC 5), parses (German error naming the file on bad JSON), returns `KreisFragment`. `loadAllFragments(source)` lists, loads with concurrency 4 (`#utils/concurrency` `forEachLimit`) and returns the fragments sorted by Kreis id. Keep `loadKreisFragment` independent of `listKreise` so Story 4.4 can combine a local source (own Kreise, just written) with the public source (all others).
- [x] Task 5: Command and local output (AC 8, 9)
  - [x] 5.1 `genmap metadata-assemble` in `src/cli.ts` (see Dev Notes "CLI"); the file writing part goes into a small module (`assembleRun.ts` in `merge/`) that takes the target folder as a parameter, removes only stale files of the files it owns, and is testable on a temp dir.
  - [x] 5.2 German `consola` messages: start, number of Kreise and files, warning that `--source local` with only some Kreise is a partial result.
- [x] Task 6: Tests (AC 11)
  - [x] 6.1 `src/test/metadataAssemble.spec.cjs` (style of `metadataFragments.spec.cjs`, loads from `dist/`): byte-identical output for shuffled input order and for names with umlauts (`Ä` vs `Z`); v2 index shape and `s` (hash from the manifest, sorted); legacy anchor: build fragments from the `legacy()` fixture of `metadataFragments.spec.cjs` with `buildKreisFiles` for all Kreise, assemble `legacy`, compare with `slice*`/`splitAdminByKreis` normalisation of the original (AC 3); clash across two Kreise (Gemeinde, Bürgermeisterei, Kreis id); consistency violations of AC 7; a single Kreis gives a valid result.
  - [x] 6.2 `src/test/fragmentSource.spec.cjs`: `localSource` + `loadKreisFragment` on a temp dir written with `writeKreisFragments` (real writer from Story 4.2): happy path, hash mismatch (change one byte), missing manifest (skipped with warning), bad JSON. `publicSource` with a hand-made stub store (`{ config:{ publicBucket:'b' }, s3:{ send } }` answering `ListObjectsV2Command` / `GetObjectCommand` by inspecting `command.input`): lists only folders, ignores `metadata/index.json`, reads the same bytes as the local source. No real S3, no network.
  - [x] 6.3 `messageWording.spec.cjs` scans `src/services/publish/**`: the new German messages must pass it (plain German, no forbidden technical words).
- [x] Task 7: Manual regression and docs (AC 3, 9, 10)
  - [x] 7.1 With the real local data: `genmap metadata`; `genmap metadata-assemble --source local --format legacy --out <scratchpad>/assembled`; compare with `out_metadata/` using a throw-away script in the scratchpad (not in the repo) that normalises the legacy `admin.json` (`bb`/`box` min/max) and sorts. Record the result and the number of files in the Dev Agent Record. Run `metadata-assemble` twice and diff: identical. Byte diff of `out_metadata/` and `out_metadata_kreise/` against the baseline of 1.2: identical.
  - [x] 7.2 `package.json` and `package-lock.json` to `0.5.0`.
  - [x] 7.3 `docs/metadata-format-v2.md` section 8: one short subsection "Assembly (Story 4.3)" with the command, the index shape and the semantic legacy anchor. Do not change the approved decisions (section 9).

## Dev Notes

### Where this story sits

Epic 4 turns the four global metadata files into per-Kreis fragments. 4.1 fixed the format, 4.2 writes the fragments locally (`out_metadata_kreise/<kreis>/…`, done, commits `87ebd4b`, `29c47e4`, `da16278`). **This story only reads fragments and builds files in memory / in a local folder.** 4.4 uploads fragments to `metadata/<kreis>/` and writes the assembled files with conditional writes; 4.5 adds `--metadata-format` and the legacy `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*` at the root. So here: **no upload, no `publish` change, no `--metadata-format`, no CloudFront, no conditional write, no deletion anywhere in AWS.**

Until 4.4 exists nothing is published under `metadata/`, so a real `--source public` run finds no Kreis and says so. The development and all tests therefore use the local source.

### Binding input

`docs/metadata-format-v2.md`, sections 4 ("Concrete shape of the recommendation"), 5a (v2 runs in parallel; disjoint keys), 8 (consequences, "Fragment manifest") and 9 (D1: index key `metadata/index.json`; D2: per-Gemeinde files live in the Kreis directory; D3: two-point boxes; D5: a Gemeinde never moves between Kreise, so an id in two Kreise is always a clash). Read them before coding.

### What the fragments look like (Story 4.2, binding)

```
out_metadata_kreise/<kreis>/ (published later as metadata/<kreis>/)
    admin.json          { "k":[1 Kreis], "b":[…], "g":[…], "f":[…] }  bb/box already two points; sorted by id (f: Gemeinde id, Flur nr)
    allparzellen.json   { "<gemeinde>": { "<flur>": [ {n,a,p} ] } }
    eigentuemer.json    { "<gemeinde>": [ {id,n} ] }
    bezeichnungen.json  [ {g,f,n,t,l} ]
    parzellen_<g>_<f>.json, mutterrollen_<g>.json, haeuserbuch_<g>.json   (not needed by this story)
    manifest.json       { manifestVersion:1, kreis, gemeinden:[{id,bbox}], files:{ name: sha256 } }
```

All written with `metadataFragments.serializeMetadata` (no indentation, no trailing newline, `null` dropped). Reading is `JSON.parse`; the assembler re-serialises with the same function.

### Assembler (what to build, exactly)

Input: `KreisFragment[]` (already parsed and verified). Output: `Map<bucketKey, string>`.

- **Union of admin** (shared by `v2` and `legacy`): `k` = all Kreis entries sorted by `i`; `b` = all sorted by `i`; `g` = all sorted by `i`; `f` = all sorted by Gemeinde id `g` then Flur nr `n` (number). Entries are copied as they are (`a`, `qv`, `qb`, `qm`, `qg`, `hb`, `bb`, `name`, `qmap`, `box`, `lt`: no change, no rename, no re-rounding).
- **`v2`**: key `metadata/index.json` = serialised `{ k, b, g, f, s }` with `s` as in AC 4. Key order of the object is exactly `k, b, g, f, s`.
- **`legacy`**: keys `admin.json` (the union above, **without** `s`), `allparzellen.json` (Gemeinde ids in code unit order, each value as in its fragment), `eigentuemer.json` (same), `bezeichnungen.json` (all arrays concatenated and sorted with the same comparator as `sliceBezeichnungen`: `metadataFragments.sliceBezeichnungen(all, allGemeindeIds)` does exactly that; reuse it, same for `sliceAllParzellen` and `sliceEigentuemer` with the set of all Gemeinde ids). The bucket keys are the **root** names (these are the keys the live site reads, see `objectKeys.metadataKey`).
- `both` (what Story 4.5 will call) = both maps merged; keys are disjoint by construction.
- The legacy assembled `admin.json` keeps two-point `bb`/`box`: the five-point ring cannot be restored (decision of Story 4.2). The frontend reads both forms (format doc section 6, item 4). Say so in the doc subsection; do not invent a ring.
- The legacy order of the live files (`localeCompare` on names) is **not** reproduced, on purpose: it depends on the machine. Never "fix" the order back to legacy.
- A Kreis with no Gemeinde (empty `g`) must not exist as a fragment (Story 4.2 never writes one); if one is read anyway it is still listed in `k`, `s`, and contributes nothing else. Do not special-case it.
- Zero Kreise → abort with a German message ("Es wurde kein Kreis gefunden …", name the source and, for the local source, the folder; for the public source, the prefix `metadata/` and that Story 4.4 has to publish first).

### Clash check (AC 6)

`clashPlan.findClashes` works on tile manifests (`ContributionManifest`: `gemeinden`, `adminIds`, `fidPrefix`); a fragment manifest has no `adminIds` and no `fidPrefix`, so do not feed it in. Write the small pure check over the loaded fragments instead: for each id kind (Gemeinde ids from `admin.g[].i`, Bürgermeisterei ids from `admin.b[].i`, Kreis ids from `admin.k[].i`) collect the Kreise that hold it; more than one Kreis is a clash. Report every clash, sorted by kind, id, Kreis. Message wording in the style of `clashPlan.formatClash` ("Gemeinde "x" steht in Kreis "a" und in Kreis "b"."), plus one closing sentence: the id has to be renamed in one of the Kreise, then `genmap metadata` and the upload run again. Do not mention "publish-prepare" (that is the tile contribution). No `fidPrefix` check here: the tile step (Story 3.2) already guards it and the fragments carry no fid.

Because D5 says a Gemeinde never moves between Kreise, there is no "moved" hint.

### Reading and verifying (AC 5, 7)

- Order of reads per Kreis: `manifest.json`, then the needed files. A file named in the manifest but missing in the source → abort naming Kreis and file. A needed file that the manifest does not list (e.g. `allparzellen.json` absent from `files`) → abort the same way (the manifest is the authority).
- Hash: `contributionManifest.sha256Hex(bytes)` (reuse, do not add another SHA helper) against `manifest.files[name]`, lower-case compare.
- Manifest shape: check `manifestVersion === 1` (other value → German error telling that this genmap version cannot read it), `kreis` string, `gemeinden` array of `{ id, bbox }`, `files` object. Be strict but readable; no schema library.
- Consistency checks of AC 7 run after parsing, before the clash check.
- Concurrency: at most 4 parallel reads (the S3 client has a request timeout of 30 s and 3 attempts). The published fragments of the largest Kreis are about 2.4 MB (allparzellen) raw; reading everything into memory is fine (the files are small compared with the 24 MB legacy files).
- Reading is the only S3 operation of this story: `ListObjectsV2` with `Prefix 'metadata/'` and `Delimiter '/'` (paged; `ContinuationToken` as in `manifestStore`), and `GetObject`. The restricted IAM user of Story 2.1 may not be allowed to list `metadata/`; if the list is denied, the error comes from `accessCheck.describeReadFailure('metadata/', e)` (existing helper) and the message must not suggest a fix that needs a write. Listing `metadata/` is a new read permission for the policy; add a note to `docs/publishing-access.md` only if the policy text there lists read prefixes (check it; if it does, add `metadata/*` read and mention it in the Completion Notes; do not change `publishPolicy.ts` unless its spec shows the prefix list is generated there — then extend it with a spec, since Story 4.4 needs the same permission).

### CLI

```
genmap metadata-assemble [--source local|public] [--format legacy|v2|both] [--out <folder>]
```

- Description (German, one line): assembles the global metadata files from the per-Kreis fragments and writes them to a local folder (reads only, uploads nothing).
- `--source` default `local`: `KATASTER_PATH/out_metadata_kreise`. `public`: the bucket configured in `.env` (reads only; call `warnAboutOverriddenVariables()` and `s3Client.getStore()` / `destroyStore()` in a `finally` exactly as `publish-verify` does in `cli.ts`).
- `--format` default `both`. `--out` default `KATASTER_PATH/out_metadata_assembled`; a relative `--out` is resolved against the working directory; refuse an `--out` that equals `out_metadata` or `out_metadata_kreise` (they are other commands' output) with a German message.
- Output files: for `v2` `<out>/metadata/index.json`, for `legacy` `<out>/admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json` (the same relative paths as the bucket keys, so Story 4.4 can compare them one to one). Stale files among these five names in `<out>` are removed when the chosen format no longer produces them; nothing else in `<out>` is touched.
- `--source local` with only some Kreise locally: `consola.warn` that the result is partial (names the Kreise found) because the other contributors' Kreise are published, not local.
- Exit code 1 on any error with `consola.error(e.message)`, like the other commands. Register it in `src/cli.ts` with `.command(...)`; the CLI owns `database.close()` as usual (this command never touches the database; do not import the database module).
- yargs `choices` for the two enums; invalid values are rejected by yargs.

### Existing code to reuse, not reinvent

- `metadataFragments.ts`: `serializeMetadata`, `sliceAllParzellen`, `sliceEigentuemer`, `sliceBezeichnungen`, `METADATA_FRAGMENT_FOLDER`, `FRAGMENT_MANIFEST_FILE`, `FragmentManifest`, `LegacyExports`.
- `metadataPlan.byCodeUnit`; `contributionManifest.sha256Hex`; `metadataStore.readObject`; `accessCheck.describeReadFailure`; `concurrency.forEachLimit`; `manifestStore.listRemoteManifests` as the pattern for the folder listing.
- Path aliases `#kataster/…`, `#services/…`, `#utils/…`, namespace imports, no relative imports, `consola` German messages, no `console.log` (project-context). `strictNullChecks` is off: guard nulls by hand (a missing field in a hand-edited fragment must give a German message, not a TypeError).
- Spec modules cannot import `#` aliases themselves; they load compiled modules with `fx.loadDist(...)` as `metadataFragments.spec.cjs` does. Keep the pure module free of imports that fail to load that way (it may import `#kataster/metadataFragments` and `#services/publish/merge/metadataPlan` as `metadataFragments.ts` does today).

### Files this story touches

- NEW `src/services/publish/merge/metadataAssemble.ts` (pure)
- NEW `src/services/publish/merge/fragmentSource.ts` (local and public source, verified loading)
- NEW `src/services/publish/merge/assembleRun.ts` (write the result into the local folder)
- UPDATE `src/services/publish/store/objectKeys.ts` (three new constants/functions; `metadataKey` untouched)
- UPDATE `src/cli.ts` (`metadata-assemble`)
- NEW `src/test/metadataAssemble.spec.cjs`, `src/test/fragmentSource.spec.cjs`; UPDATE `src/test/objectKeys.spec.cjs`
- UPDATE `package.json`, `package-lock.json` (0.5.0), `docs/metadata-format-v2.md` (one subsection), this story, `sprint-status.yaml`
- Possibly `docs/publishing-access.md` (+ `publishPolicy.ts` and its spec) for the `metadata/` read permission, see "Reading and verifying"
- NOT touched: `metadataJsonWriter.ts`, `metadataFragments.ts` (only imported; if a helper has to be exported, export it without changing behaviour and say so), `kreisFragmentWriter.ts`, `mapGenerator.ts`, `metadataRun.ts`, `metadataPlan.ts` (upload; Story 4.4/4.5), the preview server, tiles, `C:\nodeprj\dortmund1826`.

### What must keep working (preserve)

- `genmap metadata` output (both folders) is byte-identical to the baseline; `genmap publish … --metadata` still uploads `out_metadata/` flat and `metadataPlan.REMINDER` (single-person reminder) still appears; it is removed only by Story 4.4.
- The new command works without a database, without `.env` AWS values (for `--source local`) and without `KATASTER_PATH` only if `--out` and the source folder are both given… simplest: `--source local` requires `KATASTER_PATH` (German error as in `publish`), `--source public` requires the AWS configuration (the existing `publishConfig` errors).
- The live website rule: this story needs no write to AWS. `--source public` is a read of the production bucket; do not run it against production during development before Story 4.4 exists (there is nothing to read); use the local source and the stub store.

### Testing

- Mocha `.cjs` specs in `src/test/` that load from `dist/`; run `npm run create` (build then test), because `npm test` alone tests a stale build (known pitfall).
- Pure functions and the filesystem part on a temp dir; the public source with a stub store. No database, no AWS, no `S3_ENDPOINT` needed.
- Manual verification (record in the Dev Agent Record): baseline equal after the change; `metadata-assemble` twice identical; legacy anchor equal on real data; two Kreise present locally (dortmund, bochum) give an index with two `s` entries and a `legacy` result that contains the Gemeinden of both.

### Previous-story intelligence

- Story 4.2 (done): its review shaped what fragments contain — only Gemeinden with local data and `bb`; a Kreis exists only with at least one such Gemeinde; stale Kreis directories are removed; fragments are totally ordered with a content tie-break; `kreisFragmentWriter.ts` takes the folder path (reuse it in the specs to build real fragment folders on a temp dir). The Completion Notes ask Story 4.3 to adapt the legacy anchor to a semantic one (done in AC 3).
- Story 4.2 wrote the Gemeinde clash check off as impossible by construction inside one machine. Across contributors it is real: two contributors can both define the same Gemeinde id in their own Kreis. That is exactly AC 6 here.
- Stories 2.5, 3.3: metadata objects are `no-cache`, carry `x-amz-meta-sha256` (`metadataStore.writeObject`); the same convention applies when Story 4.4 writes what this story assembles. Nothing to do here, but do not invent a different hash form in the assembler.
- Story 3.2: German clash messages, sorted, capped list (`MAX_LISTED = 20` in `summaryError`); use the same cap for the clash list.
- Story 3.5 / messageWording spec: user-facing German must be plain; files under `src/services/publish/**` are scanned for forbidden technical words.

### Git intelligence

Last commits: `da16278`, `29c47e4`, `87ebd4b` (Story 4.2 and its review fixes: `metadataFragments.ts`, `kreisFragmentWriter.ts`, `mapGenerator.ts` with CRLF), `5d243d9` (format doc), `549e872` (contributor guide). `mapGenerator.ts` and `metadataJsonWriter.ts` use CRLF line endings; this story does not touch them, but new files should follow the line endings of their directory neighbours (check `metadataPlan.ts` with `file` or a quick grep before writing) so the diff stays clean. Commit messages are English, imperative, one concern per commit; commit directly to `main` and only when the maintainer asks (memory: commit to main only, never other branches).

### Latest technical information

No new library. Node built-ins (`fs`, `path`) and the already installed `@aws-sdk/client-s3` (`ListObjectsV2Command`, `GetObjectCommand`). `JSON.stringify` enumerates integer-like keys (Flur numbers, Artikel-Nr) in ascending numeric order regardless of insertion order; this is deterministic and already how the fragments are written, so equal input gives equal bytes. Sort explicitly where the order is defined by this story, never rely on object key order for string ids.

### Project rules that apply

- TypeScript ESM, path aliases only, `import * as x`, `noImplicitReturns` on, `strictNullChecks` off.
- German domain terms untranslated (`Gemeinde`, `Flur`, `Kreis`, `Bürgermeisterei`, `Parzelle`, `Eigentümer`, `Bezeichnung`); log and error messages in German; code comments only where non-obvious.
- Live website: AWS in `.env` is production, only read-only access; ask before any write (not needed in this story).

### References

- `_bmad-output/planning-artifacts/epics.md` Epic 4, Story 4.3 (and 4.4, 4.5 as consumers), FR10, NFR1, NFR5
- `docs/metadata-format-v2.md` sections 4, 5a, 8, 9
- `_bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md` AD-5 (byte stability), AD-13/14 (ownership)
- `_bmad-output/implementation-artifacts/4-2-per-kreis-metadata-fragments.md` (Completion Notes, Review Findings)
- `docs/out_metadata-file-formats.md` (legacy format), `_bmad-output/project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5

### Debug Log References

- `npm run create`: 471 passing, 6 pending, 0 failing (before: 470 + the new specs; one existing guard spec adapted, see below).

### Completion Notes List

- New pure `metadataAssemble.ts` (`checkFragment`, `findFragmentClashes`/`formatFragmentClash`/`clashError`, `assemble`), `fragmentSource.ts` (`localSource`, `publicSource`, `loadKreisFragment`, `loadAllFragments`, verified reads with SHA-256 from the Kreis manifest) and `assembleRun.ts` (output folder handling, stale-file removal among the five owned keys). `objectKeys.ts` got `METADATA_PREFIX`, `METADATA_INDEX_KEY`, `fragmentKey` (`metadataKey` untouched).
- New command `genmap metadata-assemble [--source local|public] [--format legacy|v2|both] [--out]`; never imports the database, writes nothing to AWS; `--out` equal to `out_metadata` or `out_metadata_kreise` is refused.
- `checkFragment` also rejects `allparzellen`/`eigentuemer`/`bezeichnungen` data of a Gemeinde that is not in the Kreis (a foreign Gemeinde would otherwise be merged silently); an addition to AC 7. A Kreis-id clash cannot occur through `assemble` because `checkFragment` already requires `admin.k` to hold exactly the folder's Kreis; `findFragmentClashes` still reports it when called directly.
- `docs/metadata-format-v2.md`: subsection "Assembly (Story 4.3)" in section 8. Version `0.5.0` in `package.json` and `package-lock.json`.
- IAM: `publishPolicy.ts` is where the prefix list is generated, so it got a read statement `MetadatenFragmenteLesen` (`s3:GetObject` on `metadata/*`) and `metadata/*` in the `ListBucket` prefix condition; `publishPolicy.spec.cjs` updated; `docs/publishing-access.md` got a note. Story 4.4 needs the write side on top of this. Whoever has an older policy must regenerate it before `--source public` works with a restricted user.
- Deviation: `mergeImports.spec.cjs` (AD-3 guard) forbade every `#kataster` import in `publish/merge`. The new modules import the pure `#kataster/metadataFragments` (as the story prescribes; it imports no database code), so the guard now allows exactly that module and nothing else of `#kataster`.
- Manual run on the real local data (`out_metadata_kreise` with bochum and dortmund): `metadata-assemble --source local --format both` writes 5 files from 2 Kreise (index with two `s` entries, 49 Gemeinden, 272 Fluren); run twice into two folders: all 5 files byte-identical. Legacy anchor with a throw-away script (scratchpad, not in the repo) against the `out_metadata` of the last `genmap metadata` run: admin, allparzellen, eigentuemer, bezeichnungen all EQUAL after normalising (legacy 49 Gemeinden, all with `bb`, assembled 49). `out_metadata_kreise` hash is the same before and after the runs. Task 1.2 baseline: `genmap metadata` was not rerun (this story changes no generation code, the existing output of the last run served as baseline); `out_metadata_kreise` hashed before/after instead.
- Not run: `--source public` against the production bucket (nothing is published under `metadata/` before Story 4.4; stub store specs cover it).

### File List

- NEW `src/services/publish/merge/metadataAssemble.ts`
- NEW `src/services/publish/merge/fragmentSource.ts`
- NEW `src/services/publish/merge/assembleRun.ts`
- UPDATE `src/services/publish/store/objectKeys.ts`
- UPDATE `src/services/publish/store/publishPolicy.ts`
- UPDATE `src/cli.ts`
- NEW `src/test/metadataAssemble.spec.cjs`, `src/test/fragmentSource.spec.cjs`
- UPDATE `src/test/objectKeys.spec.cjs`, `src/test/publishPolicy.spec.cjs`, `src/test/mergeImports.spec.cjs`
- UPDATE `docs/metadata-format-v2.md`, `docs/publishing-access.md`
- UPDATE `package.json`, `package-lock.json` (0.5.0)
- UPDATE `_bmad-output/implementation-artifacts/sprint-status.yaml`, this story

### Change Log

- 2026-12-25: Story 4.3 created (ready-for-dev).
- 2026-12-25: Story 4.3 implemented: fragment sources, assembler, `metadata-assemble` command, policy read statement, version 0.5.0 (review).

### Review Findings

Code review 2026-12-25 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 0 decision-needed (2 resolved), 8 patch (all applied), 0 defer, 15 dismissed.

- [x] [Review][Patch] (decided: option 3) Keep skipping Kreise without `manifest.json` or with an invalid name, but print a summary of the skipped Kreise at the end and exit non-zero. Original finding: A Kreis without `manifest.json` (e.g. mid-publication on the public source) or a folder with an invalid Kreis name is skipped with a warning only. The command exits 0 and writes global files that silently lack that Kreis. AC 5 asks for warn-and-skip, but the result is a quietly incomplete index. Options: (1) keep as specified; (2) abort by default and add `--allow-partial`; (3) keep skipping but exit non-zero or print a summary of skipped Kreise at the end. [fragmentSource.ts:141-145, 47-52]
- [x] [Review][Dismissed] (decided: option 2, code diff accepted as evidence) AC 9 / Task 1.2 / 7.1: the before/after byte comparison of `out_metadata/` and `out_metadata_kreise/` was not done (only a hash of `out_metadata_kreise`). The code touches no generation code, so this is an evidence gap. Options: (1) run `genmap metadata` and compare before marking done; (2) accept the code diff as sufficient evidence.
- [x] [Review][Patch] A duplicate Gemeinde, Bürgermeisterei or Flur id inside one Kreis passes `checkFragment` and `findFragmentClashes` (Sets hide it) and ends up twice in the output [metadataAssemble.ts:71-97, 116-130]
- [x] [Review][Patch] Null elements in `admin.k/b/g/f`, a non-array `bezeichnungen`, non-object `allparzellen`/`eigentuemer`, or a non-string manifest hash throw a raw TypeError instead of the German "Aufbau" message [metadataAssemble.ts:68-111, 177-181]
- [x] [Review][Patch] `resolveOutDir` only rejects an exact match with `out_metadata`/`out_metadata_kreise`: subfolders, case differences on Windows and `--out` = `KATASTER_PATH` pass, and `writeAssembled` then deletes owned files in that folder; with `KATASTER_PATH` unset there is no guard [assembleRun.ts:16-29]
- [x] [Review][Patch] `writeAssembled` writes the five files one by one; a failure leaves new and old files mixed. Write to temp files and rename, or remove owned files only after all writes succeeded [assembleRun.ts:46-63]
- [x] [Review][Patch] `--out` or `--source` given twice makes yargs return an array and `path.resolve` throws a non-German TypeError; a non-Error thrown in the handler prints nothing useful [cli.ts metadata-assemble handler]
- [x] [Review][Patch] A Kreis folder that is a symlink or junction is dropped silently (`entry.isDirectory()` is false) [fragmentSource.ts:43-46]
- [x] [Review][Patch] Test gaps: paged `ListObjectsV2` (`IsTruncated`), `readObject` errors other than not-found, a duplicate id within one Kreis, and the timestamp regex that fails on names containing "version" [fragmentSource.spec.cjs, metadataAssemble.spec.cjs]
