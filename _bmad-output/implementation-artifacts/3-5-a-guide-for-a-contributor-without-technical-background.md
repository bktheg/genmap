---
baseline_commit: 4d606050c9348fcf7239bf64bea4d7a0ace62621
---

# Story 3.5: A guide for a contributor without technical background

Status: review

## Story

As a contributor without technical background,
I want a short guide in German and understandable messages,
so that I can publish my Kreise on my own and know what to do when something fails.

## Acceptance Criteria

From the epic (`epics.md` Story 3.5):

1. **The guide.** **Given** `docs/veroeffentlichen.md`, **when** a contributor reads it, **then** it covers, in plain German and with sample output: filling the `.env`, `genmap publish-check`, `genmap publish <kreis> --dry-run`, the real run, reading the summary and what to do for the five most likely errors; **and** it states the rule "publish one Kreis list at a time".
2. **Messages.** **Given** all messages of the `publish*` commands, **when** they are reviewed, **then** none requires AWS vocabulary to understand, and each error names what to check or whom to ask.
3. **Manual acceptance.** **Given** the guide and a prepared `.env`, **when** the colleague follows it alone, **then** they complete `publish-check` and a `--dry-run` without help; **and** their problems are recorded and fixed in the guide and the messages. This criterion is accepted by the maintainer by hand. The dev cannot satisfy it alone: finish AC 1 and 2, then leave AC 3 open as a clearly marked hand-over task (see Task 5).

Derived from the existing system (the dev owns these):

4. **The guide covers the whole path, not only the three commands.** A contributor must run `publish-prepare <kreis>` before `publish <kreis>` (`dryRun.dryRun` reads the local contribution from `KATASTER_PATH/out_kreise/<kreis>` and fails without it), and `publish-prepare` needs the tile tables from `genmap generate` / `genmap metadata` (`MISSING_TABLE_HINT`). The guide states this order and the prerequisite once, in one place.
5. **No duplicated truth.** `docs/publishing-access.md` already holds the setup details, the meaning table of the `publish-check` messages, the summary messages of `publish`, `publish-verify` and `publish-restore`. `veroeffentlichen.md` is the short entry point for contributors and **links** to it for details; it does not copy those tables. Where the two overlap (the `.env` values, the message table), `publishing-access.md` stays authoritative and the guide stays short.
6. **Message changes keep the tests green.** Any changed message text is checked against the specs that pin it (`grep` the old text in `src/test/`) and the docs that quote it (`docs/publishing-access.md`, `docs/zwei-mitwirkende-test.md`). Texts are changed, not the behaviour: no exit code, flow or condition changes.
7. **Nothing leaves the machine unasked.** Sample output in the guide comes from real runs where possible, but see the live-website rule below: only read-only commands may run against the configured AWS. The real `publish` run is never executed against it for the sake of this story.
8. `npm run build` and `npm test` pass (the long `twoContributors` spec and the S3Mock concurrency spec may be skipped as before when their prerequisites are missing; say so in the Dev Agent Record).

## Tasks / Subtasks

