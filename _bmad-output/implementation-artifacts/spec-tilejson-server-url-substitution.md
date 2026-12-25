---
title: 'TileJSON SERVER_URL substitution in preview server'
type: 'feature'
created: '2026-06-26'
status: 'done'
route: 'one-shot'
---

## Intent

**Problem:** TileJSON files served from `/tilesets` contain `{{SERVER_URL}}` placeholders that clients cannot resolve, making tile layers fail to load in the preview.

**Approach:** Add a middleware ahead of the static handler for `/tilesets` that intercepts `.json` requests, reads the file, replaces all `{{SERVER_URL}}` occurrences with the actual server URL derived from the incoming request, and sends the result.

## Suggested Review Order

- [`src/services/preview/preview.ts:25-39`](../../src/services/preview/preview.ts) — new middleware: JSON interception and SERVER_URL substitution

## Code Map

- `src/services/preview/preview.ts` — preview Express server; new middleware added here

## Spec Change Log

