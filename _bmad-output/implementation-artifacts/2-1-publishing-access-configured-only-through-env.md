---
baseline_commit: 45f3a0e
---

# Story 2.1: Publishing access configured only through `.env`

Status: done

## Story

As the maintainer (and later a non-technical contributor),
I want publishing to need nothing but values in the `.env` file,
so that no AWS tool, profile or script has to be set up and no secret sits in code or the repository.

## Acceptance Criteria

1. **Given** a `.env` containing `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, the public bucket, the CloudFront distribution id and `SERVER_URL`, **when** a command that needs S3 runs, **then** the S3 client in `src/services/publish/store/` is built explicitly from these variables, **and** it reads no AWS CLI profile, no `~/.aws` file and no other shared AWS configuration, so a stray profile on the machine can never be used by accident.
2. **Given** one or more of these variables are missing or empty, **when** a command that needs S3 runs, **then** it stops before doing any work and names every missing variable in a German message.
3. **Given** valid variables but rejected credentials, or missing permissions, **when** `genmap publish-check` runs, **then** it reports in German whether the access key is invalid, which permission is missing (read or write on the public tileset path, write of the Kreis manifest, CloudFront invalidation), or that everything works, **and** it changes nothing in S3.
4. **Given** the repository, **when** it is searched for the old AWS key id and the Mapbox token prefixes, **then** nothing is found, **and** `.env.example` lists the variable names only, without values, and `.env` is git-ignored.
5. **Given** `docs/publishing-access.md`, **when** a contributor follows it, **then** it explains in plain German, without AWS vocabulary where possible, how to paste the received values into `.env`, **and** it contains the IAM policy the maintainer attaches per person (read and write on `tilesets/kataster1826/`, read and write on `manifests/<kreis>/` of that person's Kreise, read on `manifests/`, write on the metadata paths, CloudFront invalidation), **and** a checklist for the maintainer to rotate the old AWS key, the Mapbox tokens and the database password, with the date recorded (manual step).
6. **Given** the new publishing code, **when** the existing Mapbox scripts are checked, **then** they are untouched, **and** no second bucket is needed (course correction 2026-11-28: there is no private parts store; publication merges directly into the public tiles, AD-15).

## Tasks / Subtasks

- [x] Task 1: Pure configuration module `src/services/publish/store/publishConfig.ts` (AC: 1, 2)
  - [x] No `#` imports and no AWS SDK import, so a `.cjs` spec can `require` it (same pattern as `tileLayers.ts`, `tileExportHelpers.ts`).
  - [x] `export const PUBLISH_VARIABLES` = the required names, in this order, each with a short German purpose used in messages and docs: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `AWS_PUBLIC_BUCKET`, `AWS_CLOUDFRONT_DISTRIBUTION_ID`, `SERVER_URL`. (The epic does not fix the names of the last three; these are the choice made here. Do not invent further required variables; `TILE_CACHE_SECONDS` arrives in Story 2.4 as optional. There is deliberately no second bucket.)
  - [x] `export interface PublishConfig { accessKeyId, secretAccessKey, region, publicBucket, distributionId, serverUrl }`.
  - [x] `export function missingVariables(env:{[key:string]:string|undefined}):string[]` returns every required name whose value is undefined, empty or only whitespace, in `PUBLISH_VARIABLES` order.
  - [x] `export function readPublishConfig(env):PublishConfig` — throws an `Error` whose German message lists **all** missing names at once (`Für das Veröffentlichen fehlen Einträge in der .env-Datei: A, B, C`) and otherwise returns trimmed values. `serverUrl` has trailing slashes removed (it is later joined as `${serverUrl}/tilesets/...`; Story 2.6 depends on a stable value). Reject a `SERVER_URL` that does not start with `http://` or `https://` with a German message naming the variable.
  - [x] `export function maskKeyId(id:string):string` → `AKIA…` style: first 4 characters, `…`, last 4 (for ids shorter than 12 characters return `…` plus the last 4). Used by `publish-check` so a contributor can see **which** key is in use. The secret is never logged, never part of an error message and never returned by any function except `readPublishConfig`.