- [x] Task 1: Inventory the user-facing messages of the `publish*` commands (AC 2)
  - [x] 1.1 List every `consola.*` text and every `throw new Error(...)` text reachable from `publish-check`, `publish-policy`, `publish-prepare`, `publish`, `publish-verify`, `publish-restore`. Start from `src/cli.ts` (lines ~147-480) and `src/services/publish/**` (`merge/`, `store/`, `contribution/`). Put the list with a verdict per message in the Dev Agent Record (OK / changed / left on purpose).
  - [x] 1.2 Classify each: needs AWS vocabulary to understand? names what to check or whom to ask? Known candidates found while creating this story (verify, there may be more):
    - `ETag` in `tileStore.ts` (lines ~46, 55, 81) and `metadataStore.ts` (~23): "Für … fehlt der ETag, bedingtes Schreiben ist nicht möglich." Reword in plain terms and say whom to tell (e.g. "Der Speicher hat keine Versionskennung geliefert. Bitte den Betreuer informieren").
    - `Bucket` in `verifyRun.ts:40`: "Im Bucket liegt kein Manifest unter manifests/ …". Use "öffentlicher Speicher" as the other messages do.
    - "Bedingung nicht erfüllt" in `publishRun.ts:374` and `tilejsonRun.ts:82`: say that someone else is publishing at the same time and to wait and repeat (the tail of the text already says "später erneut versuchen", check it is complete).
    - "Manifest" (`publishRun.ts` summary, `tilejsonRun.ts:42`, `manifestStore.ts`, `verifyRun.ts`): decide on one plain word. `publish-check` already says "Kreis-Übersicht" for the manifest, so use that consistently or keep "Manifest" and explain it once in the guide; pick one and apply it everywhere.
    - `tilejson`, `CloudFront`, `Auslieferung`: `Auslieferung` is already the project's plain word; "tilejson-Datei" may stay if the guide explains it in one sentence.
    - `Leere Antwort beim Lesen von <key>.` (`manifestStore.ts`, `tileStore.ts`, `metadataStore.ts`): add what to do (repeat; if it persists, tell the maintainer).
    - `manifestDiff.ts` errors "Die Datei … ist fehlerhaft: …" name the file but not the action: add "Bitte `genmap publish-prepare <kreis>` erneut ausführen" for local files and "Bitte den Betreuer informieren" for published ones.
    - Errors ending without an action, e.g. `contribution.ts` lines ~70, 78 (fid-Präfix, doppelte Grenze): they are data problems of the maintainer's data; end them with "Bitte den Betreuer informieren" unless the contributor can fix them.
  - [x] 1.3 Technical detail stays reachable: keep `consola.debug(e)` and the `--verbose` details; the plain sentence goes first, the raw error name/HTTP status may stay in parentheses at the end (as `describeError` already does for the unexpected case).
- [x] Task 2: Reword the messages (AC 2, 6)
  - [x] 2.1 Change the texts found in Task 1 in place. Keep German, keep the surrounding style of each file (4-space indent, no new comments unless non-obvious).
  - [x] 2.2 Grep `src/test/` for the old texts (`grep -rn "<old text>" src/test`) and update the specs that pin them. Update quoted texts in `docs/publishing-access.md` (the message tables) and `docs/zwei-mitwirkende-test.md`.
  - [x] 2.3 Add or extend a spec that pins the plain wording of the reworded messages that are pure functions (e.g. the `accessCheck` messages are already pure: `problemMessage`, `describeReadFailure`). Messages inside `cli.ts` handlers are not unit-testable cheaply; do not restructure `cli.ts` for this.
  - [x] 2.4 Optional but cheap, recommended: a spec that scans the `src/services/publish/**/*.ts` message literals for a small blocklist of AWS words (`ETag`, `Bucket`, `S3`, `IAM`, `ARN`, `412`, `409`, `Precondition`) outside `consola.debug` and outside identifiers/comments. If a clean scan is impractical (many false positives from code), skip it and say so; do not spend more than a short time on it.
