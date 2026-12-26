# Metadata format v2 — target format (approved: Option C)

**Audience:** the maintainer and the developers/AI agents implementing Stories 4.2 to 4.5.
**Status:** approved 2026-12-24 (Option C, section 9). It changes no code; it is the binding input for Epic 4 and the work list for `dortmund1826` (section 7).
**Based on:** `dortmund1826` commit `5ebe01d` (HEAD on 2026-12-09, package version `2026.11.0`); genmap commit `549e872`; files in `KATASTER_PATH/out_metadata/` dated 2026-12-03/04.
**Legacy description:** [out_metadata-file-formats.md](out_metadata-file-formats.md) (source of truth: `metadataJsonWriter.ts`).

How the numbers were produced: throw-away Node scripts (not in the repo) read every file of `out_metadata/`, `JSON.stringify` it again, and compress it with `zlib.gzipSync(level 9)`. "Per Gemeinde" means the sub-object/entries of one Gemeinde, serialised on its own. Redo them after every larger data change; sizes of 2026-12-04 do not include any later Unterflächen data.

---

## 1. Purpose

The first layout (eight kinds of file at the bucket root, four of them global) was grown with the data, not designed against the web app. Epic 4 must let several contributors each publish their Kreise (FR10). This document

1. records how the frontend really loads and uses each file,
2. compares target formats,
3. recommends one, lists fields to drop, lists the changes needed in `dortmund1826`, and
4. leaves the decision to the maintainer.

---

## 2. How the frontend loads the files today

All requests are `GET <VITE_SERVER_URL>/<file>?v=<package version>` (`vite.config.mts` → `__APP_VERSION__`). Every store loads a file at most once per session (guards on `loading` / non-empty). There is no server-side search; global files are downloaded completely and filtered in memory (`searchService.searchByTerm`).

| File | Loader | Trigger | Fields used | Fields unused | Size now (raw / gzip-9) | Growth per added Gemeinde (avg / largest) |
| --- | --- | --- | --- | --- | --- | --- |
| `admin.json` | `flurStore.fetchFlure` | Start of nearly every view (`AdminStartView`, `SearchView`, `ParzelleView`, `MutterrolleView`, `HaeuserbuchView`, `QuellenView`) | `k[].{i,n,a}`, `b[].{i,n,k,a}`, `g[].{i,n,b,qv,qb,qm,qg,bb,a,hb}`, `f[].{g,n,name,qmap,box,lt}` — all of them (see below) | none; but the shape of `bb`/`box` is wasteful (section 6) | 83 945 / 14 827 B | 1.6 KB / 0.45 KB (Gemeinde incl. its Fluren); largest `castrop` 18 KB / 1.75 KB |
| `bezeichnungen.json` | `bezeichnungStore.fetchBezeichnungen` | Start of `SearchView` — **every** search type | `g,f,n,t,l` | none | 287 392 / 55 871 B (4 501 labels) | 5.9 KB / 1.3 KB; largest `mengede` 60 KB / 11 KB |
| `eigentuemer.json` | `eigentuemerStore.fetchEigentuemer` | Start of `SearchView` — **every** search type | `id,n` | none | 415 214 / 86 728 B (7 553 owners) | 8.5 KB / 2.1 KB; largest `dortmund` 80 KB / 18 KB |
| `allparzellen.json` | `allParzellenStore.fetchAllParzellen` | Only when the search type is `parzelle` (and the term looks like `12-34`) | `n,a,p` | none | 2 437 706 / 414 045 B (58 346 parcels) | 49.7 KB / 8.5 KB; largest `dortmund` 230 KB / 39.7 KB |
| `parzellen_<g>_<f>.json` | `parzelleStore.fetchParzellen` | On demand: `ParzelleView` of one Flur | `n,f,r,e,a,k,l,t,p,i,b[].{b,n},u[].{e,a,t,k,f,r}` | `b[].t` (typed in the writer doc, never mapped, absent in all files) | 9 993 814 / 1 439 111 B in 272 files, largest 112 759 B (`wickede_3`) | one Gemeinde ≈ 204 KB raw on average (5.5 Fluren) |
| `mutterrollen_<g>.json` | `mutterrolleStore.fetchMutterrollen` | On demand: `MutterrolleView` of one Gemeinde (loads the whole Gemeinde) | `n`, `r[].{f,p,a,k,t,l,e,x}` | **`u[]`** — not mapped by the store, no view reads it | 6 735 569 / 1 218 646 B in 49 files, largest 700 523 B (`dortmund`) | ≈ 137 KB raw on average |
| `haeuserbuch_<g>.json` | `haeuserbuchStore.fetchHaeuserbuch` | On demand from the Häuserbuch views/components and `LayerDetailsView`; **for every Gemeinde with `hb: true` when the search type is `haeuserbuch`** | `b,t,q,u,s` and everything below them | none | 1 218 208 / 307 626 B (1 file: `dortmund`) | only Gemeinden that have a Häuserbuch |

Verified by `grep` over `src/` of `dortmund1826` (not only the store types):