- [x] Task 2: S3 client built explicitly `src/services/publish/store/s3Client.ts` (AC: 1, 6)
  - [x] Add dependencies `@aws-sdk/client-s3` and `@aws-sdk/client-cloudfront` (same SDK version line; the spine pins `@aws-sdk/client-s3` 3.1101.0 "verify engines at adoption": run `npm view @aws-sdk/client-s3 version engines` first and record the chosen version and its Node engine in the Completion Notes). `client-cloudfront` is new beyond the epic's dependency list; it is needed for the invalidation permission check here and for Story 2.6 anyway. Do **not** add `@aws-sdk/credential-providers`, `@aws-sdk/credential-provider-ini` or similar.
  - [x] **Type-check risk, handle first:** `@types/node` is `^16` and `tsconfig` has `lib: ["es2017"]` and no `skipLibCheck`. The SDK's `.d.ts` files may not compile under that. Run `npm run build` right after `npm install`. If it breaks, add `"skipLibCheck": true` to `tsconfig.json` (smallest change, affects only `.d.ts` checking) and say so in the Completion Notes; do not bump `@types/node` or change `lib` without telling the maintainer.
  - [x] `export function createS3Client(config:PublishConfig):S3Client` and `export function createCloudFrontClient(config:PublishConfig):CloudFrontClient`, each constructed with an **explicit** `region` and an **explicit** `credentials: { accessKeyId, secretAccessKey }` object. With explicit credentials the SDK never runs its provider chain, so it reads neither `~/.aws/credentials`, `~/.aws/config`, `AWS_PROFILE` nor the instance/SSO providers. Also pass `useFipsEndpoint: false`, `useDualstackEndpoint: false`, `maxAttempts` (a small bounded number, e.g. 3; the retry policy of Epic 2 builds on this) and leave `endpoint` unset so `AWS_ENDPOINT_URL*` settings from a stray profile or environment do not redirect traffic. Verify in a scratch check that these options really bypass the shared-config loaders (see Task 7.3); if some setting is still picked up from the environment or a profile, set it explicitly.
  - [x] A module-level function `getStore():{ config, s3, cloudFront }` that calls `readPublishConfig(process.env)` and builds the clients **lazily on first use** and caches them for the process. Commands that do not publish must never trigger it (the project has existing commands that run with only the database `.env` values); the missing-variable error must therefore appear only when a publishing command runs.
  - [x] This module and everything in `src/services/publish/store/` imports nothing from `#kataster/*`, `#utils/database` or any Excel reader (AD-3: store is also used by assemble).
  - [x] Do not touch `src/services/utils/database.ts`; it calls `dotenv.config()` itself and `cli.ts` `setup()` does too. Both read `.env` from the current working directory; this is existing behaviour and enough here.