- [x] Task 3: Write `docs/veroeffentlichen.md` (AC 1, 4, 5)
  - [x] 3.1 Plain German, "Sie" form like the other docs, short sentences, no AWS vocabulary except where the maintainer's mail uses it (Access Key). Structure:
    1. **Worum es geht** (3-4 sentences): you publish only your own Kreise; the map on the website is shared with others.
    2. **Die Regel: immer nur eine Kreis-Liste auf einmal.** State it as a bold rule: one `genmap publish` run at a time per person, and do not start while a colleague is publishing (ask by phone/chat). Explain in one sentence why (shared border tiles). Mention that the run repeats safely if aborted, and that the message "wurde zwischenzeitlich verändert … (Versuch n von 3)" means someone else is publishing right now.
    3. **Einmal einrichten**: the `.env` (point to `docs/publishing-access.md` for the six values and `OWNED_KREISE`; show only the filled-in example and the rules: no quotes, no spaces). Where the `.env` lives. How to open a terminal in the genmap folder and that every command starts with `npm run genmap --` (this is how `package.json` exposes it, line 10). Say whether `npm run build` is needed first (it is: `genmap` runs `dist/cli.js`; check how contributors get a built version and write what is true).
    4. **Schritt 1: Zugang prüfen**: `npm run genmap -- publish-check --kreis <ihr-kreis>`, with the real sample output (all green) and one failure example.
    5. **Schritt 2: Beitrag erzeugen**: `npm run genmap -- publish-prepare <ihr-kreis>`, what it does (local only, nothing published), sample output, how long it takes (use the measured time; the epic assumes minutes), and the prerequisite `genmap generate`/`genmap metadata` with the German hint text that appears if missing.
    6. **Schritt 3: Probelauf**: `npm run genmap -- publish <ihr-kreis> --dry-run`: nothing is written; sample output with neu/geändert/unverändert/entfernt; how to read it (what "unverändert" means, what a large "geändert" count means: "stimmt das mit dem überein, was Sie geändert haben?").
    7. **Schritt 4: Veröffentlichen**: `npm run genmap -- publish <ihr-kreis>`, the question "Diesen Plan jetzt in die öffentlichen Kacheln schreiben?", how to answer, `--yes` only for scripts. The note that the tiles are written first, then tilejson, then the website is refreshed and checked.
    8. **Die Zusammenfassung lesen**: the lines `Veröffentlicht: … Kacheln neu, … ersetzt, … gelöscht, … unverändert; Manifest geschrieben für: …`, the backup folder line, the tilejson line and the website check lines; which ones are success, which a warning, which an error. Link to the message table in `docs/publishing-access.md` for the rest.
    9. **Die fünf wahrscheinlichsten Fehler**: for each the exact German message (as it stands after Task 2), what it means in one sentence and what to do. Derive the five from the dev's own judgement of likelihood with this starting list, reconcile it with the final message wording, and replace an entry if the dev finds a likelier one:
       1. `Für das Veröffentlichen fehlen Einträge in der .env-Datei: …` (typo or empty line in `.env`).
       2. `Der Zugangsschlüssel (AWS_ACCESS_KEY_ID) ist unbekannt …` / `Das geheime Passwort … passt nicht …` (copied wrongly; treat as one entry "Zugang wird nicht angenommen").
       3. `Id-Konflikt` with another Kreis (`clashRun`): whom to tell, do not retry.
       4. The local contribution missing or outdated (`Der Ordner für den Kreis "…" liegt nicht in …` / `Der Beitrag … stimmt nicht mehr mit seiner manifest.json überein … Bitte "genmap publish-prepare … ausführen`): run `publish-prepare` again.
       5. `… wurde während des Schreibens 3 Mal von jemand anderem verändert …`: someone else is publishing; wait and repeat.
       Also add a short "Weitere Fehler" line pointing to `docs/publishing-access.md` and saying "Meldung samt Klammer an den Betreuer weitergeben" (as the existing doc does).
    10. **Wen fragen**: one line "Betreuer" (the doc elsewhere says "Betreuer"; do not invent a name or email).
  - [x] 3.2 Sample output must match the real output character for character where it is shown: run the commands (see Task 4) and paste, replacing secrets (mask like `AKIA…ABCD`) and personal paths. Never paste an Access Key, Secret or the real bucket name.
  - [x] 3.3 Length: the guide is for reading once at a desk. Aim for about two printed pages plus the sample blocks; if a section grows, move detail to `publishing-access.md` and link.
  - [x] 3.4 Link the guide from `docs/publishing-access.md` (first lines: "Eine Schritt-für-Schritt-Anleitung finden Sie in `docs/veroeffentlichen.md`") and from `.env.example` next to the existing "siehe docs/publishing-access.md" comment (line 10).
- [x] Task 4: Produce the sample output safely (AC 7)
  - [x] 4.1 **Live-website rule (maintainer memory `feedback_live_website`): the AWS settings in `.env` are the production website.** Run against it only the read-only commands: `publish-check`, `publish <kreis> --dry-run`, `publish-verify`. `publish-check` writes nothing (conditional probe with a never-matching ETag, invalid invalidation). Do **not** run a real `publish`, `publish-restore` or `publish --metadata` there. Ask the maintainer before any write.
  - [x] 4.2 For the sample of the real run and the summary lines use the test endpoint of Story 3.4 (`docs/zwei-mitwirkende-test.md`: `S3_ENDPOINT`, S3Mock, bucket `genmap-…`) or take the lines from the existing spec expectations and `docs/publishing-access.md`. Say in the guide's source note (a comment line in the Dev Agent Record, not in the guide) which samples come from the test endpoint. With `S3_ENDPOINT` set the website check and CloudFront are skipped, so the lines "Die Webseite sieht das Kachelset: …" come from `docs/publishing-access.md` / `siteCheck.ts` text; compare with the code, do not guess.
  - [x] 4.3 For failure samples use cheap local reproductions: an empty `AWS_REGION` in a copy of the environment (`publish-check`), `publish nichtvorhanden --dry-run` (missing local contribution), an invalid Kreis id. No real failure against AWS.
