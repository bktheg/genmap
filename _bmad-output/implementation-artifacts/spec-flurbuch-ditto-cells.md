---
title: 'Flurbuch parser resolves "do." (ditto) cells'
type: 'bugfix'
created: '2026-12-27'
status: 'done'
route: 'one-shot'
---

# Flurbuch parser resolves "do." (ditto) cells

## Intent

**Problem:** The old tables write "do." for "same as the cell above", but the Flurbuch parser read it literally (e.g. Lage and Kulturart in `1531-holzwickede-2.xlsx`).

**Approach:** Before parsing sheet `Blatt1`, replace every cell that is exactly "do." with the content above it, top-down so chains resolve. "gestrichen" cells are never used as the source. A "do." with nothing above (first content row or empty cell) stays and is reported as a warning. In the owner column (D), a trailing "do." inside a longer text (e.g. "Maßmann Fried. do.", "Kellermann B. D. in do.") is replaced by the residence ("in …" / "zu …") of the cell above.

## Suggested Review Order

- Ditto resolution, including the two edge rules
  [`xslxUtils.ts:23`](../../src/services/utils/xslxUtils.ts#L23)

- Call site and warning
  [`flurbuchReader.ts:129`](../../src/services/map/kataster/flurbuchReader.ts#L129)

- Tests, run against the built `dist/`
  [`flurbuchDitto.spec.cjs:4`](../../src/test/flurbuchDitto.spec.cjs#L4)
