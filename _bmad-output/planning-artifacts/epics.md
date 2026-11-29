---
stepsCompleted: ['step-01-validate-prerequisites', 'step-02-design-epics', 'step-03-create-stories', 'step-04-final-validation']
inputDocuments:
  - _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md
  - _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/.memlog.md
  - _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/spike/README.md
  - _bmad-output/project-context.md
  - docs/out_metadata-file-formats.md
---

# genmap - Epic Breakdown

## Overview

This document provides the complete epic and story breakdown for genmap tile and metadata publication (self-hosted AWS S3/CloudFront, replacing the Mapbox tilesets), decomposing the requirements derived from the architecture spine and the design discussion into implementable stories. No PRD exists; the requirements were derived from the spine (AD-1 to AD-14) and confirmed by the maintainer.

## Requirements Inventory

### Functional Requirements

FR1: A contributor publishes the data of one or more Kreise with one command, `genmap publish <kreis>[,<kreis>…]`. Kreis ids are validated before anything is written.
FR2: `--dry-run` lists per object whether it is new, changed or unchanged, grouped by Kreis, and writes nothing.
FR3: Only finished data is published: Fluren with `done=true` and Gemeinden whose parts are done.
FR4: The Kataster tiles (seven layers, one composite tileset `tilesets/kataster1826`, z0–16) are rendered from PostGIS with `ST_AsMVT` and match the layer and attribute names the existing frontend styles use.
FR5: The first zoom of `areas` (`areasMinZoom`, default 13) and the last zoom of `areas_merged` (`mergedMaxZoom`, default 14) are configurable per Gemeinde.
FR6: A contributor renders only the features of their own Kreise locally (the contribution). Publishing merges them directly into the public tiles: for every touched tile the public tile is read, the features of the published Kreis are replaced (ownership by the `gemeinde` attribute, in the admin layer by feature id) and the tile is written back. A small per-Kreis manifest in the public bucket records the hash of the Kreis's contribution per tile; it provides the delta and tells where an earlier contribution lived. There is no private copy of the data.
FR7: Only files whose content hash differs from the stored object are uploaded (tiles, metadata, tilejson).
FR8: Area features carry a stable, globally unique feature id `fid` (hash prefix of the Gemeinde id × 2^20 + sequence number per Gemeinde).
FR9: A `tilejson.json` with `{{SERVER_URL}}` is published under `tilesets/kataster1826/`, following the existing tileset convention.
FR10: The global metadata files (`admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`) are assembled from per-Kreis fragments published to the public bucket; large files are split. The target format is designed against how `dortmund1826` consumes the files, not carried over from the current, self-invented format.
FR11: The preview server and the publication use the same tile query.
FR12: The validator reports exact duplicate area polygons as data errors.
FR13: CloudFront is invalidated for changed tilejson and metadata paths.

### NonFunctional Requirements

NFR1: Output is byte-stable: two complete rebuilds from the same data yield identical tiles (collation `C`, ordered and normalised aggregates, fixed layer order).
NFR2: A published tile is at most 500 KB gzip (hard cap) and typically at most 200 KB; larger tiles produce a warning or abort the publication.
NFR3: Operable by non-technical contributors: one command, German messages, an aborted run can be repeated safely, and the only setup is the `.env` file (no AWS CLI, no profile, no other tool).
NFR4: No credentials in scripts or the repository; one IAM user per person; the IAM policy limits writes to the public tileset, the person's own Kreis manifests and the metadata paths.
NFR5: Shared objects (tiles spanning several Kreise, global metadata) are written with S3 conditional writes; contributors publish one at a time.
NFR6: The existing Mapbox pipeline stays untouched and runs in parallel until the maintainer cuts over.
NFR7: Runs on Windows with Node.js; PostGIS 3.0 or newer is a prerequisite.
NFR8: [ASSUMPTION] Publishing one Gemeinde takes no longer than a few minutes (the full pyramid for the current data renders in about 90 seconds).

### Additional Requirements

- Brownfield project: no starter template. New commands are registered in `src/cli.ts`, code uses the path aliases and `consola` with German messages.
- New dependencies: `@aws-sdk/client-s3`, `@maplibre/vt-pbf` 4.3.3, `@mapbox/vector-tile` 3.0.0, `pbf` 5.x.
- Infrastructure: one public bucket behind CloudFront (the existing one); one IAM user per person with a policy for `tilesets/kataster1826/*` (read, write), `manifests/<kreis>/*` of the person's Kreise (read, write), `manifests/*` (read), the metadata paths and CloudFront invalidation. No second bucket.
- Precondition: rotate the AWS key, the Mapbox tokens and the database password that sit in plaintext in the current upload scripts.
- Tile feature id of `kataster_areas_1826v2` is `fid`; the tile attribute `id` is dropped (versioned contract change, AD-6/AD-13).
- Deterministic output rules of AD-5 apply to every generated file, including the metadata JSON.
- Outside this repository (frontend `dortmund1826`): lower the style `minzoom` of the areas layers when a Gemeinde overrides `areasMinZoom`, switch the tilejson URL at cutover, and read split metadata files (FR10). These are coordination points, not genmap stories.
- Deferred (not in scope): `genmap publish` without argument (all own Kreise), PMTiles, a stronger simplification factor at low zoom, the phone and CloudFront check after the first real publication.