- [x] Task 5: Hand-over for AC 3 (manual acceptance)
  - [x] 5.1 Add a checklist at the end of the Dev Agent Record: what the maintainer gives the colleague (prepared `.env`, link to the guide), what to observe (do they complete `publish-check` and the `--dry-run` alone?), where to write down problems (suggest: bullet list appended to this story file under "Findings from the colleague's walkthrough").
  - [x] 5.2 Leave AC 3 unchecked and the story status at `review`, not `done`, with the note "AC 3 awaits the maintainer's walkthrough". The maintainer closes the story after the walkthrough and fixes found problems in the guide and messages.
- [x] Task 6: Verify (AC 6, 8)
  - [x] 6.1 `npm run build`, then `npm test`; report skipped long specs honestly.
  - [x] 6.2 Re-read the guide against the final message texts: every quoted message exists verbatim in the code (grep each one).
  - [x] 6.3 Read the guide once as a non-technical person: any word you would have to look up (Manifest, tilejson, Terminal, `.env`, Kachel)? Explain it in one sentence at first use or avoid it.

## Dev Notes

### What this story is (and is not)

A documentation and wording story. No new command, no new option, no behaviour change. The only code changes are message texts (and their specs). Do not restructure `cli.ts`, do not add a message catalogue or i18n layer, do not add features to make a message "nicer" (for example no new interactive wizard).

### Current state of the relevant files (read before editing)

- `docs/publishing-access.md` (219 lines, German): sections "Für Mitwirkende" (what you get from the maintainer, enter values, `OWNED_KREISE`, id conflicts, `publish-check` with sample output, **table "Was die Meldungen bedeuten"**, "Was `publish` am Ende meldet" table, "Wenn mehrere gleichzeitig veröffentlichen", `publish-verify`/`publish-restore`) followed by maintainer sections (IAM, rotation). It already covers much of AC 1's content in reference style. The new guide is the step-by-step entry point and must not contradict it. When a message is reworded, this file's tables must be updated in the same change.
- `docs/zwei-mitwirkende-test.md` (127 lines): the test setup (Story 3.4). Quotes message texts such as `Keine Id-Konflikte mit anderen Kreisen (1 andere(s) Manifest gelesen)`. If that text changes, change it here and in `src/test/twoContributors.spec.cjs` (it asserts on it).
- `.env.example` lines 10-20: the `.env` template with the comment "siehe docs/publishing-access.md"; `OWNED_KREISE` commented out.
- `src/cli.ts`: commands `publish-check` (l.147), `publish-policy` (l.191), `publish-prepare` (l.215), `publish` (l.244-400), `publish-verify` (l.401), `publish-restore` (l.429); helpers `checkOwnership`, `askYesNo`, `confirmWrite`, `assertCanConfirm`, `warnAboutOverriddenVariables` (l.~510-600). Most user-facing sentences are already German and plain. The CLI owns `database.close()` and error exit codes: keep them.
- `src/services/publish/store/accessCheck.ts` (`classifyAwsError`, `problemMessage`, `describeError`, `describeReadFailure`) holds the plain-language mapping of AWS errors. It is the model for the style: plain sentence first, technical name in parentheses last.
- Messages with technical vocabulary found while creating the story: see Task 1.2. This list comes from a grep for `S3|ETag|Bucket|412|409|manifest|Precondition|IAM|ARN|HTTP|hash` in message literals; it is a starting point, not a complete audit.

### Flow a contributor follows (verified in code)

