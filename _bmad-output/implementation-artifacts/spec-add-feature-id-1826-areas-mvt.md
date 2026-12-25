---
title: 'Emit feature id on kataster_areas_1826v2 MVT features'
type: 'bugfix'
created: '2026-06-27'
status: 'done'
route: 'one-shot'
---

# Emit feature id on kataster_areas_1826v2 MVT features

## Intent

**Problem:** Features in the `kataster_areas_1826v2` source-layer (the 1826 cadastral areas, served via the preview-mode composite vector source) are emitted without a top-level MVT feature id. The frontend's hover highlight relies on Mapbox GL `setFeatureState({ source, sourceLayer, id }, { hover })`, which throws `The feature id parameter must be provided` when the feature carries no vector-tile `id` field.

**Approach:** Pass the existing stable, unique integer `id` column (from `kataster_gen_areas.id SERIAL PRIMARY KEY`, exposed via the `kataster_areas_1826` view and the `katareas1826` CTE) to `ST_AsMVT` as its `feature_id_name` argument. This promotes `id` to the MVT feature id field — matching the hosted Mapbox composite tiles — and removes it from the property bag. Scope is limited to `kataster_areas_1826v2`; the merged and building layers are untouched.

## Suggested Review Order

1. [`../../src/services/preview/vectortiles.ts`](../../src/services/preview/vectortiles.ts) — the one-line change: `ST_AsMVT(katareas1826.*, 'kataster_areas_1826v2', 4096, 'geom', 'id')`. Confirm the 5th arg (`feature_id_name`) is `'id'` and the extent/geom-name defaults (`4096`, `'geom'`) are passed correctly to reach it.
2. [`../../src/services/map/kataster/mapWriter.ts`](../../src/services/map/kataster/mapWriter.ts) — verify the `kataster_areas_1826` view (`SELECT k.id, ...`) and `kataster_gen_areas` (`id SERIAL PRIMARY KEY`) guarantee `id` is a unique integer suitable as an MVT feature id.