### UX Design Requirements

None. The feature has no user interface of its own.

### FR Coverage Map

FR1: Epic 2 - Publish one or more Kreise with one command (multi-Kreis list in Epic 2, per-person access in Epic 3)
FR2: Epic 2 - `--dry-run` listing of new, changed and unchanged objects
FR3: Epic 1 - Only done Fluren and Gemeinden enter the tiles
FR4: Epic 1 - ST_AsMVT tiles with the frontend's layer and attribute schema
FR5: Epic 1 - Per-Gemeinde zoom ranges for areas and merged areas
FR6: Epic 2 - Contribution per Kreis, merge into the public tiles by feature ownership, per-Kreis manifest (cross-database proof in Epic 3)
FR7: Epic 2 - Hash-based delta upload (reused for metadata in Epic 4)
FR8: Epic 1 - Stable globally unique `fid` for areas
FR9: Epic 2 - `tilejson.json` under `tilesets/kataster1826/`
FR10: Epic 4 - Metadata assembled from per-Kreis fragments in a format designed against the frontend
FR11: Epic 1 - Preview and publication share the tile query
FR12: Epic 1 - Validator reports exact duplicate areas
FR13: Epic 2 - CloudFront invalidation of changed tilejson and metadata paths

## Epic List

### Epic 1: Reproducible tiles from PostGIS
The maintainer renders the complete Kataster tileset locally from PostGIS. The result is byte-stable, matches the frontend's schema, shows up in the preview and is the same output that will later be published. No S3 and no Mapbox involved.
**FRs covered:** FR3, FR4, FR5, FR8, FR11, FR12
**NFRs addressed:** NFR1, NFR2, NFR7, NFR8

### Epic 2: Publish a Kreis to S3
A contributor publishes the data of one or more Kreise with a single command. Only changed files are uploaded, `--dry-run` shows the effect beforehand, and the website loads the new tileset through its tilejson. Secure access (rotated credentials) is the first step.
**FRs covered:** FR1, FR2, FR6, FR7, FR9, FR13
**NFRs addressed:** NFR3, NFR4, NFR6

### Epic 3: A second contributor publishes independently
The colleague publishes their own Kreise without the maintainer: own IAM user, protection against concurrent publication, and an instruction for non-technical users. The merge is proven across two separate databases.
**FRs covered:** none new (deepens FR1 and FR6)
**NFRs addressed:** NFR3, NFR4, NFR5

### Epic 4: Scalable metadata
First the target metadata format is designed together with how `dortmund1826` actually consumes the files. Then the global files are assembled from per-Kreis fragments in that format, split before they grow too large, and uploaded with the same delta mechanism. The frontend adaptation lives in the `dortmund1826` repository and is tracked as an external dependency.
**FRs covered:** FR10
**NFRs addressed:** NFR1

**Order of the epics:** 1 → 2 → 3 → 4. Epic 2 builds on Epic 1, Epic 3 on Epic 2, and Epic 4 reuses the id-clash detection and the conditional writes of Epic 3. Story 4.1 (format design) can start at any time.

## Epic 1: Reproducible tiles from PostGIS

The maintainer renders the complete Kataster tileset locally from PostGIS. The result is byte-stable, matches the frontend's schema, shows up in the preview and is the same output that will later be published. No S3 and no Mapbox involved.

### Story 1.1: Stable area feature ids

As the maintainer,
I want every area to carry a stable, globally unique feature id,
So that tiles built on different machines and runs agree and hover highlighting works across tile borders.

**Acceptance Criteria:**

**Given** a Gemeinde whose areas were just written by `generate`
**When** the write step finishes
**Then** every row in `kataster_gen_areas` of that Gemeinde has `fid = prefix × 2^20 + n`, with `n` counting from 1 in the canonical order of AD-13 (`flur, nr COLLATE "C", typ, yearFrom, yearTill, fortschreibung, ST_XMin, ST_YMin, ST_Area, md5(geometry)`)
**And** `fid` has a unique index.

**Given** a Gemeinde id
**When** the prefix is computed
**Then** it is the first 33 bits of SHA-256 over the UTF-8 id (unit test with known values, e.g. `dortmund` → 2482978994).

**Given** the same input generated twice, or on a database with a different default collation
**When** both runs finish
**Then** every area has the same `fid` in both.