1. One-time: fill `.env` (six values, optional `OWNED_KREISE`). Missing values are reported by `publishConfig`.
2. `publish-check --kreis <id>`: read-only probes (read, conditional probe write, invalid invalidation). Exit code 1 on any failure.
3. `publish-prepare <kreise>`: renders the contribution into `KATASTER_PATH/out_kreise/<kreis>` (checks ownership first, asks "Trotzdem fortfahren? (j/N)" when the Kreis is not in `OWNED_KREISE`; without a terminal it aborts unless `--yes`). Needs the `kataster_tile_*` tables (`genmap generate`/`genmap metadata` first).
4. `publish <kreise> --dry-run`: reads the local contribution and the published manifests, checks id clashes (`clashRun.checkClashes`), prints neu/geändert/unverändert/entfernt per Kreis and the tilejson plan; writes nothing.
5. `publish <kreise>`: same plan, then asks "Diesen Plan jetzt in die öffentlichen Kacheln schreiben?" (`--yes` skips; without a terminal and without `--yes` it aborts with "Keine interaktive Eingabe möglich"), writes tiles with conditional writes, backs up replaced tiles to `KATASTER_PATH/out_backup/<lauf>`, writes manifests, then `tilejson.json`, refreshes the delivery (CloudFront) and checks the website via `SERVER_URL`.
6. `--metadata` publishes the global metadata files; until Epic 4 these are whole files that only one person should publish. The guide mentions `--metadata` in one sentence: "Die Metadaten veröffentlicht vorerst nur der Betreuer; erst mit Epic 4 (Metadaten aus Kreis-Fragmenten) können das mehrere Personen." Confirmed by the maintainer on 2026-12-07: this is exactly what Epic 4 is for. Contributors do not use `--metadata` in the guide's steps, and the guide does not explain it further.

### Architecture compliance

- Source texts and docs are German; code identifiers and commit messages are English. Domain terms (`Kreis`, `Gemeinde`, `Kachel`, `Manifest`) stay as they are; do not translate them to English. If "Manifest" is replaced in messages, replace only the user-visible text, never the identifiers or the file name `manifest.json`.
- Use `consola` for output, never `console.log`. Do not instantiate new clients. Keep path aliases (`#services/...`) in any new import (there should be none).
- Architecture invariants that must not change by accident while rewording: ownership is a safety net, not a lock (AD from Story 3.1); conditional writes with up to three retries (AD NFR5); aborted runs are repeatable (NFR3). Message changes must not hint at behaviour that does not exist.
- NFR3 (operable by non-technical contributors: one command, German messages, repeatable aborted run, only setup is `.env`) is the requirement this story closes. Check that the guide does not require any other tool (no AWS CLI, no profile).

### Testing

- Framework: Mocha + Chai, specs are `src/test/*.cjs`, loading compiled modules from `dist/` (build first, otherwise a stale build is tested; known deferred issue). Run `npm run build` then `npm test`.
- Existing specs pinning message text (check each when changing wording): `src/test/publishConfig.spec.cjs`, `src/test/publishPolicy.spec.cjs`, `src/test/concurrentPublish.spec.cjs` (conflict messages), `src/test/twoContributors.spec.cjs` (success-line text; very long run, needs S3Mock and three databases; if not runnable here, run at least the grep for pinned texts and say so). Also grep `accessCheck` specs.
- Pure message functions can be pinned with new small specs; do not mock AWS.

### Previous story intelligence (3.1-3.4)

- 3.4 delivered `docs/zwei-mitwirkende-test.md` and updated `docs/publishing-access.md` (+30 lines). Style to follow: German, "Sie", tables for message meaning, fenced sample blocks.
- 3.4 left AC 4 (restricted IAM user, failure cases against AWS) open by maintainer decision on 2026-12-07 (deferred-work.md). It is unrelated to this story: do not try to close it here, and do not run permission-failure tests against the live AWS.
- 3.1 introduced the question wording "Trotzdem fortfahren? (j/N)"; a deferred note says consola may show its own Yes/No hint twice. When producing sample output in a real terminal, record how the prompt actually looks and show exactly that in the guide; if it looks doubled, report it in the Dev Agent Record rather than fixing it silently (a small fix to the prompt is allowed because it is a message change, keep the "j/N" semantics: only strict yes continues).
- 3.2 clash messages end with a German hint how to resolve; the guide's error entry for clashes must match them.
- 3.3 retry warning: `… wurde zwischenzeitlich verändert … (Versuch n von 3)`; after the third failure the run aborts naming the object. Both are in the "one Kreis list at a time" explanation.

