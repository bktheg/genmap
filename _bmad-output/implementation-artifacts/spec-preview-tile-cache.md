---
status: in-review
slug: preview-tile-cache
---

# Spec: Preview vector-tile caching

## Goal

Make the `preview` server serve vector tiles fast by caching each generated MVT
tile (in-memory + on-disk) between map-generation runs, and invalidate the cache
whenever the served data is regenerated.

## Context

- `src/services/preview/vectortiles.ts` runs an expensive multi-CTE PostGIS query
  on every `/tiles/:z/:x/:y.:format` request. No caching exists; identical tiles
  are recomputed on every pan/zoom. It also `console.log`s the full SQL + env per
  request.
- The `preview` server (long-running) runs as a **separate process** from the
  `generate`/`map` commands, so invalidation must work cross-process.
- Served tables: `kataster_areas_1826`, `kataster_gen_buildings`,
  `kataster_gen_strassen`, `kataster_gen_bezeichnungen`, `kataster_gen_admin`.
  These are (re)written by `generate`, `map`, and `generate-info`.

## Tasks

1. **New module `src/services/preview/tileCache.ts`**
   - Cache root: `path.join(process.env.KATASTER_PATH, 'tilecache')` (read at
     module load, matching `preview.ts`).
   - Generation token: file `tilecache/generation.txt` holding a token string.
     Disk tiles live under `tilecache/<token>/<z>/<x>/<y>.mvt`.
   - In-memory `Map<string,Buffer>` with a simple size cap + insertion-order
     eviction, keyed by `<token>/<z>/<x>/<y>`.
   - `get(z,x,y): Buffer | null` — memory first, then disk; `null` = miss. A
     zero-length Buffer is a valid cached (empty) tile, not a miss.
   - `put(z,x,y,data: Buffer)` — write memory + disk (disk best-effort, ignore
     write errors; `mkdirSync recursive`).
   - Token check throttled to ~once/second; when the token changes, clear the
     in-memory cache (picks up cross-process invalidation).
   - `invalidate()` — write a fresh token to `generation.txt`, best-effort remove
     stale token dirs, clear memory. Called from data-generation commands.

2. **Wire caching into `src/services/preview/vectortiles.ts`**
   - On request: `tileCache.get(...)`; on miss run the SQL, normalize `null` →
     `Buffer.alloc(0)`, `tileCache.put(...)`, then serve.
   - Remove the per-request `console.log(sqlTmpl)` / `console.log(env)`.
   - Guard `pbf.length` against null (now normalized).

3. **Invalidate on regeneration in `src/cli.ts`**
   - `import * as tileCache from '#services/preview/tileCache'`.
   - Call `tileCache.invalidate()` at the end of the `generate`, `map`, and
     `generate-info` handlers (after the generator returns).

## Acceptance Criteria

- **AC1 — cache hit:** Given the preview server is running and a tile was already
  requested once, When the same `/tiles/z/x/y.mvt` is requested again, Then the
  response is served without executing the PostGIS tile query.
- **AC2 — cross-process invalidation:** Given the preview server is running with
  cached tiles, When `map`/`generate`/`generate-info` completes, Then within ~1s
  subsequent tile requests miss the cache and recompute against fresh data.
- **AC3 — empty tiles cached:** Given a tile area with no features, When requested
  twice, Then the second request is served from cache (no DB query) as an empty
  tile.
- **AC4 — no regression:** `npm run build` passes; tile bytes served are identical
  to the pre-change output for a populated tile.

## Non-goals

- Aggressive browser `Cache-Control` (kept out to avoid stale-after-regen
  surprises in local dev).
- Fixing the pre-existing `tileIsValid` x==0/y==0 edge case (not reachable for
  this dataset's zoom/extent).