**Given** a Gemeinde with more than 1 048 575 areas, or two Gemeinde ids with the same prefix
**When** `generate` runs
**Then** it aborts with a German error naming the Gemeinde and the cause.

**Given** a database created before this change (no `fid` column)
**When** `generate` runs for one Gemeinde
**Then** the column is added automatically, only that Gemeinde is populated, other Gemeinden stay untouched until they are regenerated
**And** the view `kataster_areas_1826` exposes `fid`.

### Story 1.2: Duplicate areas are reported

As the maintainer,
I want the validator to report identical area polygons,
So that source data errors like the doubled polygons found in Dortmund and Husen are fixed instead of silently doubling in the map.

**Acceptance Criteria:**

**Given** two or more areas with identical gemeinde, flur, nr, typ, years, fortschreibung **and** identical geometry
**When** `genmap validate` runs
**Then** each group is reported as a warning in German with gemeinde, flur, nr, typ and the number of copies.

**Given** several areas with the same key but different geometries (a parcel with multiple parts or a garden with a hole)
**When** `validate` runs
**Then** they are not reported.

**Given** no duplicates
**When** `validate` runs
**Then** no duplicate message appears
**And** the detection is a pure function covered by a unit test.

### Story 1.3: Zoom ranges per Gemeinde

As the maintainer,
I want to set the first zoom of areas and the last zoom of merged areas per Gemeinde,
So that a Gemeinde with very large parcels can show areas from z11 or z12 while all others stay light.

**Acceptance Criteria:**

**Given** the Gemeinde sheet of the admin Excel has the optional columns `AreasMinZoom` and `MergedMaxZoom`
**When** the definitions are loaded
**Then** the values are read as integers, and empty cells default to 13 and 14.

**Given** a value that is not an integer or lies outside 0–16
**When** the definitions are loaded
**Then** loading that Gemeinde fails with a German error naming the Gemeinde, the column and the value.

**Given** the metadata step runs
**When** it finishes
**Then** the effective values are stored per Gemeinde in `kataster_metadata_gemeinden` (new columns), so the tile renderer reads them from the database
**And** parsing and defaults are unit-tested.

### Story 1.4: Tile source tables

As the maintainer,
I want derived tile tables in EPSG:3857 for all seven layers, rebuilt per Gemeinde,
So that tiles can be rendered quickly and deterministically.

**Acceptance Criteria:**

**Given** generated data
**When** the tile tables are rebuilt for a Gemeinde (as the last step of `generate` and `map`)
**Then** `kataster_tile_areas` (with `fid`), `_merged`, `_buildings`, `_strassen`, `_bezeichnungen`, `_orte` and `_admin` hold only done data (Fluren with `done=true`, admin geometries only for done Gemeinden), geometry in 3857 and a GiST index.

**Given** the merged layer
**When** it is built
**Then** it is `ST_Normalize(ST_Union(geom ORDER BY fid))` grouped by `gemeinde, flur, typ`.

**Given** the same data rebuilt twice
**When** the tables are compared
**Then** their content is identical, with a per-Gemeinde row key that does not depend on other Gemeinden.

**Given** one Gemeinde is rebuilt
**When** it finishes
**Then** the rows of all other Gemeinden are unchanged
**And** the Gemeinde, Bürgermeisterei and Kreis borders for the affected Kreis are recomputed.

**Given** a PostGIS older than 3.0
**When** the tile tables are built or a tile is rendered
**Then** it stops with a German error naming the required version (NFR7).

### Story 1.5: Shared tile renderer in the preview

As the maintainer,
I want one `ST_AsMVT` tile renderer used by the preview and, later, by the publication,
So that what I check in the preview is exactly what gets published.

**Acceptance Criteria:**

**Given** the tile tables
**When** a tile z/x/y is rendered
**Then** the layers appear in the fixed order areas, merged, buildings, strassen, bezeichnungen, orte, admin, with extent 4096, buffer 80, clipping on, and `ST_SimplifyPreserveTopology` of one tile unit below z16.

**Given** the layer names and attributes of AD-6
**When** a tile is decoded
**Then** layer names and attributes match the frontend schema, the areas feature id is `fid` and the property `id` is absent (schema test).

**Given** a Gemeinde with `areasMinZoom` 13 and another with 11
**When** tiles at z11, z12 and z13 are rendered
**Then** the first Gemeinde's areas appear only from z13, the second's from z11, and merged areas stop at each Gemeinde's `mergedMaxZoom`.

**Given** point layers
**When** rendered below zoom 15 (bezeichnungen) or 12 (orte)
**Then** points are thinned by a deterministic hash filter.

