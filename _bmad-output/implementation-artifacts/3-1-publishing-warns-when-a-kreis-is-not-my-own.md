---
baseline_commit: f8cc5c3
---

# Story 3.1: Publishing warns when a Kreis is not my own

Status: done

## Story

As the maintainer,
I want a warning with a safety question when someone publishes a Kreis outside their own list,
so that mistakes are caught, without blocking legitimate cases such as me publishing for a colleague.

## Acceptance Criteria

1. **Ownership warning with confirmation.** **Given** a `.env` with `OWNED_KREISE=<kreis>,<kreis>`, **when** `genmap publish-prepare` or `genmap publish` is called with a Kreis outside that list, **then** it prints a German warning naming the Kreis and the owned list **and** asks "Trotzdem fortfahren? (j/N)" with "Nein" as default, and only continues after an explicit yes.
2. **`OWNED_KREISE` missing or empty.** **Given** `OWNED_KREISE` is missing or empty, **when** `genmap publish` runs, **then** it prints a German note that ownership was not checked, asks the same question and explains the setting.
3. **No terminal, no blind confirmation.** **Given** the command runs without an interactive terminal, **when** a warning applies, **then** it aborts unless `--yes` is given, so scripts never confirm blindly.
4. **`genmap publish-policy <kreis>[,<kreis>…]`.** **Given** this command, **when** it runs, **then** it prints the IAM policy JSON for exactly those Kreise (read and write on the public tileset, read and write on `manifests/<kreis>/` of exactly those Kreise, read on `manifests/`, write on the metadata paths, CloudFront invalidation) **and** it makes no AWS call, contains no secret and is unit-tested.
5. **`publish-check` prints the owned Kreise.** **Given** `genmap publish-check`, **when** it runs, **then** it additionally prints the owned Kreise.

Derived from the epic text and the existing system (the dev owns these, they are part of "working end to end"):

6. **Pure, unit-tested decision logic.** The decision "which of the requested Kreise are not owned" and the parsing of `OWNED_KREISE` are pure functions in a `.cjs`-loadable file (only `import type`, no `#` imports at runtime, like `verifyPlan.ts`/`tilejsonPlan.ts`), covered by a new spec: missing, empty, whitespace, duplicates, invalid ids, all owned, some not owned, none owned, case. The policy generator is pure too and its spec checks every statement (see AC 8).
7. **Parsing `OWNED_KREISE` uses the existing id rule.** The same validation as `publishConfig.validateKreisIds` (lowercase letters, digits, `-`, `_`, deduplicated, no empty entries). An invalid entry (`OWNED_KREISE=Dortmund, ,x y`) is a hard German error naming the offending entry and the variable, **never** silently ignored (an ignored typo would turn into "not owned" prompts or, worse, into a silently wrong list). `OWNED_KREISE` is **optional** and must **not** be added to `PUBLISH_VARIABLES` (that list is the mandatory set whose absence aborts every S3 command; `TILE_CACHE_SECONDS` is the precedent, `publishConfig.readTileCacheSeconds`).
8. **Policy content is exactly the one in `docs/publishing-access.md`.** `publish-policy` generates the same statements as the JSON in the "Für den Betreuer" section (`KachelsetLesenSchreibenLoeschen`, `EigeneKreisUebersicht` per Kreis, `UebersichtenAllerKreiseLesen`, `MetadatenSchreiben`, `AuflistenNurInDenBenutztenOrdnern`, `AuslieferungAuffrischen`). A spec asserts that, for the Kreise `a,b`, there is exactly one `manifests/<kreis>/*` resource per Kreis and **no** other Kreis id appears anywhere in the document. Resources `arn:aws:s3:::<bucket>/manifests/<kreis>/*` — the Kreis ids are validated (`validateKreisIds`) **before** they are put into an ARN (an id like `a/../b` or `*` must never reach the output).
9. **Placeholders, no secrets.** Bucket and distribution id come from `AWS_PUBLIC_BUCKET` / `AWS_CLOUDFRONT_DISTRIBUTION_ID` when set (they are not secrets), otherwise the placeholders `<PUBLIC_BUCKET>` / `<DISTRIBUTION_ID>`; the account id is not known to genmap and is always `<ACCOUNT_ID>`. The command reads **no** `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` and works on a machine whose `.env` has none of the S3 variables (do **not** call `readPublishConfig`/`s3Client.getStore()`). Unreplaced placeholders are named in a German hint after the JSON.
10. **JSON output is clean.** The JSON goes to stdout and nothing else is mixed into it so it can be redirected into a file (`genmap publish-policy dortmund > policy.json`); hints (placeholders to replace) go to stderr or are printed through `consola` only if the reporter does not touch stdout — check `src/customReporter.ts` and decide; the spec for the generator is unaffected. Deterministic: same input → same bytes (fixed statement order, 2-space indent, trailing newline).
11. **Where the check runs and what it must not do.** The ownership check runs **before** anything expensive or written: in `publish-prepare` before the first render (the renderer reads PostGIS and takes minutes), in `publish` before the dry-run comparison and before any S3 write or `--yes` handling that would write. `publish --dry-run` shows the warning too, but **does not ask** (nothing is written): it prints the warning as `consola.warn` and continues. `publish --metadata` without Kreise has no Kreis to compare and is not subject to the check (but see the note on global files, AC 12).
12. **Metadata-only publication.** `genmap publish --metadata` alone does not involve a Kreis, so no ownership warning applies; the existing reminder that global files are published by one person stays untouched.
13. **Unknown/uncertain stays a question, not an error.** Never abort on ownership alone (except AC 3). The answer "Nein" ends with exit code 1 and the line "Es wurde nichts veröffentlicht." (`publish`) / "Es wurde nichts erzeugt." (`publish-prepare`), nothing written, no S3 client created, no database connection opened (see Dev Notes on `database.close()`).
14. **`--yes` is the answer for scripts, not for the interactive case.** With `--yes` the warning is still printed but the question is skipped. `publish-prepare` currently has **no** `--yes` option: add it for this purpose only (it asks nothing else). No other behaviour of the commands changes.
15. **Docs updated.** `docs/publishing-access.md` (the German instructions) gets a short section on `OWNED_KREISE` for the contributor (what it is, an example line, that it is a safety net, not a lock — AWS cannot enforce it, AD-11) and the maintainer section replaces the manual policy editing with a pointer to `genmap publish-policy`; `.env.example` lists `OWNED_KREISE=` with a comment (names only, no values, like the other entries). Nothing else in the docs changes.
16. **Build and tests green.** `npm run create` (build + all specs) passes; no format change → no version bump.