- `qv`, `qb`, `qm`, `qg` (sources of survey, Flurbuch, Mutterrollen, Güterverzeichnis) **are rendered** in `ParzelleView.vue` (lines 175–186; `qm` and `qg` only when truthy) and `qv`, `qb` in `QuellenView.vue`; `qmap` and `lt` per Flur likewise (`ParzelleView`, `QuellenView`). The "check" item of the story is resolved: keep them.
- `bb`/`box` are used in three places: `searchService` (`searchResult.location = gemeinde.bbox / flur.bbox`), `Map.vue` (`map-highlight-location` takes `loc[0]` and `loc[2]` of a 5-point ring as the two corners for `fitBounds`) and `utils/adminBounds.ts` (min/max over all points).
- `Parzelle.u` (Unterflächen) is read in `ParzelleView.vue` (column visibility, line ~71). `Mutterrolle.u` is read nowhere.
- Gemeinde/Flur lookups in `flurStore` are linear `find`/`filter` over arrays: fine at 49 Gemeinden / 272 Fluren, worth revisiting around ten times that.

### What happens at the transport level

- genmap writes metadata objects with `ContentType: application/json`, `CacheControl: no-cache`, **no** `Content-Encoding` (`metadataStore.writeObject`). Tiles, in contrast, are stored gzip-encoded. **Verified by the maintainer in the CloudFront console on 2026-12-24** (behavior `Default (*)`, origin `S3-dortmund1826.de`): "Compress objects automatically: Yes", cache policy `Managed-CachingOptimized` (managed policy: gzip and Brotli, no query strings, headers or cookies in the cache key). So the gzip transfer numbers of this document apply to the metadata files; v2 fragments need no `Content-Encoding` of their own. There is also a viewer-request CloudFront Function on this behavior (name starts with `spa…`, presumably an SPA rewrite); it was not inspected — Story 4.4 must check that it does not rewrite `/metadata/…/*.json` paths.
- CloudFront's automatic compression only applies to objects between 1 000 B and 10 000 000 B. `allparzellen.json` (2.4 MB) is inside; at ≈ 4.1× today's number of Gemeinden (≈ 200 Gemeinden) it exceeds 10 MB raw and would be sent **uncompressed**. That is the hard ceiling for the single-file layout, independent of taste.
- The `?v=<version>` query string is **not** part of the CloudFront cache key (`CachingOptimized` forwards no query strings); it only matters to the browser cache. The origin header `Cache-Control: no-cache` leads to revalidation in the browser; in CloudFront the managed policy has a minimum TTL of 1 s, so an uploaded object is served fresh within about a second (to be confirmed by Story 2.7's verification, not tested here). Consequence for the options: a changed fragment becomes visible to users almost at once; the CloudFront invalidation of Story 2.6 is a safety net, not a requirement. Many small files still cost one revalidation round trip each per visit.

---

## 3. Findings

### What actually hurts

1. **Ownership, not size, is the first problem.** The four global files are produced from the contributor's own database. A second contributor with only their Kreise would overwrite them with files lacking the first one's Gemeinden. The per-Flur/per-Gemeinde files are already keyed by Gemeinde and written by that Gemeinde's owner — they are already "fragments" and need no redesign.
2. **Eager downloads in the search view.** `SearchView` fetches `bezeichnungen.json` and `eigentuemer.json` at start regardless of the search type (`SearchView.vue` lines 29–31): 55.9 + 86.7 = 142.6 KB gzip on every visit, although
   - `lage` needs only `bezeichnungen`,
   - `owner` needs only `eigentuemer`,
   - `parzelle` needs `allparzellen` and `eigentuemer` (to print the owner name behind a hit), not `bezeichnungen`,
   - `haeuserbuch` needs neither.
   This is a frontend-only fix (no format change) and worth doing whatever is decided.
3. **Size is second, and still modest.** The four global files together are 3.22 MB raw / 571 KB gzip (`allparzellen` 72 % of the gzip bytes). They grow linearly with the number of Gemeinden:

   | Scenario | Gemeinden | raw total | gzip total | `allparzellen.json` raw | first load of a `parzelle` search, gzip |
   | --- | --- | --- | --- | --- | --- |
   | now | 49 | 3.2 MB | 0.57 MB | 2.4 MB | 0.57 MB (all four files) |
   | 2× | ≈ 98 | 6.4 MB | 1.1 MB | 4.9 MB | 1.1 MB |
   | 10× | ≈ 490 | 32 MB | 5.7 MB | **24 MB (> 10 MB: uncompressed)** | 5.7 MB if compressed, ≈ 28 MB if not |

   (linear extrapolation of today's averages.)
4. **One Kreis holds almost everything.** `dortmund` has 48 of 49 Gemeinden (the other Kreis, `bochum`, has 1). Per-Kreis shards would therefore be as large as the global files today: allparzellen 412 KB, eigentuemer 84 KB, bezeichnungen 56 KB gzip for `dortmund`, against 414 / 87 / 56 KB globally. A Kreis shard fixes ownership but not size, until Kreise become more evenly sized. Per the maintainer (2026-12-09) this is historical: Kreis Dortmund is nearly complete and future growth comes almost only from other Kreise. So the `dortmund` shard is expected to stay roughly at today's size (allparzellen ≈ 2.4 MB raw, below the 4 MB split trigger of section 4), rarely changes (cheap delta, stable cache), and growth shows up as additional, individually small Kreis shards, each written by its own contributor. That is the case Option C is built for; the growth of the unfiltered search is then the *number* of Kreis shards (requests) and the summed bytes, not the size of one shard.
5. `admin.json` (14.8 KB gzip) is small and needed everywhere. It is the natural index. It merges all Kreise, so it needs an assembly step (FR10) or a per-Kreis split with a small assembled index.

### What does not hurt

- The per-Flur `parzellen_*`, per-Gemeinde `mutterrollen_*` and `haeuserbuch_*` files: loaded on demand, largest 700 KB raw, no cross-file joins beyond Gemeinde id + Flur nr / Artikel-Nr. A per-Gemeinde or per-Kreis split loses no join (no code resolves anything across Kreise).
- Key abbreviations: they are mapped in the stores; changing them is a frontend change without measured benefit. Keep them.

---

## 4. Options

Constraints all options must honour (already decided, see story 4.1 Dev Notes and the architecture): byte-stable output (AD-5, stable key order, no timestamps), delta by SHA-256, one writer per fragment, conditional writes (`If-Match`/`If-None-Match`) only for shared/assembled objects (AD-10, Story 3.3), assembly from published fragments without a database and byte-identical whichever contributor runs it, Gemeinde-id clash detection (Story 3.2) reused by the assembler, legacy files unchanged until Story 4.5 retires them, v2 uses new keys the live frontend does not read.

### Option A — Legacy files, assembled from fragments (baseline)

- **Layout:** unchanged keys at the bucket root. Fragments per Kreis under `metadata/<kreis>/` (`admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json` of that Kreis' Gemeinden); the assembler merges them into the four global files (`admin.json` hierarchy union; the other three: union of the Gemeinde keys / concatenated arrays in a fixed order).
- **One contributor's fragment:** their own Kreis' four files, written from their database.
- **Assembly:** read all fragments of all Kreise from the bucket, sort by Kreis id then Gemeinde id, serialise; conditional write of the four global files (recompute after `412`).
- **First load / search / cache:** as today (571 KB gzip at 49 Gemeinden for a parcel search; 142.6 KB for the others unless the frontend fix of section 3 is applied). Cache behaviour as today.
- **Delta / invalidation:** per Kreis fragment plus 4 assembled files, always the full global file changes when any Gemeinde changes (1–2.4 MB raw upload). Invalidation: the four global paths.
- **Frontend change:** none.
- **Risks:** does not solve size; hits the 10 MB CloudFront compression limit at ≈ 200 Gemeinden; every contributor re-uploads the whole of `allparzellen.json` on every publish.
- **Role:** it is the `legacy` mode of Story 4.5 in every case. It is the baseline, not necessarily the target.

### Option B — Per-Gemeinde shards plus a small assembled index

- **Layout:** `metadata/<kreis>/<gemeinde>/{allparzellen,eigentuemer,bezeichnungen}.json` (each the value of that Gemeinde in today's file: allparzellen `{ "<flur>": [ {n,a,p} ] }`, eigentuemer `[ {id,n} ]`, bezeichnungen `[ {f,n,t,l} ]` — the `g` key is implied by the path) plus a per-Kreis `metadata/<kreis>/admin.json` fragment and one assembled `admin.json` index (the same shape as today plus, per Gemeinde, a `k` Kreis-path hint if the frontend needs it, see section 7).
- **One contributor's fragment:** all files below their Kreis' directory, only their own Gemeinden. No conditional write needed (one writer).
- **Assembly:** only the small index (`admin.json`, 14.8 KB gzip now, ≈ 150 KB at 490 Gemeinden) is assembled. Everything else needs no assembly at all.
- **First load:** `admin.json` + only the shards of the Gemeinden selected in the filter. Unfiltered search (`__all`): one request per Gemeinde and file type (49 now, 490 at 10×). Per-file gzip overhead is real: sharded gzip bytes are 1 % (allparzellen), 16 % (eigentuemer) and 13 % (bezeichnungen) larger than the global files today.
- **Search:** the search loads shards lazily and must wait for the set of shards that the admin filter selects; progressive results are possible.
- **Cache / delta / invalidation:** best delta (only the changed Gemeinde's files change); one invalidation path per changed file, or a wildcard `/metadata/<kreis>/<gemeinde>/*`. With `no-cache`, each shard costs a revalidation round trip per visit.
- **Frontend change:** 3 stores + `searchService` + `SearchView` (see section 7).
- **Risks:** up to 490 parallel requests on an unfiltered search at 10×; more objects to verify and invalidate.

### Option C — Per-Kreis shards plus a small assembled index

- **Layout:** `metadata/<kreis>/{allparzellen,eigentuemer,bezeichnungen}.json` (the same content as the Kreis' slice of today's files, i.e. the same shape as the legacy files restricted to that Kreis's Gemeinden) plus `metadata/<kreis>/admin.json` and an assembled `admin.json` index that additionally lists the Kreis shards (name, size, SHA-256).
- **One contributor's fragment:** their Kreis directory. One writer per fragment.
- **Assembly:** only the small index.
- **First load:** `admin.json` + one request per Kreis and file type (2 now). Today's numbers are nearly the same as the global files (one Kreis holds 98 % of the data), so **no size benefit today**; the benefit is: one request per Kreis, filter by Kreis is natural (`kreis-<id>` is a filter value of the search view), and ownership matches the unit of upload.
- **Delta / invalidation:** a change in one Gemeinde rewrites its Kreis shard (≤ 412 KB gzip for allparzellen today). The invalidation unit is the Kreis shard.
- **Frontend change:** the same 3 stores, but with fewer, larger requests; `Map` of Gemeinde → Kreis from `admin.json`.
- **Risks:** a very big Kreis (Dortmund) stays big; the shard grows with the Kreis. If one Kreis outgrows a limit, it has to be split into per-Gemeinde files, i.e. B for that Kreis (see the trigger below).

### Option D — Client-oriented search bundle

Combine `eigentuemer` and `bezeichnungen` per Gemeinde into one "name search" shard (`lage` and `owner` both search names), keep `allparzellen` separate. Saves requests (one per Gemeinde instead of two) at the cost that an `owner` search also downloads labels. Findings show no need: the search type decides what to load (section 3, point 2), and merging works against that. Rejected for now; no search engine either.

### Comparison

| Criterion | A assembled legacy | B per-Gemeinde + index | C per-Kreis + index |
| --- | --- | --- | --- |
| Fixes ownership problem | yes (after assembly) | yes | yes |
| Assembly needed | all four files, full read of all fragments | index only | index only |
| First load, parcel search, now | 571 KB gz | ≈ 571 KB gz + 16 % overhead if unfiltered; ≈ 10–60 KB if one Gemeinde is selected | ≈ 571 KB gz (filter by Kreis does not reduce much today) |
| Requests, unfiltered | 4 | 3 × 49 + 1 | 3 × 2 + 1 |
| Requests at 10× | 4 | 3 × 490 + 1 | 3 × 20 + 1 (if 20 Kreise) |
| Largest single object at 10× | 24 MB raw (uncompressed over CloudFront) | ≈ 230 KB raw | one Kreis shard, grows with the Kreis |
| Delta upload per change | up to 2.4 MB raw | the Gemeinde's files | the Kreis shard |
| Invalidation | 4 paths | per Gemeinde | per Kreis |
| One writer per fragment | fragments yes, global files shared (conditional write) | yes everywhere except index | yes everywhere except index |
| Frontend change | none | 3 stores, search service, view | 3 stores, search service, view |
| Fits Epic 4 stories 4.2–4.5 | yes | yes | yes (path `metadata/<kreis>/` as in the epic) |

### Recommendation

**Option C now, with the numerical trigger to refine a Kreis to B**, plus the lazy-loading fix of section 3:

1. It fixes the actual problem (ownership) with the least moving parts: the fragment is exactly what the contributor generates, one directory per Kreis under `metadata/<kreis>/`, the unit already used for manifests and the IAM policy of Story 2.1 (`manifests/<kreis>/…`). The only assembled file is the small `admin.json` index, which stays tiny (14.8 KB gzip).
2. The measurements do not justify B's request fan-out: 49 Gemeinden is 571 KB gzip for the biggest search, and one Kreis holds 98 % of it.
3. Growth comes from new Kreise (maintainer, 2026-12-09), each with its own contributor and its own small shard: this matches C's unit of ownership and keeps the large `dortmund` shard stable. Re-check B only if the number of Kreise makes the unfiltered search request count a problem (about 3 requests per Kreis).
4. Option A is kept as the `legacy` output and as the safety net; it is not the target because it keeps one 24 MB file at 10× and a shared-write for every publish.
5. **Trigger to split a Kreis into per-Gemeinde shards (B):** when any `metadata/<kreis>/allparzellen.json` exceeds **4 MB raw** (≈ 2× today's `dortmund`; well below CloudFront's 10 MB compression ceiling) or the gzip total of the files of a parcel search exceeds **1.5 MB**, the writer starts emitting `metadata/<kreis>/<gemeinde>/…` for that Kreis and the index lists which form each Kreis uses. The index format below already allows this (`s` list per Kreis).

For the per-Flur / per-Gemeinde files see decision D2 in section 9.

### Concrete shape of the recommendation (Option C)

```
metadata/<kreis>/admin.json          fragment: { "k":[…1 Kreis…], "b":[…its Bürgermeistereien…], "g":[…], "f":[…] }   (legacy shape, restricted to the Kreis)
metadata/<kreis>/allparzellen.json   { "<gemeinde>": { "<flur>": [ {"n","a","p"} ] } }                              (legacy shape, restricted to the Kreis)
metadata/<kreis>/eigentuemer.json    { "<gemeinde>": [ {"id","n"} ] }
metadata/<kreis>/bezeichnungen.json  [ {"g","f","n","t","l"} ]
<index key per decision D1>          assembled index (below; the legacy admin.json stays untouched until Story 4.5)
```

The Kreis files keep the legacy shape and key names, so the legacy assembly (A) is a plain merge and the frontend parsers need only a different URL plus a loop over Kreise.

Assembled index `admin.json` (v2) — the legacy fields untouched, plus a `s` array so the frontend knows which shards exist (no hard-coded Kreis list):

```json
{
  "k": [ { "i": "dortmund", "n": "Dortmund", "a": [] } ],
  "b": [ { "i": "aplerbeck", "n": "Aplerbeck", "k": "dortmund", "a": [] } ],
  "g": [ { "i": "dortmund", "n": "Dortmund", "b": "…", "qv": "…", "qb": "…", "qm": "…", "qg": "…", "bb": [[7.45,51.50],[7.48,51.52]], "hb": true } ],
  "f": [ { "g": "dortmund", "n": 1, "name": "…", "qmap": "…", "box": [[7.45,51.50],[7.48,51.52]], "lt": "…" } ],
  "s": [ { "k": "dortmund", "p": "metadata/dortmund/", "h": "<sha256 of the Kreis admin fragment>" } ]
}
```

Key order and array order are fixed (Kreis id, Bürgermeisterei id, Gemeinde id, Flur nr); no timestamps. (`bb`/`box` shape: section 6.) Story 4.5 keeps legacy and v2 under separate keys, so the v2 index must not be written to the live `admin.json`; the proposal is `metadata/index.json`. The final key name is decision D1.

---

## 5. Cost of publishing without a conditional re-merge

Metadata files today are not re-merged: if someone else changed a file the run aborts (`docs/publishing-access.md`). With option C the only shared object is the index, so the abort-and-retry path of Story 3.3 (recompute after `412`) is needed for exactly one file per publish; the fragments are single-writer and need no conditional write.

---

## 5a. Requirement: v2 runs in parallel to the legacy format (maintainer, 2026-12-09)

The maintainer must be able to upload and test v2 while the live website keeps reading the legacy files. This is a binding requirement for every option; it is why Story 4.5 exists, and it constrains the format:

1. **Disjoint keys.** Every v2 object lives under the prefix `metadata/` (fragments, manifest, index). No v2 key may equal a legacy key: the legacy names at the bucket root (`admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*`) are never written by a v2-only publish. In particular the v2 index is **not** called `admin.json` (decision D1, proposal `metadata/index.json`). If D2 moves `parzellen_*` etc. under `metadata/<kreis>/`, their copies are new keys as well; the root copies stay for the live site.
2. **v2-only publish is a pure addition.** `--metadata-format=v2` (Story 4.5) uploads only `metadata/…` and invalidates only `/metadata/*` paths; it changes no byte the live site reads. `legacy` and `both` keep writing the root files, assembled from the fragments, equal to what the live site reads.
3. **No coupling in content.** The v2 files carry the same data as the legacy ones (same ids, same keys, section 6 only drops unused fields), so a test against v2 shows what the live site will show after the switch.
4. **A separate local build of the frontend reads v2; production is not touched.** The legacy reader stays the default; v2 is opt-in (change 9 in section 7), so a local build or a test deployment can point at v2 while `dortmund1826` in production is untouched. Reading from the production CloudFront is read-only and harmless; the upload of v2 objects is a write to production and, per the live-website rule, is done only after explicit confirmation.
5. **The genmap upload is testable on its own, before the frontend is migrated** (maintainer, 2026-12-09). The v2 side of genmap must be usable end to end without any frontend change: `genmap metadata` (v2 fragments locally), `genmap publish <kreise> --metadata-format=v2 --dry-run` (plan: new/changed/unchanged per Kreis, writes nothing), the real v2-only upload, and the read-back check after writing (per file). First against a local test store (`S3_ENDPOINT`, see `zwei-mitwirkende-test.md`), then against production. The v2 upload can be repeated at will: a re-run uploads only what changed (delta by SHA-256) and v2 objects nobody reads cannot break the live site. Consequence for 4.4/4.5: the v2 path must not depend on the legacy files being present or published in the same run.
6. **Retiring legacy is a separate, later, manual step** (Story 4.5): genmap never deletes legacy keys.

## 6. Fields to remove or shrink (AC 3)

Measured on the files of 2026-12-04.

| # | Field | Finding | Saving | Needs a frontend change? |
| --- | --- | --- | --- | --- |
| 1 | `mutterrollen_*` → `u` (Unterflächen of the owner) | Not mapped by `mutterrolleStore`, not read by any view; `[]` in all 7 543 entries today (written by `metadataJsonWriter` line 333 from `e.subareas`). If Unterflächen data is later populated, this field would silently grow with data nobody reads. **Remove.** | 52 801 B raw (`,"u":[]` × 7 543), 1 604 B gzip; more once populated | no |
| 2 | `parzellen_*` → `b[].t` (building type) | Typed in the writer doc, never mapped by `parzelleStore`, absent in all 8 457 buildings. **Remove from writer type and docs.** | 0 B (never written) | no |
| 3 | `parzellen_*` → `u` and `i` when empty | The store handles absent values (`p.u == null ? [] : …`, `mapInfos(undefined)`), `b` is already omitted when empty. All 58 346 `u` are `[]`, 57 219 of 58 346 `i` are `[]`. **Omit when empty** (do not remove: the frontend reads `u`, `i`). | 808 955 B raw (−8.1 %), 23 579 B gzip (−1.6 %) | no |
| 4 | `admin.json` → `bb` and `box` (5-point ring) | Neither `adminBounds` nor `Map` needs the ring: `adminBounds` takes min/max of all points; `Map.vue` takes corners 0 and 2 for `fitBounds`, and for an array of two points (`Array.isArray(target.location[0])` branch) it already takes both. The rings are **not axis-aligned** (all 321 rings differ from the min/max rectangle), so today the map fits to corners 0/2 of a slightly rotated quad. Replace by the min/max box as two points `[[minLng,minLat],[maxLng,maxLat]]`. | ≈ 16 KB raw (−19 %), ≈ 4.2 KB gzip (−28 %) of `admin.json` (measured with corners 0 and 2: 67 807 raw / 10 641 gzip; min/max within a few bytes) | **none** for the form of two points (existing branches; slight difference in the fitted rectangle). Add a regression test in `dortmund1826` for `adminBounds` and `Map` fit. |
| 5 | `admin.json` → empty `a` on Kreis/Bürgermeisterei/Gemeinde, `hb:false` | Handled by the store (`mapInfos` tolerates absent, `hb ?? false`). | < 1 KB | no; **not worth it alone**, apply only together with other changes |

Not removable (checked, used): `qv`, `qb`, `qm`, `qg`, `qmap`, `lt`, all keys of `allparzellen`, `eigentuemer`, `bezeichnungen`, `haeuserbuch_*`, `parzellen_*` except those above.

---

## 7. Required changes in `dortmund1826` (external dependency, tracked outside genmap)

Numbered so they can be copied into an issue. All refer to HEAD `5ebe01d`.

1. **`src/views/SearchView.vue` lines 29–31:** do not call `fetchBezeichnungen()` and `fetchEigentuemer()` at start. Fetch by search type: `lage` → bezeichnungen; `owner` → eigentuemer; `parzelle` → allparzellen + eigentuemer; `haeuserbuch` → neither. (Independent of the format; also valid for option A; saves ≈ 143 KB gzip per visit of other search types.)
2. **`src/stores/flurStore.ts`:** read the v2 index `metadata/index.json` (D1); ignore unknown key `s`; expose the Kreis of a Gemeinde (`gemeinde.buergermeisterei.kreis.id` already exists).
3. **`src/stores/allParzellenStore.ts`, `eigentuemerStore.ts`, `bezeichnungStore.ts`:** load `metadata/<kreis>/<file>.json` for each Kreis (all Kreise from the index, or only the Kreise of the current admin filter) and merge. Keep the in-memory shape.
4. **`src/services/searchService.ts`:** no logic change; the stores keep their shape. When the filter is `kreis-<id>`, `bmstr-<id>` or a Gemeinde, the caller may load only the matching Kreis.
5. **`src/stores/parzelleStore.ts`, `mutterrolleStore.ts`, `haeuserbuchStore.ts`** (D2 = move): build `<base>/<kreis>/parzellen_<g>_<f>.json`, `<base>/<kreis>/mutterrollen_<g>.json`, `<base>/<kreis>/haeuserbuch_<g>.json` with `<base>` = `metadata` in v2, from the Gemeinde's Kreis (`gemeinde.buergermeisterei.kreis.id`, known from the index).
6. **`utils/adminBounds.ts`, `components/Map.vue`:** none if `bb`/`box` become two points (the existing branches handle it); add tests (`adminBounds.spec.ts`) with the two-point form (D3). The five-point form stays accepted as long as the legacy format can be read.
7. **Version:** bump the package version with the release that reads v2 (the `?v=` parameter); since objects are `no-cache`, no cache problem arises, but keep it consistent.
8. **Switch-over:** only after genmap writes both formats (Story 4.5 `both`) and the v2 objects are verified in the bucket.

9. **Build-time switch for v2 (decision D6, section 5a):** one place that decides the metadata base path and format, driven by a build-time variable (for example `VITE_METADATA_FORMAT=v2`, default legacy). The stores must call this one place instead of building `VITE_SERVER_URL + '/<file>'` themselves. No runtime/query-parameter switch: v2 is tested with a new local build against production, never by toggling the production site.
---

## 8. Consequences for Stories 4.2 to 4.5

- **4.2:** `genmap metadata` writes `out_metadata_kreise/<kreis>/{admin,allparzellen,eigentuemer,bezeichnungen}.json` with the legacy shape (same writer logic as today, filtered by Kreis through the `g.b → b.k` relation of `admin.json`), plus a manifest (files, SHA-256, Gemeinde ids, bboxes). The legacy `out_metadata/` stays unchanged. The v2 changes of section 6 (items 1–4) apply to the v2 output only; the legacy output keeps its bytes until Story 4.5 retires it.
- **4.3:** the assembler merges the per-Kreis `admin.json` fragments into (a) the legacy `admin.json` (union; this is the regression anchor: byte-equal to what `genmap metadata` writes from a database with all Kreise) and (b) the v2 index. Legacy `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json` are merged from the Kreis files by Gemeinde id. Gemeinde-id clashes between Kreise abort (Story 3.2).
- **4.4:** fragments go to `metadata/<kreis>/…`, one writer, plain delta by SHA-256 (no conditional write needed except for the index and the assembled legacy files). Invalidate only changed paths (Story 2.6). Gzip: if CloudFront compression turns out to be off, the writer may store fragments with `Content-Encoding: gzip` (sha256 of the stored bytes, as for tiles); not needed: CloudFront compression is on (D4).
- **4.5:** `--metadata-format=legacy|v2|both` maps to: `legacy` = assembled legacy files at the root (Option A output, unchanged keys); `v2` = `metadata/<kreis>/…` and the index key, the default since 2026-12-26; `both` = both. genmap never deletes legacy keys.
- **Decided in 4.4 (2026-12-26): removal stays manual** (prefix `metadata/<kreis>/` or `metadata/index.json`, in the AWS console); genmap only reports leftovers. Background: **removing v2 objects after a test (maintainer, 2026-12-09).** genmap never deletes keys (see the note on `s3:DeleteObject` in `publishing-access.md`), so v2 test objects under `metadata/` can only be removed by hand in the AWS console. The alternative, an explicit and confirmed delete command restricted to the `metadata/` prefix, was not built. Remote `metadata/` keys without a local counterpart (deferred-work, 2026-11-29) are now reported as "nicht mehr erzeugt".
- **IAM / `publish-policy`:** per-Kreis write rights become `metadata/<kreis>/*` next to `manifests/<kreis>/*`. The root-level metadata names (`admin.json`, …, `parzellen_*`) must stay writable by whoever publishes the global (legacy) files, as today.

### Fragment manifest (Story 4.2)

`out_metadata_kreise/<kreis>/manifest.json` (no genmap version, no timestamp, so a version bump alone never changes a hash):

```json
{ "manifestVersion": 1, "kreis": "dortmund",
  "gemeinden": [ { "id": "annen", "bbox": [7.3475, 51.4097, 7.3912, 51.4687] } ],
  "files": { "admin.json": "<sha256>", "parzellen_annen_1.json": "<sha256>" } }
```

`files` lists every file of the Kreis directory except the manifest (keys in code unit order, SHA-256 of the written bytes); `gemeinden[].bbox` is `[minLng, minLat, maxLng, maxLat]`, sorted by id. The fragment `admin.json` writes `bb` (Gemeinde) and `box` (Flur) directly as two points `[[minLng,minLat],[maxLng,maxLat]]` (D3). Consequence for 4.3: the legacy five-point ring cannot be restored from fragments, so the regression anchor for the assembled legacy `admin.json` can only be semantic (equal after normalising `bb`/`box` to min/max and sorting), not byte-identical. Fragment orders are code unit orders (never `localeCompare`) and differ from the legacy order on purpose.

### Assembly (Story 4.3)

`genmap metadata-assemble [--source local|public] [--format legacy|v2|both] [--out <folder>]` reads the fragments (`--source local`: `KATASTER_PATH/out_metadata_kreise`, `--source public`: `metadata/<kreis>/` in the public store, read only) and writes the assembled files into a local folder (default `KATASTER_PATH/out_metadata_assembled`, the files under their bucket keys). It needs no database and uploads nothing.

- **Verified reads:** `manifest.json` is read first; every other file is checked against its SHA-256 in the manifest. A mismatch (half-uploaded publication, damaged object) aborts, nothing is assembled from unverified bytes. A Kreis folder without manifest is skipped with a warning.
- **Id clash:** a Gemeinde, Bürgermeisterei or Kreis id in two Kreise aborts and names the id and the Kreise (a Gemeinde never moves between Kreise, D5).
- **`v2`:** `metadata/index.json` = `{ "k", "b", "g", "f", "s" }`, the union of the Kreis `admin.json` fragments plus `s` = `[ { "k": "<kreis>", "p": "metadata/<kreis>/", "h": "<sha256 of the Kreis admin.json from its manifest>" } ]` sorted by `k`.
- **`legacy`:** `admin.json` (without `s`), `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json`, all in code unit order. `bb` and `box` stay two-point boxes: the five-point ring of the old files cannot be restored (D3), the frontend reads both forms.
- **Regression anchor (semantic, not byte-equal):** with all Kreise, `legacy` equals the files of `genmap metadata` after normalising `bb`/`box` of the old `admin.json` to the min/max box (`toTwoPointBox`), keeping only Gemeinden with local data and sorting everything by code unit (`metadataFragments.splitAdminByKreis`, `slice*`). The old `localeCompare` order is deliberately not reproduced. Manual run: `genmap metadata`, then `genmap metadata-assemble --format legacy --out <folder>` and compare with `out_metadata` after that normalisation (the spec `metadataAssemble.spec.cjs` holds the same comparison on a fixture).
- The result depends only on the fragment bytes: the same input gives the same bytes on every machine and in any read order.

### Publishing (Story 4.4)

`genmap publish <kreise>` uploads the fragments after the tiles and the tilejson; there is no new option.

- **Upload list:** the files of `out_metadata_kreise/<kreis>/manifest.json`, to `metadata/<kreis>/<name>`, only if the SHA-256 differs from `x-amz-meta-sha256`. `Content-Type: application/json`, `Cache-Control: no-cache`, no `Content-Encoding`. Order per Kreis: other files, `admin.json`, `manifest.json`; the index last.
- **Checked before any write:** the own files against the manifest, `checkFragment`, and id clashes with the other published Kreise. A requested Kreis without local manifest only gives a warning.
- **Index:** `metadata/index.json` = `assemble(fragments, 'v2')` of the local fragments of the requested Kreise and the published ones of all others, written conditionally (3 attempts). If another Kreis' published fragment cannot be verified, the index is not written (exit code 1).
- **Invalidation:** only written paths; more than 50 under one Kreis become `/metadata/<kreis>/*`.
- **Nothing is deleted:** objects without local counterpart are listed as "nicht mehr erzeugt".
- **Legacy files:** see "Legacy files (Story 4.5)" below.

### Legacy files (Story 4.5)

`genmap publish <kreise> [--metadata-format=legacy|v2|both]`, default `v2`: the files the live website reads are only written with `legacy` or `both`. The fragments are uploaded in every format.

- `legacy`/`both` write the root files: the four global files assembled from all Kreise, the per-Gemeinde files of the requested Kreise as fragment bytes. `admin.json` is ordered by names like the old writer (lower case, umlauts folded, no locale API); the index keeps its id order.
- Global files and index are written conditionally in one retry loop; per-Gemeinde files abort on a conflict.
- Content that would disappear from the published `admin.json` needs a separate confirmation; if the global files are blocked (that question declined, live `admin.json` unreadable, another Kreis unverifiable, id clash), no root file at all is written; every overwritten root file is saved to `out_backup_metadata/<run>/` first.
- `--metadata` (without Kreise) stays as the fallback that uploads `out_metadata/`; together with Kreise it is rejected.
- Migration and restore: `publishing-access.md`.

---

## 9. Decision

Option C is approved and D1–D6 are answered. Stories 4.2–4.5 are written against this section.

- **Approved option:** **C** — per-Kreis fragments under `metadata/<kreis>/` plus a small assembled index, with the split trigger to per-Gemeinde shards (section 4, point 5), the lazy loading by search type (section 7, item 1), and the parallel operation of section 5a (maintainer approval).
- **Date:** 2026-12-24
- **D1 — v2 index key:** `metadata/index.json` (approved 2026-12-24). **Answered.**
- **D2 — `parzellen_*`, `mutterrollen_*`, `haeuserbuch_*`:** stay at the bucket root (cheapest; no frontend URL change; IAM cannot scope them per Kreis) **or** move under `metadata/<kreis>/` (≈ 322 new keys uploaded once by delta; the frontend builds the URL from the Gemeinde's Kreis; per-Kreis IAM scoping and ownership become possible). Recommendation: move, because ownership by prefix is the point of Epic 4 and the one-time upload is cheap. **Decided 2026-12-24: move.** In v2 the files live at `metadata/<kreis>/parzellen_<gemeinde>_<flur>.json`, `metadata/<kreis>/mutterrollen_<gemeinde>.json` and `metadata/<kreis>/haeuserbuch_<gemeinde>.json`; the root copies stay for the legacy format. Section 7 item 5 applies (frontend builds the URL from the Gemeinde's Kreis). **Answered.**
- **D3 — `bb`/`box` as two points** (section 6, item 4): yes, min/max form `[[minLng,minLat],[maxLng,maxLat]]` (approved 2026-12-24); applies to the v2 output only. **Answered.**
- **D4 — CloudFront compression on?** Yes (maintainer, 2026-12-24, console: compress automatically = Yes, `Managed-CachingOptimized`). No `Content-Encoding` needed on the fragments; the 10 MB ceiling of section 2 applies. **Answered.**
- **D5 — does a Gemeinde ever move between Kreise?** No (maintainer, 2026-12-09): the data is a fixed time slice; should it ever happen, the Gemeinde gets a new id. Per-Kreis paths are therefore stable, and a Gemeinde id appearing in two Kreise is always a clash (Story 3.2), never a move. **Answered.**
- **D6 — how the frontend selects v2 for testing:** a new local build against production (build-time variable), no runtime switch on the production site (maintainer, 2026-12-09). **Answered.**
- **Status of the `dortmund1826` change list (section 7):** not started. This document is handed to an agent working in `dortmund1826` later (maintainer, 2026-12-24); section 7 is its work list.