**Given** the renderer is called with a Kreis id as part filter
**When** a tile is rendered
**Then** only the features of that Kreis's Gemeinden appear, and the admin layer holds their Gemeinde borders plus the borders of their Bürgermeistereien and the Kreis
**And** merging the filtered tiles of all Kreise equals the unfiltered render semantically (the check the spike made for two Gemeinde sets).

**Given** the preview requests `/tiles/z/x/y.pbf`
**When** it answers
**Then** it uses this renderer, the old query in `vectortiles.ts` and the `PREVIEW_STATIC_TILES` hook are removed, the tile cache still invalidates after `generate`
**And** rendering one tile twice yields identical bytes.

### Story 1.6: Export the complete tileset locally

As the maintainer,
I want `genmap export-tiles` to write the complete tileset into a local folder,
So that I can check the full result and compare it before anything is uploaded.

**Acceptance Criteria:**

**Given** the tile tables of all Gemeinden
**When** `genmap export-tiles [--out <dir>]` runs
**Then** it walks the quadtree from z0 to z16 and writes `<dir>/z/x/y.pbf` (gzip) for every non-empty tile plus a `tilejson.json` with `{{SERVER_URL}}`, `vector_layers`, `minzoom`/`maxzoom` and `bounds`
**And** the default folder is `KATASTER_PATH/out_tiles/kataster1826`, never `tilesets/` (the old upload script syncs that folder with `--delete`).

**Given** the tilejson of the export
**When** it is built
**Then** it comes from one function `buildTilejson(serverUrl, bounds)` (layers, zoom range and bounds), which the publication (Story 2.6) reuses
**And** the preview's `/tilejson.json` is generated by the same function with the request host, so the hand-maintained `public/tilejson.json` with its Mapbox leftovers is no longer used.

**Given** identical data
**When** the tile tables are rebuilt and the export runs twice
**Then** all files are byte-identical.

**Given** a gzip tile above 200 KB
**When** the export finishes
**Then** it is listed as a warning with coordinates and size
**And** a tile above 500 KB makes the command exit non-zero after listing all offenders.

**Given** the current data
**When** the export runs
**Then** it prints tile counts per zoom and finishes within a few minutes (NFR8).

## Epic 2: Publish a Kreis to S3

A contributor publishes the data of one or more Kreise with a single command. Only changed files are uploaded, `--dry-run` shows the effect beforehand, and the website loads the new tileset through its tilejson. Secure access (rotated credentials, configuration only through `.env`) is the first step.

### Story 2.1: Publishing access configured only through `.env`

As the maintainer (and later a non-technical contributor),
I want publishing to need nothing but values in the `.env` file,
So that no AWS tool, profile or script has to be set up and no secret sits in code or the repository.

**Acceptance Criteria:**