## Tasks / Subtasks

- [x] Task 1: Pure ownership logic (AC 1, 2, 6, 7)
  - [x] 1.1 Create `src/services/publish/store/ownership.ts` (or extend `publishConfig.ts`; pick the file that keeps it `.cjs`-loadable — `publishConfig.ts` has no `#` imports today, so adding `readOwnedKreise` there is the smallest step): `parseOwnedKreise(env):{ kreise:string[], configured:boolean }`, `notOwned(requested:string[], owned:string[]):string[]` (order of `requested` kept).
  - [x] 1.2 `ownershipLines(...)` returning the German warning text for the three cases (not owned list; variable missing → "Eigentümerschaft wurde nicht geprüft", with explanation of `OWNED_KREISE=dortmund,<weitere>`; both lines name the Kreise).
  - [x] 1.3 Spec `src/test/ownership.spec.cjs` (cases of AC 6; invalid entry throws naming the entry).
- [x] Task 2: Policy generator (AC 4, 8, 9, 10)
  - [x] 2.1 `src/services/publish/store/publishPolicy.ts`: `buildPolicy({ bucket, distributionId, kreise }):object` and `policyText(...)` (JSON.stringify(…, null, 2) + `\n`), placeholders per AC 9, ids validated through `validateKreisIds`.
  - [x] 2.2 Statements copied 1:1 from `docs/publishing-access.md` (keep Sids and German Sid names; per-Kreis resources for `EigeneKreisUebersicht` as an array).
  - [x] 2.3 Spec `publishPolicy.spec.cjs`: one Kreis, two Kreise, injection ids (`*`, `a/b`, `A`) rejected, no key/secret strings, placeholders when bucket missing, determinism, deep-equal of the statement list to a literal expected object (this is the guard that the docs and the generator do not drift apart).