### Git intelligence

Recent commits: `4d60605` test: two contributors... (story 3.4, touched `docs/publishing-access.md`, added `docs/zwei-mitwirkende-test.md`), `ae59577`/`094fab0` Taxen features (unrelated), `bfc6ca3` conditional writes (story 3.3). Commit style: English, lowercase type prefix (`feat:`, `test:`), story number in parentheses for story work, e.g. `docs: guide for contributors (story 3.5)`.

### Project rules that apply

- Commit and push straight to `main`; never create or push other branches (maintainer rule).
- When a file format changes the agent bumps the minor version in `package.json` (maintainer rule). This story changes no format; do not bump.
- The AWS values in `.env` are production. Read-only commands only; ask before any write.
- No comments in code by default; German log messages; `consola` levels as in `project-context.md`.

### Project Structure Notes

- New file: `docs/veroeffentlichen.md` (path fixed by the epic).
- Changed (expected): `docs/publishing-access.md`, `.env.example` (one comment line), message literals in `src/cli.ts` and `src/services/publish/**`, affected specs under `src/test/`, `docs/zwei-mitwirkende-test.md` only if a quoted text changes.
- No new dependencies. No new CLI command.

### References

- `_bmad-output/planning-artifacts/epics.md` Story 3.5 (lines ~609-629), NFR3
- `_bmad-output/project-context.md` (logging in German, `consola`, aliases)
- `docs/publishing-access.md`, `docs/zwei-mitwirkende-test.md`
- `_bmad-output/implementation-artifacts/3-4-two-contributors-two-databases-one-tileset.md`, `3-1-publishing-warns-when-a-kreis-is-not-my-own.md`
- `_bmad-output/implementation-artifacts/deferred-work.md` (3.1 prompt hint, 3.4 open AC 4)

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5

### Debug Log References

- `npm run build` clean; `npm test`: 410 passing, 6 pending. Pending are the specs that need S3Mock or the three-database setup (`concurrentPublish` (a)/(b) and `twoContributors`), skipped as before because their prerequisites are not available here. The pinned-text grep (`src/test`, `docs/`) was done for every changed message: nothing pinned the old wording except `docs/publishing-access.md` (updated).
- Samples run read-only against the configured (production) AWS: `publish-check --kreis wiedenbrueck`, `publish dortmund --dry-run`. Failure samples: `AWS_REGION=` (empty) for `publish-check` and `publish nichtvorhanden --dry-run`. No real `publish`, `publish-restore` or `--metadata` was run.

### Completion Notes List

**Message inventory (Task 1), verdict per message group**