**Given** a `.env` containing `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, the public bucket, the CloudFront distribution id and `SERVER_URL`
**When** a command that needs S3 runs
**Then** the S3 client in `src/services/publish/store/` is built explicitly from these variables
**And** it reads no AWS CLI profile, no `~/.aws` file and no other shared AWS configuration, so a stray profile on the machine can never be used by accident.

**Given** one or more of these variables are missing or empty
**When** a command that needs S3 runs
**Then** it stops before doing any work and names every missing variable in a German message.

**Given** valid variables but rejected credentials, or missing permissions
**When** `genmap publish-check` runs
**Then** it reports in German whether the access key is invalid, which permission is missing (read or write on the public tileset path, write of the Kreis manifest, CloudFront invalidation), or that everything works
**And** it changes nothing in S3.

**Given** the repository
**When** it is searched for the old AWS key id and the Mapbox token prefixes
**Then** nothing is found
**And** `.env.example` lists the variable names only, without values, and `.env` is git-ignored.

**Given** `docs/publishing-access.md`
**When** a contributor follows it
**Then** it explains in plain German, without AWS vocabulary where possible, how to paste the received values into `.env`
**And** it contains the IAM policy the maintainer attaches per person (read and write on `tilesets/kataster1826/`, read and write on `manifests/<kreis>/` of that person's Kreise, read on `manifests/`, write on the metadata paths, CloudFront invalidation)
**And** a checklist for the maintainer to rotate the old AWS key, the Mapbox tokens and the database password, with the date recorded (manual step).

**Given** the new publishing code
**When** the existing Mapbox scripts are checked
**Then** they are untouched, and no second bucket is needed.

### Story 2.2: Create the contribution of one or more Kreise locally

As the maintainer,
I want `genmap publish-prepare <kreis>[,<kreis>…]` to render the tiles of my Kreise into a local folder,
So that I can inspect exactly what will be merged into the public tiles.

**Acceptance Criteria:**

**Given** a comma-separated list of Kreis ids
**When** the command starts
**Then** every id is validated (it exists and has at least one done Gemeinde) before anything is rendered
**And** an unknown id aborts with a German message listing the known ids.

**Given** valid Kreise
**When** the command runs
**Then** for each Kreis it writes `KATASTER_PATH/out_kreise/<kreis>/<z>/<x>/<y>.pbf` (gzip) for every non-empty tile, holding only the features of that Kreis's done Gemeinden, using the renderer of Story 1.5 with a Kreis filter
**And** the admin layer contains the borders of its Gemeinden, Bürgermeistereien and the Kreis.

**Given** the same data
**When** the command runs twice
**Then** all tile files and `manifest.json` are byte-identical
**And** `manifest.json` lists every tile with the SHA-256 of its gzip bytes, plus Kreis id, genmap version, the Gemeinde ids, the ids of the admin features, the `fid` prefixes and the bounding box of the Kreis, and contains no timestamp (AD-5).

**Given** a contribution tile above 500 KB gzip
**When** the command finishes
**Then** it exits non-zero after listing the offenders (NFR2).

### Story 2.3: Compare with the published state in a dry run

As the maintainer,
I want `genmap publish <kreis>[,…] --dry-run` to show which tiles of my Kreise changed since the last publication,
So that I see the effect before anything is written.

**Acceptance Criteria:**

**Given** the contribution exists locally
**When** `genmap publish <kreise> --dry-run` runs
**Then** the local `manifest.json` is compared with `manifests/<kreis>/manifest.json` in the public bucket
**And** each tile is listed as new, changed, unchanged or removed, grouped by Kreis, with counts, and nothing is written or deleted.

**Given** no manifest exists yet for a Kreis
**When** the dry run runs
**Then** every tile counts as new and the German output says it is a first publication.

**Given** a network error on one request
**When** the retries are exhausted
**Then** the run aborts naming the object key, with a German message.

### Story 2.4: Merge your features into the public tiles

As the maintainer,
I want publishing to replace only my Kreise's features inside the public tiles,
So that the website sees one tileset although the data comes from different Kreise and nothing else is uploaded.

**Acceptance Criteria:**

**Given** a contribution with new, changed or removed tiles (per the manifest comparison of Story 2.3)
**When** `genmap publish X` runs
**Then** for each such tile the public tile `tilesets/kataster1826/z/x/y.pbf` is read, decoded, the features owned by X are removed (all layers except admin: `gemeinde` is one of X's Gemeinde ids; admin layer: the feature id is one of X's admin ids; the ids are the union of the previous manifest and the current contribution, so Gemeinden that left X are removed too), the contribution features are added, the layers are sorted canonically and re-encoded with `@maplibre/vt-pbf`
**And** the result is written gzip-compressed with `Content-Type: application/vnd.mapbox-vector-tile`, `Content-Encoding: gzip` and `Cache-Control: public, max-age=<TILE_CACHE_SECONDS>` ([ASSUMPTION] default 3600, set in `.env`).

**Given** a merged tile with the same SHA-256 as the stored object (kept as object metadata)
**When** the run continues
**Then** it is not uploaded.

**Given** a tile that X no longer contributes to
**When** the merge runs
**Then** it is rebuilt without X's features, or deleted if no feature remains.

**Given** a tile that does not exist publicly yet
**When** the merge runs
**Then** it is created from the contribution alone.

**Given** the merge finished for all tiles
**When** the run ends
**Then** `manifests/<kreis>/manifest.json` is uploaded last, so an aborted run can be repeated safely (merging the same contribution again is idempotent).

**Given** several Kreise in one call
**When** the merge runs
**Then** each public tile is read and written once, for the union of the touched tiles.

**Given** fixtures for two Kreise
**When** their contributions are merged into an empty tile set
**Then** the result equals a direct render semantically, merging A then B equals merging B then A byte for byte, merging the same contribution twice leaves every tile unchanged byte for byte, and a clash of `fid` aborts naming tile and ids.

**Given** a merged tile above 500 KB gzip
**When** the merge finishes
**Then** the run lists all offenders and exits non-zero before anything is published (NFR2).

**Given** a public tile that will be overwritten or deleted
**When** the run is about to write it
**Then** the original bytes are first saved to `KATASTER_PATH/out_backup/<run>/z/x/y.pbf` (the run folder name holds the start time) and the backup is kept until the maintainer deletes it.

**Given** a merged tile
**When** it is checked before upload
**Then** it must decode, contain only the seven known layers, keep every feature of the other Kreise unchanged (same count, same bytes per feature), contain exactly X's contribution features for X, and have unique `fid` values
**And** a failed check aborts the run before any upload, naming tile and reason, with a German message.

**Given** the run wrote tiles
**When** it finishes
**Then** every written object is verified against its SHA-256 and discrepancies are listed.

**Given** the merge module
**When** a test inspects its imports
**Then** it imports no database or `map/kataster` module (AD-3).

### Story 2.5: Publish the metadata files with delta upload

As the maintainer,
I want `genmap publish --metadata` to upload the files from `out_metadata/` only when they changed,
So that I can retire the old shell script (until Epic 4 for one person only).

**Acceptance Criteria:**

**Given** files in `KATASTER_PATH/out_metadata/`
**When** `genmap publish --metadata` runs
**Then** each file goes to the same key as with the old script (`admin.json` etc., at the bucket root) with `Content-Type: application/json`
**And** the SHA-256 is stored as object metadata and used to skip unchanged files.

**Given** `--dry-run`
**When** it runs
**Then** it lists new, changed and unchanged files and writes nothing.

**Given** the command output
**When** it finishes
**Then** it reminds in German that global files are published by one person until fragments exist
**And** it makes the list of changed paths available to the invalidation step.

### Story 2.6: tilejson, CloudFront invalidation and a website check

As the maintainer,
I want the tilejson published and only the changed paths invalidated,
So that the website loads the new tileset directly and cost stays low.

**Acceptance Criteria:**

**Given** a successful tile publication
**When** the tilejson step runs
**Then** `tilesets/kataster1826/tilejson.json` is written after the tiles, built by the same `buildTilejson(serverUrl, bounds)` function as in Story 1.6, with the configured `SERVER_URL`, the `vector_layers`, `minzoom` and `maxzoom` taken from the layer configuration in code
**And** `bounds` is the union of the bounding boxes in the manifests `manifests/*/manifest.json` of all Kreise in the public bucket, including the Kreise just published.

**Given** two contributors with different Kreise
**When** each of them runs a publication on the same store state
**Then** both produce a byte-identical `tilejson.json`, because its content is a pure function of the manifests and the code
**And** it is only uploaded when its content differs from the stored object.

**Given** changed tilejson and metadata paths
**When** the invalidation step runs
**Then** only these paths are invalidated, and no `/*`.

**Given** tiles carry a short `Cache-Control`
**When** they are published
**Then** they need no invalidation.

**Given** the publication finished
**When** the check runs
**Then** it fetches the tilejson and one published tile through the public URL, verifies status, gzip encoding and layer names, and reports in German whether the website will see the tileset.

### Story 2.7: Verify the public tileset and restore tiles

As the maintainer,
I want a consistency check of the whole public tileset and a way to put backed-up tiles back,
So that a damaged tile is found early and repaired quickly.

**Acceptance Criteria:**

**Given** `genmap publish-verify`
**When** it runs
**Then** it reads all public tiles and manifests and reports in German: tiles that do not decode, unknown layers, `fid` duplicates, features whose `gemeinde` or admin id belongs to no Kreis manifest, features owned by two manifests, and tiles listed in a manifest but missing (or the reverse)
**And** it changes nothing and exits non-zero if any problem was found.

**Given** a backup folder `out_backup/<run>`
**When** `genmap publish-restore <run> [--dry-run]` runs
**Then** each backed-up tile is written back, only if the public tile still equals what that run wrote (otherwise it is listed and skipped unless `--force`), and tiles that did not exist before that run are deleted
**And** the restore is itself written with conditional writes and prints what it did.

## Epic 3: A second contributor publishes independently

The colleague publishes their own Kreise without the maintainer: own IAM user, protection against concurrent publication, and a guide for non-technical users. The merge is proven across two separate databases.

### Story 3.1: Publishing warns when a Kreis is not my own

As the maintainer,
I want a warning with a safety question when someone publishes a Kreis outside their own list,
So that mistakes are caught, without blocking legitimate cases such as me publishing for a colleague.

**Acceptance Criteria:**

**Given** a `.env` with `OWNED_KREISE=<kreis>,<kreis>`
**When** `genmap publish-prepare` or `genmap publish` is called with a Kreis outside that list
**Then** it prints a German warning naming the Kreis and the owned list
**And** it asks "Trotzdem fortfahren? (j/N)" with "Nein" as default, and only continues after an explicit yes.

**Given** `OWNED_KREISE` is missing or empty
**When** `genmap publish` runs
**Then** it prints a German note that ownership was not checked, asks the same question and explains the setting.

**Given** the command runs without an interactive terminal
**When** a warning applies
**Then** it aborts unless `--yes` is given, so scripts never confirm blindly.

**Given** `genmap publish-policy <kreis>[,<kreis>…]`
**When** it runs
**Then** it prints the IAM policy JSON for exactly those Kreise (read and write on the public tileset, read and write on `manifests/<kreis>/` of exactly those Kreise, read on `manifests/`, write on the metadata paths, CloudFront invalidation)
**And** it makes no AWS call, contains no secret and is unit-tested.

**Given** `genmap publish-check`
**When** it runs
**Then** it additionally prints the owned Kreise.

### Story 3.2: Id clashes between Kreise are detected

As the maintainer,
I want publishing to refuse ids that already belong to another Kreis,
So that two contributors cannot silently corrupt each other's data by reusing a Gemeinde, Bürgermeisterei or id prefix.

**Acceptance Criteria:**

**Given** the manifest of a Kreis
**When** the contribution is created (extends Story 2.2)
**Then** it also lists the Gemeinde ids, the Bürgermeisterei and Kreis ids used in the admin layer, the `fid` prefixes and the bounding box of the Kreis.

**Given** `genmap publish X`
**When** the manifests of all other Kreise in `manifests/` are read before anything is merged
**Then** a Gemeinde, Bürgermeisterei or Kreis id of X that appears in another Kreis's manifest aborts the run
**And** a `fid` prefix shared with another Kreis aborts the run, in both cases naming ids and Kreise, with a German hint how to resolve it.

**Given** a Kreis whose Gemeinde was moved to another Kreis
**When** the old Kreis's manifest still lists that Gemeinde
**Then** the message names the old Kreis whose manifest and features must be removed first.

**Given** manifest fixtures
**When** the clash detection runs
**Then** it is unit-tested for each clash type and for no clash.

### Story 3.3: Shared objects are written with conditional writes

As the maintainer,
I want shared files written only if nobody changed them since I read them,
So that two overlapping publications never silently lose each other's update.

**Acceptance Criteria:**

**Given** a final tile that already exists
**When** it is merged and written
**Then** the write sends `If-Match` with the ETag read before the merge; a new tile is written with `If-None-Match: *`
**And** the same applies to `tilejson.json` and the global metadata files.

**Given** the store answers `412 Precondition Failed` or `409 Conflict`
**When** the write is attempted
**Then** the public tile is re-read, the features of the published Kreis are merged into it anew, and the write is retried up to three times
**And** after the third failure the run aborts naming the object key.

**Given** the write of `tilejson.json` fails with `412`
**When** the retry runs
**Then** the manifests of all Kreise are read again and `bounds` is recomputed before the next write.

**Given** a test endpoint (`S3_ENDPOINT`, optional, path-style addressing) that supports conditional writes
**When** two publications of different Kreise touch the same tile or the tilejson concurrently
**Then** the final tile and the tilejson contain the data of both Kreise.

**Given** the test endpoint does not support conditional writes
**When** the concurrency test runs
**Then** it is skipped with an explanatory message and does not fail.

### Story 3.4: Two contributors, two databases, one tileset

As the maintainer,
I want proof that two contributors with separate databases produce the same tileset as one,
So that I can trust the multi-contributor setup before my colleague publishes for real.

**Acceptance Criteria:**

**Given** two separate databases A and B with disjoint Kreise, each with its own `.env` and `OWNED_KREISE`, publishing to a test bucket
**When** A publishes, then B
**Then** the final tiles are byte-identical to publishing both Kreise from one database in one call.

**Given** the reverse order (B, then A)
**When** both have published
**Then** the result is identical again.

**Given** unchanged data
**When** either contributor publishes again
**Then** no object is uploaded.

**Given** the first restricted IAM user (carried over from Story 2.1, Task 7.4)
**When** `publish-check --kreis <id>` runs with a wrong key id, a wrong secret, and a user lacking one permission at a time (CloudFront, write on `manifests/<kreis>/`, write on `tilesets/kataster1826/`)
**Then** each case shows the matching German message, no object appears at the probe keys and no CloudFront invalidation is created.

**Given** a tile on the border between the two Kreise
**When** it is decoded
**Then** it contains the features of both.

**Given** the test setup
**When** it is documented in `docs/`
**Then** it explains how to start the test endpoint, create the two databases and run the test.

### Story 3.5: A guide for a contributor without technical background

As a contributor without technical background,
I want a short guide in German and understandable messages,
So that I can publish my Kreise on my own and know what to do when something fails.

**Acceptance Criteria:**

**Given** `docs/veroeffentlichen.md`
**When** a contributor reads it
**Then** it covers, in plain German and with sample output: filling the `.env`, `genmap publish-check`, `genmap publish <kreis> --dry-run`, the real run, reading the summary and what to do for the five most likely errors
**And** it states the rule "publish one Kreis list at a time".

**Given** all messages of the `publish*` commands
**When** they are reviewed
**Then** none requires AWS vocabulary to understand, and each error names what to check or whom to ask.

**Given** the guide and a prepared `.env`
**When** the colleague follows it alone
**Then** they complete `publish-check` and a `--dry-run` without help
**And** their problems are recorded and fixed in the guide and the messages (manual acceptance by the maintainer).

## Epic 4: Scalable metadata

First the target metadata format is designed together with how `dortmund1826` actually consumes the files. Then the global files are assembled from per-Kreis fragments in that format, split before they grow too large, and uploaded with the same delta mechanism. The frontend adaptation lives in the `dortmund1826` repository and is tracked as an external dependency.

### Story 4.1: Design the target metadata format with the frontend

As the maintainer,
I want a documented target format derived from how `dortmund1826` actually loads and uses the metadata,
So that the files scale with new Kreise and fit the web app optimally instead of carrying over my first, self-invented layout.

**Acceptance Criteria:**

**Given** the frontend repository `dortmund1826`
**When** the stores and services that load metadata are analysed (`admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*`)
**Then** `docs/metadata-format-v2.md` lists for every file who loads it, when (at start, on demand, after a search), which fields the frontend really uses, its size today (measured from `out_metadata/`) and its growth per added Gemeinde.

**Given** the findings
**When** the document proposes a target format
**Then** it compares at least two options (for example per-Kreis shards loaded on demand versus a small global index plus lazy shards) with trade-offs for first load, search, caching and delta upload, and gives a recommendation.

**Given** fields the frontend does not read
**When** the document is written
**Then** they are marked for removal.

**Given** the maintainer reviews the document
**When** one option is approved
**Then** it becomes the binding input for Stories 4.2 to 4.5, including the list of required changes in `dortmund1826` as a tracked external dependency
**And** this story contains no code change.

### Story 4.2: Per-Kreis metadata fragments

As the maintainer,
I want `genmap metadata` to write the metadata of each Kreis as self-contained fragments,
So that each contributor produces only their own fragments and the global files can be assembled without the other Kreise's data.

**Acceptance Criteria:**

**Given** the approved format
**When** `genmap metadata` runs
**Then** it writes `KATASTER_PATH/out_metadata_kreise/<kreis>/…` with the fragments of every Kreis as designed, based only on done data
**And** a manifest listing every file with its SHA-256, the Gemeinde ids and the bounding boxes it covers.

**Given** the same data
**When** the command runs twice
**Then** all files are byte-identical (stable key order, no timestamps, AD-5).

**Given** only one Gemeinde was regenerated
**When** `genmap metadata` runs
**Then** only that Gemeinde's fragments differ.

**Given** the legacy `out_metadata/`
**When** the command runs
**Then** it is still written unchanged until Story 4.5 retires it.

### Story 4.3: Assemble the global metadata files from fragments

As the maintainer,
I want the global metadata files assembled from the fragments of all Kreise,
So that a contributor who owns only some Kreise still publishes correct global files.

**Acceptance Criteria:**

**Given** the published fragments of all Kreise in the public bucket (location per the approved format, default `metadata/<kreis>/`)
**When** the assemble step runs
**Then** the global or index files of the approved format are built without a database and byte-identical whichever contributor runs it.

**Given** the format option `legacy`
**When** the assemble step runs for all Kreise
**Then** the result equals the global files that `genmap metadata` writes today from a database holding all Kreise (byte-identical or semantically equal after key sorting), as regression anchor.

**Given** a Gemeinde id appears in two Kreise
**When** the assemble step runs
**Then** it aborts naming the id and the Kreise (reuses Story 3.2).

### Story 4.4: Publish fragments and assembled files with delta upload

As a contributor,
I want `genmap publish` to upload my metadata fragments and update the assembled files,
So that I no longer need a separate script and only changed files are transferred.

**Acceptance Criteria:**

**Given** fragments in `out_metadata_kreise/<kreis>/`
**When** `genmap publish <kreise>` runs
**Then** changed fragments are uploaded to `metadata/<kreis>/` (or the path the approved format defines) and the assembled files are written to the public bucket, each only if its SHA-256 differs, and the manifest is uploaded last.

**Given** assembled files already exist
**When** they are written
**Then** this uses the conditional writes of Story 3.3 and recomputes after `412`.

**Given** `--dry-run`
**When** it runs
**Then** it lists new, changed and unchanged metadata files grouped by Kreis and writes nothing.

**Given** changed public metadata paths
**When** the run finishes
**Then** only these paths are invalidated in CloudFront (Story 2.6)
**And** the single-person reminder of Story 2.5 no longer appears.

### Story 4.5: Old and new format side by side until the frontend has switched

As the maintainer,
I want the legacy and the new metadata format published in parallel,
So that the live website keeps working while `dortmund1826` is adapted.

**Acceptance Criteria:**

**Given** `genmap publish --metadata-format=legacy|v2|both`
**When** it runs without the option
**Then** it defaults to `both` during the migration.

**Given** `legacy`
**When** it runs
**Then** it writes the old files to the old keys unchanged, assembled from the fragments, so they stay equal to what the live site reads.

**Given** `v2`
**When** it runs
**Then** it writes the new format under new keys that the live frontend does not read.

**Given** the migration documentation in `docs/`
**When** the maintainer follows it
**Then** it explains how to switch the frontend, how to check it, and how to turn `legacy` off later
**And** genmap never deletes legacy keys itself.