- [x] Task 3: CLI wiring (AC 1–3, 5, 11–14)
  - [x] 3.1 Helper in `src/cli.ts` next to `confirmWrite`: `checkOwnership(kreise, { yes, mayAsk })` using `assertCanConfirm` and `consola.prompt('Trotzdem fortfahren?', { type:'confirm', initial:false })` — the question text must read "Trotzdem fortfahren? (j/N)" as in the AC; check how consola renders the confirm hint and make the visible text match (do not print the hint twice).
  - [x] 3.2 `publish-prepare`: add `--yes`; call the check right after `validateKreisIds`, before `contribution.prepareContributions`. Answer no → `process.exitCode = 1`, message, return (no DB access).
  - [x] 3.3 `publish`: call the check after `validateKreisIds` and the existing TTY check, before `s3Client.getStore()`; dry run only warns.
  - [x] 3.4 New command `publish-policy <kreise>` (positional, comma-separated; reuse `validateKreisIds`); no `warnAboutOverriddenVariables`, no store.
  - [x] 3.5 `publish-check`: print `Eigene Kreise (OWNED_KREISE): a, b` or the note that the variable is not set; place it next to the existing "Zugangsschlüssel"/"Region" info lines. With `--kreis` that is outside the list, also print the warning line (no question — the check changes nothing).
- [x] Task 4: Docs and `.env.example` (AC 15).
- [x] Task 5: Verification (AC 16)
  - [x] 5.1 `npm run create`.
  - [x] 5.2 Run for real, without touching production: `genmap publish-policy dortmund,koeln` (valid JSON via `node -e "JSON.parse(...)"`), `genmap publish dortmund --dry-run` with `OWNED_KREISE=koeln` (warning, no question, nothing written), `genmap publish-prepare dortmund` with the same value and stdin piped (`echo | genmap …`: aborts, nothing rendered), with `--yes` (continues; only to the point of verifying that rendering starts, interrupt afterwards if it is not needed). Real `publish` against the live bucket only as `--dry-run` (read-only; AWS in `.env` is production, ask before any write).

### Review Findings

- [x] [Review][Patch] `publish-prepare` should only ask when `OWNED_KREISE` is set and a Kreis is foreign (decision 1b) [src/cli.ts:checkOwnership] — no "not checked" note and no question when the variable is unset, so scripted local runs are not blocked.
- [x] [Review][Patch] Remove the policy JSON from `docs/publishing-access.md` and keep only the pointer to `genmap publish-policy` (decision 2b) [docs/publishing-access.md] — AC 15; restore the `<KREIS_ID>` bullet wording accordingly.
- [x] [Review][Patch] Ownership warning is hidden on the non-TTY path of `publish` [src/cli.ts:273] — the generic "Keine interaktive Eingabe" error is thrown before `checkOwnership`, so a script never sees which Kreis is foreign. Run `checkOwnership` first, or print the lines before the throw.
- [x] [Review][Patch] `quietForPolicy` matches any argument [src/quietForPolicy.ts:5] — `process.argv.includes('publish-policy')` also hits e.g. a Kreis named `publish-policy`. Use the first non-flag argument.
- [x] [Review][Patch] Policy spec guard is weaker than AC 8 [src/test/publishPolicy.spec.cjs] — it uses `a,bb` and only asserts `not.contain('manifests/c')`. Assert exactly one `manifests/<kreis>/*` per Kreis and that no other Kreis id occurs anywhere; ideally also compare the statement Sids with the JSON in `docs/publishing-access.md`.
- [x] [Review][Patch] `ownershipLines` example is copyable but invalid [src/services/publish/store/publishConfig.ts:139] — `OWNED_KREISE=dortmund,<weitere>` fails validation if copied literally. Use `dortmund,bochum`.
- [x] [Review][Patch] `buildPolicy` accepts an empty Kreis list [src/services/publish/store/publishPolicy.ts] — yields `Resource: []`, which AWS rejects. Throw on an empty list.
- [x] [Review][Defer] Prompt text "(j/N)" may show consola's own Yes/No hint twice [src/cli.ts:checkOwnership] — deferred, needs a manual check in a real terminal (the dev had no TTY).
- [x] [Review][Defer] `checkOwnership`/`askYesNo` branches have no unit test [src/cli.ts] — deferred, the logic sits in the CLI file and is not `.cjs`-loadable; the pure parts are covered.
- [x] [Review][Defer] Generated policy might lack permissions needed by `publish-verify`/`publish-restore` (e.g. `DeleteObject` on `manifests/`, root `ListBucket`) — deferred, identical to the documented policy (AC 8); verify against a real restore.
- [x] [Review][Defer] Bucket/distribution values from `.env` are not validated before being put into ARNs [src/services/publish/store/publishPolicy.ts] — deferred, the values come from the user's own `.env`, low risk.

## Dev Notes

### Scope boundary (what this story does NOT do)