- [x] Task 3: Error classification `src/services/publish/store/accessCheck.ts` (AC: 3)
  - [x] Pure part (no `#` imports, no SDK import, `.cjs`-testable): `export type AccessProblem = 'invalid-key' | 'wrong-secret' | 'denied' | 'no-bucket' | 'network' | 'unknown'` and `export function classifyAwsError(error:any):AccessProblem` looking only at `error.name`, `error.Code`/`error.code`, `error.$metadata?.httpStatusCode` and the network codes (`ENOTFOUND`, `ECONNREFUSED`, `ETIMEDOUT`, `EAI_AGAIN`): `InvalidAccessKeyId` (and `UnrecognizedClientException`, CloudFront's name) → `invalid-key`; `SignatureDoesNotMatch` → `wrong-secret`; `AccessDenied`/`AccessDeniedException`/HTTP 403 otherwise → `denied`; `NoSuchBucket` → `no-bucket`; network codes → `network`; anything else → `unknown`.
  - [x] `export function problemMessage(problem, what:string):string` → German text per problem, e.g. `invalid-key`: `Der Zugangsschlüssel (AWS_ACCESS_KEY_ID) ist unbekannt oder wurde gelöscht.`; `wrong-secret`: `Das geheime Passwort (AWS_SECRET_ACCESS_KEY) passt nicht zum Zugangsschlüssel.`; `denied`: `Es fehlt die Berechtigung: <what>.`; `no-bucket`: `Der Speicher <name> existiert nicht, bitte AWS_PUBLIC_BUCKET prüfen.`; `network`: `Keine Verbindung zu AWS. Bitte Internetverbindung und AWS_REGION prüfen.`
  - [x] **Probes that change nothing.** (a) Read on the public tileset: `ListObjectsV2` with `Prefix: 'tilesets/kataster1826/'`, `MaxKeys: 1` on `AWS_PUBLIC_BUCKET`. (b) Write on the public tileset and on the Kreis manifest: an S3 conditional `PutObject` that **cannot succeed and cannot overwrite**, sent to a probe key inside the prefix the person is allowed to write (`tilesets/kataster1826/.publish-check`, and `manifests/<kreis>/.publish-check` for each Kreis given with `--kreis`) with `IfMatch: '"publish-check"'` (an ETag that never exists) and a zero-length body. S3 checks authorisation before the precondition, so `AccessDenied` means the write permission is missing, while `412 PreconditionFailed` or `404 NoSuchKey` means it exists and nothing was written. (c) CloudFront: `CreateInvalidation` on the distribution with a deliberately invalid batch (a path that does not start with `/`, own `CallerReference`) — authorisation precedes validation, so `AccessDenied` = missing permission, `InvalidArgument`/`MalformedXML`-class errors = permission present, nothing created. **These three tricks are assumptions about AWS behaviour and must be confirmed with a real restricted IAM user (Task 7.4).** If one of them does not behave as described (e.g. the probe object really gets written, or a real invalidation is created), stop, tell the maintainer and propose the alternative (documented marker object) instead of shipping it silently; AC 3 demands that nothing changes.
  - [x] SDK-calling function `export async function checkAccess(store, kreise:string[]):Promise<AccessReport>` where `AccessReport = { checks:{ name:string, ok:boolean, message:string }[] }`; it runs **all** checks even if an earlier one fails (except when the first failure is `invalid-key`/`wrong-secret`/`network`: then every other check would fail the same way, report that one problem once and stop), and never throws for an AWS error.
- [x] Task 4: CLI command `publish-check` (AC: 3)
  - [x] `src/cli.ts`: `.command('publish-check', 'Prüft die Zugangsdaten und Berechtigungen für das Veröffentlichen, ohne etwas zu verändern', (yargs) => yargs.option('kreis', { type: 'string', description: 'Kreis-Id(s), kommagetrennt, deren Schreibrecht geprüft werden soll' }), async (argv) => { ... })`, same shape as `export-tiles` (`setLogLevel`, `consola.start`). Import namespaces: `import * as accessCheck from '#services/publish/store/accessCheck'`, `import * as s3Client from '#services/publish/store/s3Client'`.
  - [x] Flow: `getStore()` (a missing variable throws the German list from Task 1, which is AC 2), print `Zugangsschlüssel: <maskKeyId>` and the region, then `checkAccess`. One line per check with `consola.success` / `consola.error`; the final line is either `Alles in Ordnung: Veröffentlichen ist möglich.` or states how many checks failed. Without `--kreis` the write check on the Kreis manifest is reported as `nicht geprüft (kein Kreis angegeben)` using `consola.info`, not as success. Any failed check sets `process.exitCode = 1` (never `process.exit`, never `database.close()` in the handler).
  - [x] The command must not touch the database: no `database.getClient()` call. (`database.close()` in `parsedArgs.then` is a no-op without a client.)
  - [x] Kreis ids in `--kreis` are only used as key segments here; reject empty segments and anything outside `[a-z0-9_-]` (lowercase ids per the spine's naming rule) with a German message before any network call. Do **not** validate them against the Gemeinde definitions (that is Story 2.2/3.1; the store module must not import `map/kataster`).
- [x] Task 5: Repository hygiene (AC: 4, 6)
  - [x] `.env.example`: append the six variable names with empty values after the existing lines (`AWS_ACCESS_KEY_ID=` and so on, `SERVER_URL=`); keep the existing lines untouched (the file currently has no trailing newline: add one before appending). A short German comment line above the block (`# Veröffentlichen (siehe docs/publishing-access.md)`) is fine.
  - [x] Search the repository (tracked files and the working tree, excluding `node_modules`, `dist`, `.git`) for the old AWS key id pattern (`AKIA[0-9A-Z]{16}`) and for Mapbox token prefixes (`pk\.eyJ`, `sk\.eyJ`, `tk\.eyJ`); the scripts with the plaintext keys live on the VPS, not here, and an initial search at story creation found nothing. Run it again with `git grep` and on untracked folders (`_bmad-output`, `docs`, `public`); report the result. If anything is found, remove it and tell the maintainer (the key is still compromised until rotated, Task 6). Do not paste any found secret into the story, a commit message or a log.
  - [x] Confirm `.env` is ignored (`git check-ignore -v .env` already shows `.gitignore:76`); add nothing.
  - [x] Do not modify or add anything for the old Mapbox/AWS upload scripts (AD-9, NFR6); there is nothing of them in `bin/` (empty) and none may be created.
- [x] Task 6: `docs/publishing-access.md`, in German (AC: 5, 6)
  - [x] Section "Für Mitwirkende": what arrives from the maintainer (a few values), where to paste them (the `.env` file next to `package.json`, one line per value, no quotes, no spaces around `=`), the six variable names, what each is for in plain words (e.g. "Zugangsschlüssel", "geheimes Passwort", "öffentlicher Speicher"; mention the AWS term once in brackets only where the contributor will see it in a mail or the console), how to test it (`npm run genmap -- publish-check --kreis <deine-kreis-id>`, expected output, what each German error means), and the warning that the file must never be sent, committed or shared.
  - [x] (metadata key names still to be compared with the old script, flagged in the doc) Section "Für den Betreuer": one IAM user per person; the policy as a JSON block to attach, with placeholders `<PUBLIC_BUCKET>`, `<KREIS_ID>` (repeat the resources for each of the person's Kreise), `<ACCOUNT_ID>`, `<DISTRIBUTION_ID>`: `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on `arn:aws:s3:::<PUBLIC_BUCKET>/tilesets/kataster1826/*` (publishing reads, rewrites and deletes shared tiles; the policy cannot restrict this to one's own features, genmap guards that, AD-15); `s3:GetObject`, `s3:PutObject` on `arn:aws:s3:::<PUBLIC_BUCKET>/manifests/<KREIS_ID>/*`; `s3:GetObject` on `arn:aws:s3:::<PUBLIC_BUCKET>/manifests/*` (read the other Kreise's manifests for the id-clash check and the tilejson bounds); `s3:PutObject` on the metadata object keys of the old script (`admin.json`, `allparzellen.json`, `eigentuemer.json`, `bezeichnungen.json` at the bucket root; see `docs/out_metadata-file-formats.md` for the file list and check the actual keys the old script uses before writing them); `s3:ListBucket` on the public bucket with a `Condition` limiting `s3:prefix` to `tilesets/kataster1826/*` and `manifests/*`; `cloudfront:CreateInvalidation` on `arn:aws:cloudfront::<ACCOUNT_ID>:distribution/<DISTRIBUTION_ID>`. State in the docs that **no second bucket and no private copy exist**: the tiles in the public bucket are the only store, and a mistake in a shared tile is repaired by each owner republishing their Kreis.
  - [x] Section "Rotation (einmalig, manuell)": a checklist with a blank `Datum: ________` per item: rotate the AWS access key that sits in plaintext in the old upload scripts (create new, update the scripts' source of secrets on the VPS, deactivate and delete the old), rotate the Mapbox tokens (the secret and public ones used by the old scripts), change the PostGIS/database password that appears in them; and a final item "Alte Schlüssel im Verlauf der VPS-Skripte entfernt".
  - [x] State clearly at the top which parts are manual (rotation, creating IAM users, CloudFront/bucket changes) and which genmap checks.
- [x] Task 7: Tests and manual verification (AC: 1–6)
  - [x] New `src/test/publishConfig.spec.cjs`: `missingVariables` returns all six for `{}`, treats `''` and `'   '` as missing, preserves declared order, returns `[]` for a full set; `readPublishConfig` throws with one message naming **all** missing variables (assert the message contains each name), trims values, strips trailing slashes of `SERVER_URL` (`'https://x.de//'` → `'https://x.de'`), rejects `SERVER_URL` without scheme; `maskKeyId('AKIAABCDEFGHIJKLMNOP')` → `'AKIA…MNOP'` and never contains the middle part, short ids do not throw; the PUBLISH_VARIABLES list has six unique names. Use obviously fake values (`AKIAEXAMPLE…` style strings built in the test, not real-looking tokens).
  - [x] New `src/test/accessCheck.spec.cjs`: `classifyAwsError` for synthetic objects (`{ name:'InvalidAccessKeyId' }`, `{ name:'SignatureDoesNotMatch' }`, `{ name:'AccessDenied', $metadata:{ httpStatusCode:403 } }`, `{ $metadata:{ httpStatusCode:403 } }`, `{ name:'NoSuchBucket' }`, `{ code:'ENOTFOUND' }`, `{ cause:{ code:'ECONNREFUSED' } }` if you also read `cause` (the SDK wraps network errors; check what a real offline run produces in 7.5 and test that shape), `new Error('x')`, `null`/`undefined`); every `problemMessage` is non-empty German text and contains the `what` argument for `denied`.
  - [x] `npm run create` is green (112 tests before this story).
  - [x] 7.1 Missing variables (AC 2): rename `.env` temporarily or run in a shell with the AWS variables unset: `node dist/cli.js publish-check` stops before any network call and lists every missing name once; a command that does not publish (`node dist/cli.js validate` or `export-tiles --out <scratch>` with the AWS variables absent) still runs unaffected.
  - [x] 7.2 Stray profile (AC 1): set `AWS_PROFILE`, create a scratch `%USERPROFILE%\.aws\credentials` **only if one does not already exist** (never overwrite the maintainer's real file; use `AWS_SHARED_CREDENTIALS_FILE`/`AWS_CONFIG_FILE` pointing into the scratchpad instead) with a different fake key, and show that `publish-check` still reports the masked key from `.env`, never the profile's. Also set `AWS_ENDPOINT_URL` to an unreachable address in the environment and show the clients ignore it.
  - [x] 7.3 **dotenv does not override existing environment variables** (`dotenv` ^6): a machine-wide `AWS_ACCESS_KEY_ID` in the OS environment would silently win over `.env`. This is not covered by "no shared config". Show it (set `AWS_ACCESS_KEY_ID` in the shell, different from `.env`), and make `publish-check` print the masked key id so the contributor sees it; if the value from the process environment differs from the one in the `.env` file (`dotenv.parse` of the file), print a German warning naming both masked ids and which one is used. Do not change `dotenv` semantics for the rest of the app.
  - [x] 7.4 (PARTLY DONE, **failure cases DEFERRED** 2026-11-29 to Story 3.4 and `deferred-work.md`; only the success case ran against real AWS; maintainer agreed 2026-11-28) Real credentials (AC 3): with the maintainer's valid `.env` or a dedicated restricted IAM user, run `publish-check --kreis <id>`; then repeat with (a) a wrong key id, (b) a right id with wrong secret, (c) a user lacking each permission one at a time (no CloudFront permission, no write on `manifests/<kreis>/`, no write on `tilesets/kataster1826/`). Confirm per case the German message and that **no object appeared** (`ListObjectsV2` of the probe keys `tilesets/kataster1826/.publish-check` and `manifests/<kreis>/.publish-check` before/after, and no new invalidation in the CloudFront console). If no AWS account is available to the dev agent, say so plainly in the Completion Notes and leave this subtask unticked; do not simulate AWS responses and call it verified.
  - [x] 7.5 Offline: disconnect or point `AWS_REGION` at a nonsense region and record what the SDK throws; make `classifyAwsError` map it to `network` (adjust the classifier to the real error shape).
  - [x] 7.6 Repository search results (Task 5), `git status` shows only this story's files plus the usual untracked ones.

### Review Findings

Code review 2026-11-28 (Blind Hunter, Edge Case Hunter, Acceptance Auditor).

- [x] [Review][Patch] (was Decision 1a) Keep the write and CloudFront probes, but state in `docs/publishing-access.md` and the Completion Notes that only the success case is verified against real AWS; failure cases (IfMatch honoured, CloudFront authorises before validating, `NoSuchDistribution` shows as `AccessDenied` for restricted users) are confirmed with the first restricted IAM user in Epic 3 [accessProbe.ts:41-93, docs]
- [x] [Review][Patch] (was Decision 2a) Add a `GetObject` probe on the probe key (404 = allowed, 403 = missing) so the read check covers the policy's `GetObject`; `DeleteObject` stays unprobed and is documented as such [accessProbe.ts:31-39]
- [x] [Review][Patch] `--kreis ""` skips validation and a repeated `--kreis` makes `.split` throw; handle empty string and array values [cli.ts:137]
- [x] [Review][Patch] `validateKreisIds` runs before `getStore()`, hiding the missing-variable list (AC 2, spec flow: `getStore()` first) [cli.ts:137-138]
- [x] [Review][Patch] Duplicate Kreis ids (`--kreis a,a`) run and report the same probe twice; de-duplicate [publishConfig.ts validateKreisIds]
- [x] [Review][Patch] `checkWrite` treats any 404 other than `NoSuchBucket` as authorised; accept only `PreconditionFailed`/412 and `NoSuchKey` [accessProbe.ts:55]
- [x] [Review][Patch] Classifier gaps: `PermanentRedirect`/`AuthorizationHeaderMalformed` (bucket in other region, wrong region), `ExpiredToken`/`InvalidToken`, `TimeoutError`/`RequestTimeout`, proxy/TLS codes fall to `unknown` or a misleading `denied`; add German messages and treat as global where applicable [accessCheck.ts:20-46]
- [x] [Review][Patch] `unknown` message drops all detail; include error name and HTTP status (never the secret), and log the raw error with `consola.debug` [accessCheck.ts problemMessage, accessProbe.ts failure]
- [x] [Review][Patch] `SERVER_URL=https://` passes the scheme check and then becomes `https:`; validate after stripping slashes and require a host [publishConfig.ts:37,47]
- [x] [Review][Patch] Validate `AWS_REGION` (`^[a-z0-9-]+$`, else the endpoint URL throws a TypeError reported as `unknown`) and reject an `AWS_PUBLIC_BUCKET` with `s3://` or a slash (the maintainer's real value needed this by hand), with German messages [publishConfig.ts, s3Client.ts:16,26]
- [x] [Review][Patch] Empty variable set in the OS environment shadows `.env`, reported as "missing in .env", and the override warning only runs after `getStore()`; run the override check first, treat empty process values as an override, and guard the `.env` read against errors [cli.ts:138-140,189]
- [x] [Review][Patch] No connect/request timeouts: a stalled connection hangs `publish-check`; set bounded timeouts on both clients [s3Client.ts:13-33]
- [x] [Review][Patch] `AccessCheckResult.ok` typed `boolean | null` but never null; make it `boolean` [accessProbe.ts:11]
- [x] [Review][Patch] `createCloudFrontClient` failing after `createS3Client` leaks the S3 client; destroy it on failure [s3Client.ts:40-44]
- [x] [Review][Patch] "names all missing variables" spec passes vacuously when nothing throws; assert in a way that fails then [publishConfig.spec.cjs]
- [x] [Review][Patch] Task 7.4 is ticked `[x]` although the Completion Notes say only the success case ran (spec: leave unticked); untick and record what remains. Task 6 metadata-key check against the old script likewise not done; annotate [story file]
- [x] [Review][Patch] `docs/publishing-access.md` message table lacks the CloudFront `NoSuchDistribution`, "nicht geprüft", safety-net ("Unerwartet wurde …") and `unknown` messages, and any failed-run example [docs/publishing-access.md]
- [x] [Review][Defer] Only credentials, `AWS_PROFILE` and `AWS_ENDPOINT_URL*` were shown to bypass shared config; other profile-derived SDK settings were not checked — deferred, no further setting known; revisit when upgrading the SDK

## Dev Notes

### Scope boundary (what this story does NOT do)

- No upload, no delta, no contribution, no merge, no tilejson publication (Stories 2.2–2.6). The only S3/CloudFront traffic is `publish-check`'s three read/no-op probes.
- No `genmap publish` command yet (Story 2.3); this story delivers the configuration/client layer and `publish-check`.
- No IAM or bucket creation by code; no AWS CLI use anywhere (NFR3).
- No change to the old Mapbox/AWS scripts and no new script that contains secrets (AD-9, AD-11, NFR6).
- Per-person Kreis enforcement (warn when a Kreis is not mine) is Story 3.1; here `--kreis` is only a probe target.

### Current state of the files you touch (read before editing)

- `src/cli.ts` (≈145 lines): `setup()` runs `dotenv.config()` and sets the `CustomFancyReporter` before the other imports; commands are chained `.command(...)` on yargs; handlers call `setLogLevel(argv.verbose)`, `consola.start`, a service; `export-tiles` shows the option + `process.exitCode = 1` pattern and the missing-`KATASTER_PATH` throw; `parsedArgs.then(() => database.close())`. Add `publish-check` after `export-tiles`, before the global `.option('verbose', ...)`. Preserve everything else.
- `src/services/utils/database.ts`: also calls `dotenv.config()` at module load; `close()` ends clients only if they exist. Leave unchanged.
- `.env.example` (tracked, 7 lines, **no trailing newline**, values are `your-…` placeholders for the database): extend, do not rewrite.
- `.gitignore` already ignores `.env`, `dist`, `/.vscode`, `/.claude`, `/_bmad`. (`_bmad-output/`, `docs/`, `public/`, `TODO.txt` are currently **untracked**, not ignored. `docs/publishing-access.md` is part of this story's deliverable; leave the commit decision on `docs/` as a whole to the maintainer, who may want only the new file committed.)
- `package.json`: no AWS packages yet; `"type": "module"`; test script globs `src/test/**/*.cjs`.
- `tsconfig.json`: NodeNext, `lib: ["es2017"]` (no `Object.fromEntries`, `Array.prototype.flat`, `String.prototype.replaceAll`), `strictNullChecks` off, `noImplicitReturns` on, no `skipLibCheck`, path aliases `#src/*`, `#services/*`, `#kataster/*`, `#utils*`. New code lives under `src/services/publish/store/` and is imported as `#services/publish/store/<file>`.
- Nothing exists yet under `src/services/publish/`. Create only `store/` in this story; `contribution/` and `merge/` come with later stories (AD-15 layout).

### Why these decisions

- **Explicit credentials and region are what "no profile" means in the SDK.** Passing `credentials` bypasses the default provider chain (env, shared ini files, SSO, process, IMDS). Without it, a developer machine with `~/.aws` would get a "working" run under the wrong identity, which for a contributor limited to their own Kreise is the failure AC 1 prevents.
- **Pure config/classification modules with the SDK confined to `s3Client.ts`/`accessCheck.ts`'s thin call part.** Matches the repo's testing pattern (pure `.cjs`-testable modules; no mocking framework; no DB/AWS harness). Keep the SDK-calling code small and untested by unit tests, verified manually (7.4).
- **Write checks with `IfMatch` on a never-existing ETag.** It exercises the real write authorisation without ever creating an object, in line with AD-10's conditional writes that Epic 3 will use for real. Treat it as an assumption to be proven (7.4).
- **One bucket.** Course correction 2026-11-28 (maintainer decision, AD-15): there is no private parts store. The public bucket is the only store; contributions are merged directly into the public tiles and a small manifest per Kreis lives under `manifests/<kreis>/`. This removes the second bucket, its IAM scope and the double upload.
- **`SERVER_URL` is required here although only Story 2.6 uses it** (epic AC 1 lists it). It is validated now so the contributor finds the problem at the first check, not at the end of a publication.

### Pitfalls

- Never print, log or put the secret into an error message; `consola.debug` of the config object is forbidden. Mask the key id in output.
- `dotenv` ^6 does not override already-set environment variables (see 7.3). `.env` is read from the current working directory.
- AWS errors from SDK v3 carry `name`, `$metadata.httpStatusCode`, sometimes `Code`; CloudFront errors use different names (`InvalidClientTokenId`/`UnrecognizedClientException`, `AccessDenied`). Look at the real thrown objects in 7.4/7.5 and adjust the classifier and its tests accordingly rather than guessing.
- Conditional writes (`IfMatch`) require a recent SDK and the S3 feature (generally available since late 2024); if the SDK version chosen rejects the parameter, update the SDK rather than dropping the probe.
- Clock skew on a contributor's machine yields `RequestTimeTooSkewed`; add it to the classifier with a German hint about the system clock (cheap, common for non-technical users).
- Windows: paths with `path.join`; `.env` lines must not have quotes or trailing spaces; document it in the contributor section.
- Language/TS: ESM, namespace imports (`import * as X from '#…'`), no relative imports, `consola` only, German messages, 4-space indent, no comments unless non-obvious. SDK named imports (`import { S3Client } from '@aws-sdk/client-s3'`) are fine: they are not a project module, like `consola`/`express`; with `esModuleInterop: false` and NodeNext this works for ESM packages — confirm by building.
- Commit directly to `main` (never another branch), English message, only this story's files; run `npm run create` first. The working tree has unrelated untracked items (`TODO.txt`, `_bmad-output/`, `docs/`, `public/styles.json`) that must not be committed unless the maintainer asks (a single new `docs/publishing-access.md` is the exception, add that file alone only if asked).

### Architecture requirements

- AD-11: one command, no secrets in code or repo, S3 client built explicitly from `.env`, one IAM user per person (tileset read/write, own Kreis manifests, metadata paths, CloudFront invalidation).
- AD-2/AD-15: ownership of features by `gemeinde` / admin id; Kreis manifest at `manifests/<kreis-id>/manifest.json`, ids lowercase.
- AD-3: `publish/store` imports no database, `map/kataster` or Excel module.
- AD-9 / NFR6: Mapbox pipeline untouched.
- NFR3: German messages, `.env` only, no AWS CLI. NFR4: no credentials in scripts, one IAM user per person. NFR7: Windows.
- Consistency conventions: errors name the object key and retry a bounded number of times (the `maxAttempts` setting is the start of that); logging via `consola` in German.
- [Source: ARCHITECTURE-SPINE.md#AD-2, #AD-3, #AD-9, #AD-11, #Consistency Conventions, #Stack]

### Testing standards

- Mocha + Chai `expect`, specs `src/test/*.spec.cjs` that `require('../services/publish/store/<module>')` (compiled-in-place by `ts-node/register`). Only the pure modules are unit tested; the SDK calls are verified manually (7.4). 112 tests are green before this story.

### Project Structure Notes

- New: `src/services/publish/store/publishConfig.ts`, `s3Client.ts`, `accessCheck.ts`; `src/test/publishConfig.spec.cjs`, `src/test/accessCheck.spec.cjs`; `docs/publishing-access.md`.
- Modified: `src/cli.ts` (`publish-check`), `.env.example`, `package.json` + `package-lock.json` (two SDK dependencies), possibly `tsconfig.json` (`skipLibCheck`).
- The path `src/services/publish/store/` is fixed by the architecture; the `#services/…` alias reaches it.

### Decisions taken (the maintainer has little AWS knowledge and could not answer)

- **One public bucket (course correction 2026-11-28):** the existing bucket (`AWS_PUBLIC_BUCKET`) is the only one; the earlier plan of a private parts bucket was dropped. The maintainer creates nothing new in AWS for this story.
- **Metadata keys:** assumed at the bucket root (`admin.json` etc.) as in epic Story 2.5. The policy in the docs uses these names and carries a note "vor dem Einsatz mit dem alten Skript abgleichen". Story 2.5 confirms them.
- **Discovering real values:** the maintainer holds working IAM credentials. If the maintainer allows it, the dev may run **read-only** listings with them (list buckets, list CloudFront distributions) through a throwaway scratch script that reads the keys from `.env`, to find the bucket name and the distribution id and put them into the maintainer's local `.env` (never into the repo, story or logs). Otherwise the maintainer copies these values from the AWS console. Ask before using the credentials at all.
- **7.4 (real permission tests):** needs a second, restricted IAM user, which the maintainer would have to create. Until then 7.4 stays open; the maintainer's own (probably broad) credentials only prove the "everything works" case, not the failure messages. Say so in the Completion Notes.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.1; #Epic 2; #NonFunctional Requirements NFR3, NFR4, NFR6; #Additional Requirements (rotate credentials, IAM per person, new dependencies)]
- [Source: _bmad-output/planning-artifacts/architecture/architecture-genmap-2026-11-27/ARCHITECTURE-SPINE.md#AD-2, #AD-3, #AD-9, #AD-10, #AD-11, #Deferred (credential rotation precondition)]
- [Source: _bmad-output/project-context.md#Critical Implementation Rules (aliases, consola in German, `database.close()` only in the CLI wrapper, no secrets)]
- [Source: _bmad-output/implementation-artifacts/1-6-export-the-complete-tileset-locally.md] (command shape, `process.exitCode`, pure-module + `.cjs` spec pattern, manual verification honesty)
- [Source: src/cli.ts, src/services/utils/database.ts, .env.example, .gitignore, tsconfig.json, package.json]

### Previous Story Intelligence (Epic 1)

- Every story used the same pattern: a pure helper without `#` imports plus a `.cjs` spec; the I/O part verified manually. Follow it here.
- Story 1.6's review found that ticked tasks contradicted the Completion Notes (unverified cases listed as done). For 7.4 especially: tick only what you actually ran; list what you could not run.
- Story 1.5/1.6 found runtime-only bugs (parameter typing) that compile and unit tests missed; the same applies to the SDK probes: run them for real.
- Story 1.6 (`in-progress`, one open review patch about Completion Notes) is independent of this story's code; no file overlaps except `src/cli.ts`.

### Git Intelligence

Recent commits (`45f3a0e` harden export-tiles, `166abfd` add export-tiles, `e4df3f4`, `f2d1501`, `d5f4a91`) are small, English, direct to `main`, each touching `src/cli.ts` plus a service module and a spec; all end with the `Co-Authored-By` trailer given by the session. `166abfd` added `.cjs` specs next to pure helpers; `45f3a0e` shows the cleanup pattern for resources (clients closed in `finally`): the SDK clients hold sockets, call `client.destroy()` on both clients at the end of `publish-check` so the process ends and does not hang.

### Latest Technical Information

- `@aws-sdk/client-s3` v3: modular clients, `new S3Client({ region, credentials: { accessKeyId, secretAccessKey } })`; no provider chain when `credentials` is given. Commands: `ListObjectsV2Command`, `PutObjectCommand` (supports `IfMatch`/`IfNoneMatch` since the S3 conditional-write release, late 2024). `@aws-sdk/client-cloudfront`: `CloudFrontClient`, `CreateInvalidationCommand` (`DistributionId`, `InvalidationBatch: { CallerReference, Paths: { Quantity, Items } }`); CloudFront's API endpoint is global, so the region of its client is irrelevant but `us-east-1` is customary.
- Recent SDK major lines require Node ≥ 20; the project runs Node 24.19 locally (`engines` is not pinned). Record the exact versions in the Completion Notes and `package.json`.
- Verify the above against the installed packages' typings before relying on them (`node_modules/@aws-sdk/client-s3/dist-types/commands/PutObjectCommand.d.ts`).

### Project Context Reference

All rules in `_bmad-output/project-context.md` apply: path aliases only, namespace imports, `consola` with German messages, no `console.log` in services, parameterised SQL (n/a here), pure ESM, `database.close()` only in the CLI wrapper.

## Dev Agent Record

### Agent Model Used

Claude Sonnet 5.5 (claude-sonnet-5-5)

### Debug Log References

- `npm run build` right after `npm install` failed in the SDK's `.d.ts` files (`ReadableStream` not generic, `fetch` unknown) under `@types/node` 16 and `lib: es2017`. Fixed with `"skipLibCheck": true` in `tsconfig.json`, as the story sanctioned. `@types/node` and `lib` were not changed.
- 7.2 finding: leaving `endpoint` unset was **not** enough. With `AWS_ENDPOINT_URL` set, the SDK redirected traffic to the unreachable address (result `network`). The clients now set `endpoint` explicitly (`https://s3.<region>.amazonaws.com`, `https://cloudfront.amazonaws.com`). Re-run with a stray credentials/config file (different key, own `endpoint_url`), `AWS_PROFILE`, `AWS_ENDPOINT_URL`, `AWS_ENDPOINT_URL_S3`, `AWS_ENDPOINT_URL_CLOUDFRONT` all set: the client reached real AWS and used the key from the environment/`.env`.
- 7.3: with `AWS_ACCESS_KEY_ID` in the shell and a different one in a scratch `.env`, the shell value wins (dotenv ^6 does not override). `publish-check` prints a German warning naming both masked ids and the one in use.
- 7.5: a nonsense region gives `{ name: 'Error', code: 'ENOTFOUND', $metadata }` (code at top level, no `cause`); `classifyAwsError` maps it to `network`. The classifier also reads `cause` and `cause.errors[]` defensively (untested against a real wrapped error).

### Completion Notes List

- Dependencies: `@aws-sdk/client-s3` and `@aws-sdk/client-cloudfront` 3.1179.0 (latest, `engines.node >=20.0.0`; local Node 24.19.0). No credential-provider packages added.
- Deviation from the story text: the pure classifier lives in `accessCheck.ts` (no SDK import, `.cjs`-testable) and the SDK-calling `checkAccess` lives in the new `accessProbe.ts`, so the spec can `require` `accessCheck` without loading the SDK.
- Additions beyond the story text, all small and in scope: `clock` problem (RequestTimeTooSkewed, as in Pitfalls), `overriddenVariables` (7.3), `validateKreisIds` (Task 4), `destroyStore` (clients destroyed in `finally`), special message for `NoSuchDistribution`.
- Tests: 29 new (`publishConfig.spec.cjs`, `accessCheck.spec.cjs`); `npm run create` green with 141 tests (112 before).
- 7.1: `publish-check` without AWS variables lists all six names in one German message before any network call; an invalid `--kreis` is rejected before any network call; `validate` runs unaffected without AWS variables.
- Repository search (Task 5): `git grep` on tracked files and `grep` on `_bmad-output`, `docs`, `public`, `TODO.txt`, `src`: no AWS key id or Mapbox token found. The only pattern hit is the obviously fake id `AKIAABCDEFGHIJKLMNOP` quoted in this story's own Task 7 text (the spec now builds it from pieces). `.env` is ignored (`.gitignore:76`).
- 7.4 (maintainer-approved partial close): with the maintainer's real `.env` (live bucket `dortmund1826.de`, region `eu-west-1` found via the `x-amz-bucket-region` header, `s3://` prefix removed from the bucket value) `publish-check --kreis dortmund` reported all four checks OK. Afterwards `ListObjectsV2` found 0 objects under `tilesets/kataster1826/.publish-check` and `manifests/dortmund/.publish-check`, and `ListInvalidations` showed no invalidation newer than 2026-11-01: the IfMatch and invalid-batch probes change nothing. **Not run:** the individual missing-permission and wrong-key cases against real AWS (needs a restricted IAM user; the live site must not be used for that). Deferred to the first contributor IAM user (Epic 3). Only the fake-key `InvalidAccessKeyId` path and the unreachable-host path were seen for real.
- The AWS account is the live website: only read-only or provably non-mutating calls were made.
- `docs/publishing-access.md` (German) written. The metadata key names in the IAM policy are an assumption at the bucket root, flagged in the doc for comparison with the old script. Rotation checklist is blank for the maintainer to fill in.

### File List

- `package.json` (modified)
- `package-lock.json` (modified)
- `tsconfig.json` (modified, `skipLibCheck`)
- `.env.example` (modified)
- `src/cli.ts` (modified, `publish-check`)
- `src/services/publish/store/publishConfig.ts` (new)
- `src/services/publish/store/s3Client.ts` (new)
- `src/services/publish/store/accessCheck.ts` (new)
- `src/services/publish/store/accessProbe.ts` (new)
- `src/test/publishConfig.spec.cjs` (new)
- `src/test/accessCheck.spec.cjs` (new)
- `docs/publishing-access.md` (new)

### Change Log

- 2026-11-28: Implemented configuration, explicit S3/CloudFront clients, access classification and probes, `publish-check` command, `.env.example`, German docs. 7.4 closed partially (success case verified live, failure cases deferred).
- 2026-11-28: Status set to review.
- 2026-11-28: Code review: 17 patches applied (kreis flag handling and order, stricter 404 handling, GetObject probe, more error classes and detail, config validation for region/bucket/SERVER_URL, timeouts, client leak, docs, tests); 148 tests green. 7.4 unticked: only the success case ran against real AWS.
- 2026-11-29: 7.4 failure cases (wrong key, wrong secret, each missing permission, no object/invalidation created) moved to Story 3.4 (first restricted IAM user) and `deferred-work.md`; 7.4 closed as partial; status done.