- Changed: `tileStore.ts` (3x ETag), `metadataStore.ts` (ETag) -> "keine Versionskennung erhalten … Bitte den Betreuer informieren". "Leere Antwort beim Lesen" (`tileStore`, `metadataStore`, `manifestStore`) -> "Der Speicher hat … nichts geliefert. Bitte den Befehl wiederholen; tritt es erneut auf, den Betreuer informieren." `verifyRun.ts` "Im Bucket" -> "Im öffentlichen Speicher". `publishRun.ts` / `tilejsonRun.ts` "(Bedingung nicht erfüllt). Bitte später erneut versuchen" -> "Vermutlich veröffentlicht gerade noch jemand; bitte kurz warten und den Befehl wiederholen". `restoreRun.ts` "(bedingtes Schreiben abgelehnt)" -> "(vermutlich veröffentlicht gerade jemand)". `contribution.ts` fid-prefix and duplicate-border errors end with "Bitte den Betreuer informieren." `manifestDiff.ts` (published manifest of another Kreis), `tilejsonPlan.ts` bbox errors: "Bitte den Betreuer informieren." Broken published manifests (`manifestStore.parseWithHint`): "Bitte den Betreuer informieren." Broken local manifest and wrong-Kreis local manifest (`localContribution.ts`): "Bitte "genmap publish-prepare <kreis>" erneut ausführen." Broken `run.json` (`restoreRun.ts`): "Es wurde nichts verändert. Bitte den Betreuer informieren." `cli.ts:333` "bis du den Ordner löschst" -> "Sie" (du/Sie mix).
- Left on purpose: "Manifest" kept in messages (decision: one word everywhere, `Kreis-Übersicht` stays only in the `publish-check` line; the guide explains the two names in one sentence); `tilejson` (explained in the guide), "CloudFront" (appears in the `publish-check` line, which the maintainer's own mail also uses), `S3_ENDPOINT` messages (a test-only variable name the contributor never sees), the permission name `cloudfront:CreateInvalidation` in the permission message (meant to be passed to the maintainer), all `accessCheck` messages (already plain), `consola.debug` output.
- Defect found and fixed while producing samples: `publish-check` called `getStore()` outside its `try`, so a missing `.env` value (the most likely first error) printed the whole yargs help plus a stack trace. Now `consola.error(message)` with exit code 1, same pattern as the other commands. Message flow otherwise unchanged.
- New spec `src/test/messageWording.spec.cjs`: scans the message literals of `src/services/publish/**` (outside `consola.debug` and comments) for `ETag|Bucket|IAM|ARN|Precondition|412|409|S3 (except S3_ENDPOINT)|bedingt`; verified it fails on the old texts (stash check). Also pins the publish-prepare hint and the maintainer hint.
- Docs: `docs/veroeffentlichen.md` new; `docs/publishing-access.md` links to it and has the two changed message texts (`Im öffentlichen Speicher liegt kein Manifest …`, `(vermutlich veröffentlicht gerade jemand)`); `.env.example` comment points to the guide. `docs/zwei-mitwirkende-test.md` quotes no changed text.
- Samples: `publish-check` and `--dry-run` blocks are from the real runs described above (key masked `AKIA…ABCD`, region/Kreis replaced by the guide's examples, no bucket name). The summary lines of the real run (`Veröffentlicht: …`, backup line, website lines) come from the code (`cli.ts`, `siteCheck.ts`) and `docs/publishing-access.md`, not from a run; no test endpoint was run for this story. The `publish-prepare` summary line is from `contribution.ts`, `publish-prepare` itself was not run (it needs the database and would overwrite the local contribution), so no measured duration; the guide says "einige Minuten" as the epic assumes.
- Not verified, needs a look in a real terminal: how consola shows the confirm prompt "Diesen Plan jetzt in die öffentlichen Kacheln schreiben?" (the 3.1 deferred note about a doubled Yes/No hint). The guide says "ausdrückliche Zustimmung (Ja/Yes)" without describing the keys. Please check once and correct step 4 if needed.
- Guide-vs-code check (6.2): every quoted message was grepped in `src` and exists. The "Yes/No" wording is the only unverified part (see above).
- AC 3 awaits the maintainer's walkthrough. Story status is `review`, not `done`.

**Hand-over checklist for AC 3 (Task 5)**

1. Give the colleague a prepared `.env` (six values and `OWNED_KREISE`), `docs/veroeffentlichen.md`, and a built genmap (`npm run build` done), plus a Kreis whose contribution exists (or let them run `publish-prepare` first).
2. Sit by, do not help. Observe: do they find the terminal and the `npm run genmap --` prefix? Do they complete `publish-check` and the `--dry-run` alone? Where do they hesitate, which word do they not know?
3. Write every problem as a bullet under a heading "Findings from the colleague's walkthrough" at the end of this file, then fix the guide and the messages and close the story.

### File List

- docs/veroeffentlichen.md (new)
- docs/publishing-access.md
- .env.example
- src/cli.ts
- src/services/publish/contribution/contribution.ts
- src/services/publish/merge/localContribution.ts
- src/services/publish/merge/manifestDiff.ts
- src/services/publish/merge/publishRun.ts
- src/services/publish/merge/restoreRun.ts
- src/services/publish/merge/tilejsonPlan.ts
- src/services/publish/merge/tilejsonRun.ts
- src/services/publish/merge/verifyRun.ts
- src/services/publish/store/manifestStore.ts
- src/services/publish/store/metadataStore.ts
- src/services/publish/store/tileStore.ts
- src/test/messageWording.spec.cjs (new)
- _bmad-output/implementation-artifacts/sprint-status.yaml

### Change Log

- 2026-12-08: Guide for contributors, plain-language message wording, `publish-check` no longer dumps help and stack trace on a missing `.env` value, wording spec (story 3.5). AC 3 open for the maintainer's walkthrough.

### Review Findings

Code review 2026-12-08 (Blind Hunter, Edge Case Hunter, Acceptance Auditor). 0 decision-needed, 9 patch, 5 defer, 12 dismissed.

- [x] [Review][Patch] (decided 2026-12-08: soften) Guide promises more than the code shows: "Ein abgebrochener Lauf ist ungefährlich", "Alles, was Sie veröffentlichen, kann der Betreuer wieder zurücknehmen", "Es ist nichts kaputtgegangen". Backups are local to the contributor's machine (the guide itself says not to delete them), and a kill between tile writes and manifest write is only covered by NFR3 "repeatable". Soften the three sentences to what the code guarantees: a rerun is safe, backups exist locally. [docs/veroeffentlichen.md]
- [x] [Review][Patch] `src/cli.ts` was rewritten from CRLF to LF (index is CRLF): raw diff shows 1154 changed lines instead of +11/−3. Restore CRLF before commit [src/cli.ts]
- [x] [Review][Patch] Guide error 3 quotes `Id-Konflikt …` but the real message starts `Es wurde nichts veröffentlicht: N Id-Konflikt(e) mit anderen Kreisen.`, and "Nicht wiederholen, an den Betreuer weitergeben" contradicts the message's own closing line (change the ids, run publish-prepare and publish again). Quote the real start and point to the last line of the message [docs/veroeffentlichen.md:118, src/services/publish/merge/clashPlan.ts:171]
- [x] [Review][Patch] Guide error 5 quotes only the tile variant; `tilejsonRun.ts` throws `Die Datei tilejson.json wurde während des Schreibens 3 Mal …`. Mention both [docs/veroeffentlichen.md]
- [x] [Review][Patch] Guide says "sechs Werte" but the example block has seven lines; `OWNED_KREISE` is not marked optional [docs/veroeffentlichen.md:17-26]
- [x] [Review][Patch] Guide shows `CloudFront` (publish-check sample) without explaining it; add one sentence at first use [docs/veroeffentlichen.md:53]
- [x] [Review][Patch] Missing-version-identifier message is garbled ("sicheres Schreiben ohne fremde Änderungen zu überschreiben ist nicht möglich" reads inverted), copy-pasted four times, and in `writePublicTile` the empty etag comes from the caller, not the store. Reword once ("… keine Versionskennung; das Schreiben wäre nicht sicher. Bitte den Betreuer informieren.") and share the text [src/services/publish/store/tileStore.ts:46,55,81, metadataStore.ts]
- [x] [Review][Patch] Errors still without action hint (AC 2): `localContribution.ts:48` (file unreadable), `publishRun.ts:164` ("bitte publish-prepare erneut ausführen" without `genmap` and Kreis), `dryRun.ts:20` (KATASTER_PATH not set, point to `.env`), `restoreRun.ts:48,58,151` (add "Bitte den Betreuer informieren")
- [x] [Review][Patch] `messageWording.spec.cjs` passes vacuously if no file is scanned; assert that at least one source file was found [src/test/messageWording.spec.cjs:13-30]
- [x] [Review][Defer] Guide samples not run: confirm-prompt look (3.1 note), `publish-prepare` duration, summary and website lines, stale-warning "re-run" claim, `npm run build` requirement — deferred, covered by the maintainer's walkthrough (AC 3)
- [x] [Review][Defer] Wording spec only sees single-line literals under `src/services/publish/**`; `cli.ts` literals (`S3_ENDPOINT`, `publish-policy` "IAM-Richtlinie") and multi-line messages are not scanned — deferred, maintainer-only/test-only texts, left on purpose
- [x] [Review][Defer] `parseWithHint` hint ends up in `broken[].message` of `listRemoteManifestsTolerant`; check the verify report does not repeat or misplace it — deferred, not verified
- [x] [Review][Defer] Guide hard-codes "3" retries (matches `MAX_ATTEMPTS = 3` in three files) — deferred, rots only if the constant changes
- [x] [Review][Defer] Terminology: `Manifest` / `Kreis-Übersicht`, `AWS_*` variable names and `cloudfront:CreateInvalidation` still visible — deferred, documented decision in Completion Notes