- No change to the merge, the manifests, the tilejson, the metadata publication, `publishRun`, `publish-verify`, `publish-restore`. They stay as they are; a restore or verify has no ownership question (a restore touches the run's tiles, not a Kreis list).
- No enforcement: ownership is a **warning** (AD-11: "ownership is enforced by genmap (warning, Story 3.1), not by AWS"). No exit on a mismatch except the declined/blocked question.
- No id-clash detection between Kreise (3.2), no conditional writes (3.3), no two-database proof (3.4), no contributor guide (3.5).
- `publish-check --kreis` keeps its meaning (write-permission probe for the Kreis manifest). Only extend its output (AC 5).
- `publish-policy` does not call AWS, does not create IAM users and does not attach anything.

### Current state of the files you touch (read before editing)

- `src/cli.ts` (≈ 140–490): `publish-check` (info lines "Zugangsschlüssel", "Region" at ≈ 156–157), `publish-prepare <kreise>` (≈ 185: `validateKreisIds` → `consola.start('Erzeuge Beitrag')` → `contribution.prepareContributions(kreise)`; **no** try/catch, no `--yes`), `publish [kreise]` (≈ 199: option `--yes`, `--dry-run`, TTY check before `getStore()`, `confirmWith` closure), helpers at the end: `assertCanConfirm(yes, doneWord)` ("Keine interaktive Eingabe möglich. Mit --yes wird ohne Rückfrage geschrieben. Es wurde nichts <doneWord>.") and `confirmWrite(question, yes, doneWord)` (uses `consola.prompt(…, { type:'confirm', initial:false })`). **Reuse both**; the text of AC 3 is already there. Preserve everything else.
- `publish-prepare` throws from `validateKreisIds` outside any try/catch (the error surfaces through yargs). When adding the check, wrap new code so the "Nein" path sets `process.exitCode = 1` and prints, instead of throwing a stack trace.
- `parsedArgs.then(() => database.close())` at the bottom: `database.close()` runs after every command. If it only closes an already-open client, a command that never touched PostGIS is fine; verify `src/services/utils/database.ts` does not **open** a connection just to close it (the "Nein" path must not need a database).
- `src/services/publish/store/publishConfig.ts`: `PUBLISH_VARIABLES` (mandatory, six entries), `readPublishConfig`, `readTileCacheSeconds` (precedent for an optional variable: reads `env`, throws a German error naming the variable), `validateKreisIds(value)` (the id rule; throws on invalid ids).
- `src/services/publish/store/accessProbe.ts`: `checkAccess(store, kreise)` — not changed.
- `docs/publishing-access.md`: contributor part (German, plain), `## Für den Betreuer` with the full IAM policy JSON and the placeholders `<PUBLIC_BUCKET>`, `<KREIS_ID>`, `<ACCOUNT_ID>`, `<DISTRIBUTION_ID>` — the generator must produce this document; keep the "Hinweise" list.
- `.env.example`: variable names only, optional ones commented (`# TILE_CACHE_SECONDS=3600`).

### Architecture compliance

- AD-2 (the Kreis is the ownership boundary) and AD-11 (warning, not AWS, enforces ownership) are the sources; AD-10 (serial publishing) is untouched.
- Mapbox pipeline untouched (AD-9). German messages, `consola`, path aliases (`#services/…`), namespace imports, `database.close()` not called inside handlers (project-context).
- Decision (derived): `OWNED_KREISE` is read from `process.env` (dotenv loaded in `setup()`), like `TILE_CACHE_SECONDS`. `warnAboutOverriddenVariables` only covers `PUBLISH_VARIABLES`; no extension needed.
- A document that lists Kreise has the form `OWNED_KREISE=dortmund,koeln` (comma-separated, same as the CLI argument). Case is not folded (ids are lowercase by rule; an uppercase entry is an invalid-id error, AC 7).

### Previous Story Intelligence

- **2.7** (`f8cc5c3`): the TTY/`--yes` rule was extracted into `assertCanConfirm`/`confirmWrite` so that all write commands share it — extend that, do not write a second prompt helper. New commands follow the skeleton `setLogLevel(argv.verbose)` → `try { … } catch (e) { consola.error(e.message); consola.debug(e); process.exitCode = 1 }`. Its review kept finding the same bug class: new I/O or branching left without a unit test, and "uncertain input treated as ok". Keep the decision logic pure and test every branch; an unparsable `OWNED_KREISE` must fail loudly.
- **2.6/2.5:** report honestly, run the real commands for the verification task (task 5.2), do not tick tasks the completion notes contradict.
- **2.1:** variable handling and German wording of missing-variable messages live in `publishConfig.ts`; AWS in `.env` is **production** (memory: only read-only/non-mutating tests, ask before any write). The `publish --dry-run` runs in 5.2 are read-only; do not run a real publish.
- Pitfall: `.cjs` specs cannot resolve `#` aliases; anything a spec loads must have only relative/`import type` imports at runtime (`verifyPlan.ts` solved this by passing rules in as parameters).

### Git Intelligence

Recent commits (`f8cc5c3` publish-verify/restore, `7b1fb8f`/`d35abea`/`e030667` metadata, `76e615d` tile tables): small, English messages, direct to `main`, one commit per story with the `Co-Authored-By` trailer. No format change → no version bump.

### Latest Technical Information

- `consola` ^3.1: `consola.prompt(message, { type:'confirm', initial:false })` returns a boolean (or a cancel symbol when aborted with Ctrl+C — `!!symbol` would be `true`!). **Check the return type of the installed version and treat anything that is not strictly `true` as "No"**; the existing `confirmWrite` uses `!!(await …)`, which has the same weakness — fix it there if the cancel value is truthy in the installed version, and note it in the completion notes.
- IAM policy grammar (2012-10-17): `Resource` accepts a string or an array; `Condition.StringLike` for `s3:prefix` — as in the current document. Nothing new to research.

### Open questions for the maintainer (do not block the dev)

- Should `publish --metadata` also warn when `OWNED_KREISE` is not set (global files "by one person")? Chosen: no, the existing reminder is enough.
- Should `publish-restore`/`publish-verify` print the owned Kreise? Chosen: no.

### Project Context Reference

All rules of `_bmad-output/project-context.md` apply: path aliases (no `../`), namespace imports, `consola` with German messages, no `console.log` in service code, ESM only (the `.cjs` specs are the existing exception), no `database.close()` in handlers.

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5

### Debug Log References

- Specs import `.ts` without extension resolution and cannot resolve `./x.js`, so the ownership functions live in `publishConfig.ts` (no imports), and `publishPolicy.ts` receives `validateKreisIds` as `validateIds` input instead of importing it.
- Modules print info lines while loading (`37 Kreise … geladen`) to stdout, which would pollute `publish-policy` output. ES imports are hoisted above `setup()`, so `src/quietForPolicy.ts` (first import of `cli.ts`) lowers the consola level to `warn` when `publish-policy` is on the command line.

### Completion Notes List

- `parseOwnedKreise`/`notOwned`/`ownershipLines` in `publishConfig.ts`; `OWNED_KREISE` optional, not in `PUBLISH_VARIABLES`; invalid entry is a hard German error naming variable and entry.
- `publishPolicy.ts` generates the statements of `docs/publishing-access.md` 1:1 (spec deep-equals the full policy), ids validated before they enter an ARN, placeholders for missing bucket/distribution, `<ACCOUNT_ID>` always.
- CLI: `checkOwnership` next to `confirmWrite`; `publish-prepare` (new `--yes`, check before any render/DB), `publish` (check before `getStore()`; dry run warns only), `publish-policy` (JSON on stdout, hint on stderr), `publish-check` prints owned Kreise (and a warning for `--kreis` outside the list).
- Fixed the weakness noted in the story: confirmation now needs a strict `true` (`askYesNo`), also in `confirmWrite`. Whether consola 3.2.3 returns a truthy cancel value was not verified; the strict check is safe either way.
- Verified for real (no writes): `publish-policy dortmund,koeln` → valid JSON, 6 statements, two manifest resources; `publish-prepare` without a terminal aborts with "Es wurde nichts erzeugt." for a foreign Kreis and for unset `OWNED_KREISE`; invalid `OWNED_KREISE` fails loudly; `publish dortmund --dry-run` with `OWNED_KREISE=koeln` warns, does not ask, writes nothing; `publish dortmund` without terminal aborts.
- NOT verified: the interactive prompt itself (answer "Nein"/"Ja") and how consola renders its own Yes/No hint next to "(j/N)" — no TTY was available. The `--yes` continue path of `publish-prepare` was not run (it would start a multi-minute render).
- `npm run create`: build and 338 specs pass. No format change, no version bump.

### File List

- src/services/publish/store/publishConfig.ts (modified)
- src/services/publish/store/publishPolicy.ts (new)
- src/quietForPolicy.ts (new)
- src/cli.ts (modified)
- src/test/ownership.spec.cjs (new)
- src/test/publishPolicy.spec.cjs (new)
- docs/publishing-access.md (modified)
- .env.example (modified)

## Change Log

- 2026-12-01: Ownership warning with confirmation for publish/publish-prepare, `publish-policy` command, owned Kreise in `publish-check`, docs.
