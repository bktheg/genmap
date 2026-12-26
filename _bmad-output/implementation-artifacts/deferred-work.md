# Deferred Work

Pre-existing issues surfaced incidentally during story reviews, not caused by the story that found them. Not yet actioned.

## ~~flurbuchReader.ts: blank Eigentümer cells compare as `''`, not `null`, breaking owner-match checks~~ — RESOLVED 2026-09-16

**Surfaced by:** review of `spec-parzellen-unterflaechen-eigentuemer.md` (2026-09-16), independently flagged by two review agents (edge-case hunter and blind adversarial reviewer).

**Where:** `src/services/map/kataster/flurbuchReader.ts:151` (`if( subrow.owner == null || subrow.owner == lastParzelle.owner )`) and its faithful mirror in `src/services/map/kataster/autoLayerGenerator.ts` (`collectSubareas`, `if( subrow.owner == null || subrow.owner == entry.owner )`).

**Issue:** `readStringCell()` never returns `null` — a blank Eigentümer cell parses to `''`. The `== null` check therefore never fires for blank cells, so every continuation subrow with a blank Eigentümer (the normal case when a Teilfläche shares the parent's owner) is misclassified as "different owner": its area/reinertrag/typ get excluded from the parent Parzelle's totals (regressing the existing summation) and it now spuriously appears as a subarea (with `eigentuemer:''`).

**Also related:** the `klasse` recompute line in `flurbuchReader.ts` (`lastParzelle.klasse = lastParzelle.subrows.map(...)`) iterates the full unfiltered `subrows` array, so it can still incorporate a differing-owner subrow's klasse/area text even though that row's area/typ were deliberately excluded — `klasse` and `areaTaxable`/`typ` can disagree about which subrows they represent.

**Why deferred, not patched:** `flurbuchReader.ts`'s owner-check predates this story (the user wrote it manually beforehand) and the story's frozen spec explicitly requires `autoLayerGenerator.ts` to mirror that exact check for consistency. Fixing only the mirror would silently diverge from `flurbuchReader.ts`; fixing both unilaterally would change pre-existing area-summation business logic outside this story's authorized scope.

**Suggested fix (needs owner decision):** change both checks to treat falsy owner values uniformly, e.g. `!subrow.owner` instead of `subrow.owner == null`, and filter the `klasse` recompute the same way the area/typ sums are filtered.

**Resolution:** user explicitly approved applying the fix. Changed both checks (`flurbuchReader.ts:151`, `autoLayerGenerator.ts:139`) to `!subrow.owner`, and filtered the `klasse` recompute in `flurbuchReader.ts` with the same same-owner condition before joining. Build verified green.

## Deferred from: code review of 1-2-duplicate-areas-are-reported (2026-11-27)

- `validateDuplicateAreas` loads every row of `kataster_gen_areas` into memory and groups in TypeScript. A SQL `GROUP BY ... HAVING count(*)>1` would scale better, but AC3 requires a pure, unit-tested function. Revisit only if datasets grow very large.

## Deferred from: code review of 1-3-zoom-ranges-per-gemeinde (2026-11-27)

- `TableLoader.readOptionalString` (`src/services/utils/xslxUtils.ts:57-60`) calls `cell.v.toString()` whenever the cell object exists; a cell without a value (stub/styled blank) throws a TypeError instead of returning the default. Affects every optional column, including the new `AreasMinZoom`/`MergedMaxZoom`. Fix would be `cell.v == null ? defaultValue : cell.v.toString()`.
- `TableLoader` scans headers only in A–Z and stops at the first empty header cell; optional columns beyond Z or after a gap are silently treated as absent (defaults apply without a warning).

## Deferred from: code review of 1-4-tile-source-tables (2026-11-27)

- Story 1.5 must call `assertPostgisVersion` on the tile render path (AC5 "or a tile is rendered"); today only `ensureTileTables()` checks.
- `metadata` and `generateMap` rebuild the tile tables without `tileCache.invalidate()` (`src/cli.ts`); needed once Story 1.5 serves tiles from them.
- `ST_Union(geom ORDER BY fid)` in the merged layer has no `ST_MakeValid` fallback (`tileTables.ts`); invalid source polygons would abort the merged build.
- `CREATE TABLE IF NOT EXISTS` for the tile tables has no schema version or migration (`tileTables.ts`); a later column change needs a manual drop or `generate`.

## Deferred from: code review of 1-5-shared-tile-renderer-in-the-preview (2026-11-28)

- AC2/AC3/AC5/AC6 (decoded schema, zoom ranges, Kreis-filter equivalence, byte-identical renders) and tile-border thinning are verified only manually; no automated regression test because no DB test harness exists (`src/test/tileLayers.spec.cjs` covers the pure helpers only).
- The thinning hash filter in `tileRenderer.ts` evaluates `ST_AsText(t.geom)` per row even when the threshold is 1000 (always true); skipping the predicate at/above the full zoom would save work on dense tiles. Perf only.

## Deferred from: code review of 1-6-export-the-complete-tileset-locally (2026-11-28)

- No automated tests for `getCombinedQuery` (regex renumbering of `$n` across the seven layers, with and without `kreis`), `checkOutDir` / `isInside`, or the export folder swap; they are verified manually only because no DB test harness exists (`src/test/` covers pure helpers). Byte-identity of the combined renderer was checked on 8 tiles only.
- Manual checks of Task 7 never run (deferred 2026-11-29, story closed): (1) `export-tiles` into an existing export folder after the swap was changed to rename `<out>.old` first — previous export replaced, no `.old`/`.new` left; (2) `export-tiles` without `--out` writes to `KATASTER_PATH/out_tiles/kataster1826`; (3) `genmap preview` with tile tables missing answers `/tilejson.json` with 200 and world bounds; (4) descend rule: count of tiles the existence check adds versus a pure "stop at first empty" walk. Cheapest way for (1)+(2): run `export-tiles` without `--out` twice with a marker file in the folder between runs. Needs the local PostGIS running.

## Deferred from: code review of 2-1-publishing-access-configured-only-through-env (2026-11-28)

- Only credentials, AWS_PROFILE and AWS_ENDPOINT_URL* were shown to bypass shared AWS config; other profile-derived SDK settings (e.g. use_arn_region, checksum behaviour) were not checked. Revisit when upgrading the SDK.
- Task 7.4 failure cases of `publish-check` never run against real AWS (deferred 2026-11-29 to Story 3.4, needs the first restricted IAM user): (a) wrong key id, (b) right id with wrong secret, (c) a user lacking one permission at a time (CloudFront, write on `manifests/<kreis>/`, write on `tilesets/kataster1826/`). Per case: correct German message, no object at the probe keys (`ListObjectsV2` before/after), no new CloudFront invalidation. Also unproven: `IfMatch` is honoured, CloudFront authorises before validating, `NoSuchDistribution` shows as `AccessDenied` for restricted users.

## Deferred from: code review of 2-2-create-the-contribution-of-one-or-more-kreise-locally (2026-11-28)

- Manifest queries (gemeinden, adminIds, bbox) and tile rendering share no snapshot; a concurrent `generate`/`metadata` run could make them disagree.
- A Gemeinde with null `buergermeisterei` or an admin row with null `kreis` is silently omitted from every Kreis contribution.
- ~~Multi-Kreis isolation (tasks 6.3b, 6.4b) not verified against real data; only dortmund has done data locally.~~ — RESOLVED 2026-12-05 by Story 3.4: `src/test/twoContributors.spec.cjs` publishes dortmund and bochum from separate databases (each without the other Kreis) in both orders, byte-identical to one call from one database.
- SHA-256 hashing exists twice (`sha256Hex` in contributionManifest.ts, inline `createHash` in `renderTileTree`); can drift.
- Blocking retries (`Atomics.wait` rename, `rmSync` retries up to 20 x 500 ms) now also apply to `export-tiles`.
- No automated tests for `renderTileTree`, `swapFolder` failure/restore, `prepareContributions`.
- fid prefix uniqueness across Kreise is not checked (belongs to Story 3.2).

## Deferred from: code review of 2-4-merge-your-features-into-the-public-tiles (2026-11-29)

- `forEachLimit` keeps only the first error; started work continues after a failure (`src/services/utils/concurrency.ts`).
- No retry/backoff for S3 `SlowDown`/503 beyond the SDK defaults in `writePublicTile`/`deletePublicTile`.
- No CloudFront invalidation after overwriting tiles that carry `max-age` caching; clients may see stale tiles up to `TILE_CACHE_SECONDS`.

## Deferred from: code review of 2-5-publish-the-metadata-files-with-delta-upload (2026-11-29)

- `docs/publishing-access.md`: the ListBucket policy JSON still limits prefixes to `tilesets/kataster1826/*` and `manifests/*`, while the prose says an unconditioned `ListBucket` is needed to publish new metadata keys; verify with a restricted account in Story 3.4.
- Remote metadata objects without a local file (renamed or removed `parzellen_*.json`) are not reported or deleted by `publish --metadata`.
- Metadata writes have no backup/rollback and send no `ChecksumSHA256` on PUT; post-write verification compares only our own `sha256` metadata and length (Story 3.3).

## Deferred from: code review of 2-6-tilejson-cloudfront-invalidation-and-a-website-check (2026-11-30)

- `tilejsonPlan.invalidationPaths`: more than 3000 paths in one `CreateInvalidation` are not chunked (only three families are wildcarded; realistic volume ~322).
- `siteCheck`: redirects are followed silently; `br` vs missing `content-encoding` is not reported separately.
- `cli.ts`: the website check is skipped whenever an earlier step threw, even if the tilejson was already published.
- No unit tests for the new I/O paths (`publishTilejson` retry loop, `listRemoteManifests`, `invalidatePaths`, `checkSite`); `pickCheckTile` re-implements the `byTile` ordering.

## Deferred from: code review of story-3-1 (2026-12-02)

- Prompt "Trotzdem fortfahren? (j/N)" might show consola's own Yes/No hint twice; check in a real terminal.
- `checkOwnership`/`askYesNo` in `src/cli.ts` have no unit test (branching in the CLI file).
- Generated IAM policy may lack permissions for `publish-verify`/`publish-restore` (e.g. `DeleteObject` on `manifests/`); identical to the documented policy, verify against a real restore.
- Bucket/distribution id from `.env` are not validated before going into ARNs (low risk, own `.env`).

## Deferred from: code review of story-3-2-id-clashes-between-kreise-are-detected (2026-12-02)

- Published Kreis invisible to the id-clash check when its folder has no `manifest.json`, a malformed name, or a publish stopped before the manifest; the success line shows only the number of manifests read, not the skipped folders.
- `publish x x` (duplicate Kreis ids in the request) has no spec; check that `validateKreisIds` deduplicates.
- `kreis:<y>` in x's adminIds is caught only if y's manifest lists its own Kreis key (always the case with `buildManifest`).

## Deferred from: code review of story-3-3-shared-objects-are-written-with-conditional-writes (2026-12-03)

- `.cjs` specs that load modules from `dist/` silently test stale builds when `npm test` runs without `npm run build`; `loadDist` detects only a missing file.
- No backoff or jitter between conditional-write retries (tiles and tilejson, 3 attempts); two publishers sharing many border tiles can collide in lockstep and abort.
- `publishMetadata` conflict path (German "nicht überschrieben" text, no retry) has no spec; only `writeMetadata`/`writeObject` headers are pinned.

## From spec-taxen-flurbuch-kulturart-restriction (2026-12-04)

- Reinertrag validation: if a Kulturart maps to a Taxen-Kulturart but there is no Taxen row for it (or its Fluren exclude the Flur), the estimate silently becomes 0, giving a misleading "Reinertrag passt nicht" instead of "keine Taxen-Zeile" (`mapValidator.ts`, pre-existing).
- `MutterrolleTaxeEntry.getTaxe`: a Klasse outside 1–5 or an empty class cell silently counts as 0 (pre-existing).
- `unitConversion.parseMoney`: partial values such as "5" or "5.10" can give NaN fields, which then pass the delta check silently (pre-existing).

## Deferred from: code review of story-3.4 (2026-12-07)

- Test endpoint helper reads and deletes ~4400 objects per bucket one by one; batching `DeleteObjects` and bounded parallel reads would shorten the 22-minute two-contributors run (`src/test/support/testEndpoint.cjs`).
- The "no CloudFront invalidation" check in `twoContributors.spec.cjs` asserts log text only, not a CloudFront client call.
- Story 3.4 AC 4 / Task 6: restricted IAM user (Kreis Wiedenbrück) with wrong key id, wrong secret and one missing permission at a time (CloudFront, `manifests/<kreis>/`, `tilesets/kataster1826/`) against AWS is not yet run; also keeps open 2.1 Task 7.4, 2.5 ListBucket and 3.1 verify/restore. Maintainer decision 2026-12-07.

## Deferred from: code review of story-3-5 (2026-12-08)

- Guide samples not run in a real session: confirm-prompt look, `publish-prepare` duration, summary/website lines, stale-warning re-run claim, `npm run build` requirement. Covered by the maintainer's walkthrough (AC 3).
- `messageWording.spec.cjs` scans only single-line literals under `src/services/publish/**`; `cli.ts` literals (`S3_ENDPOINT`, "IAM-Richtlinie" in `publish-policy`) and multi-line messages are not scanned.
- `manifestStore.parseWithHint` appends "Bitte den Betreuer informieren." to messages stored in `listRemoteManifestsTolerant` `broken[].message`; check the verify report for repeated or misplaced hints.
- The guide hard-codes "3" retries (`MAX_ATTEMPTS = 3` in publishRun, tilejsonRun, s3Client).
- Remaining technical vocabulary in messages (`Manifest`, `AWS_*`, `cloudfront:CreateInvalidation`) kept on purpose (Story 3.5 Completion Notes).

## Deferred from: code review of story-4.2 (2026-12-25)

- Gemeinde-id clash check across Kreise is not implemented in the fragment writer; impossible by construction while Gemeinde ids come from the static `gemeindeType`, revisit if ids become dynamic.

## Deferred from: code review of story-4.4 (2026-12-26)

- `tilejsonPlan.invalidationPaths` collapses to one wildcard per Kreis folder; a run with more than about 15 Kreise could exceed the CloudFront limit for wildcard invalidations (limit quoted from memory, check the AWS docs).

## Deferred from: code review of 4-5-old-and-new-format-side-by-side-until-the-frontend-has-switched.md (2026-12-26)

- The loss check before writing the global files covers only Gemeinden and Fluren of `admin.json`; empty or truncated `eigentuemer`, `allparzellen` or `bezeichnungen` of a Kreis would replace the live content without a separate question (`merge/legacyPlan.ts` `lostContent`). Goes beyond AC 6.
