# Atelier — personal studio (PWA)

Answers · Code · Images · Video · Ideas · App builder, on models from nine providers behind one Cloudflare Worker.
The providers: Anthropic, OpenAI, Google (Gemini), xAI, Z.ai (GLM), DeepSeek, Meta, NVIDIA and Runway.
xAI and Runway are owner-only, and Runway makes video.

```
public/            the installable PWA (vanilla JS, no build step)
  index.html       shell
  app.css          design system (darkroom-editorial, per-mode accents)
  studio.css       responsive studio shell, navigation and component refinements
  data-safety.js   backup validation and interrupted-response recovery
  app.js           app logic, model catalog, IndexedDB threads
  sw.js            offline shell (API traffic is never cached)
  vendor/          marked, DOMPurify, highlight.js, fflate, Mediabunny: copies of the npm packages at the
                   lockfile's versions (node scripts/vendor.mjs; tests/vendor.test.mjs fails on any drift)
src/worker.js      serves /public and forwards allow-listed routes to each provider's own API
wrangler.jsonc     Worker config
```

## Why a proxy?
NVIDIA's APIs don't allow browser CORS. The Worker forwards these NVIDIA routes:

| App route | NVIDIA upstream |
|---|---|
| `POST /api/chat` | `integrate.api.nvidia.com/v1/chat/completions` (streamed) |
| `GET /api/models` | `integrate.api.nvidia.com/v1/models` |
| `POST /api/genai/<org>/<model>` | `ai.api.nvidia.com/v1/genai/<org>/<model>` |
| `POST /api/fn/cosmos3-nano` | `api.nvcf.nvidia.com/v2/nvcf/pexec/functions/<id>` (allow-listed) |
| `GET /api/status/<id>` | `api.nvcf.nvidia.com/v2/nvcf/pexec/status/<id>` (202 polling) |

## Access & keys
The owner signs in with the passcode. Up to 25 testers sign in with LinkedIn (see LinkedIn testers below).
All provider keys live in Worker secrets. A device needs only the passcode or a tester sign-in.
```bash
npx wrangler secret put APP_PASSCODE
npx wrangler secret put GUARD_SECRET        # required: 32+ random characters (signs the passcode guard's clearance)
npx wrangler secret put NVIDIA_API_KEY      # chat models: set any of these
npx wrangler secret put ANTHROPIC_API_KEY   # (+ ANTHROPIC_WORKSPACE_ID for org-level keys)
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put ZAI_API_KEY
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put META_API_KEY
npx wrangler secret put XAI_API_KEY         # optional: xAI (Grok) chat, images and video, owner only
npx wrangler secret put RUNWAYML_API_SECRET # optional: Runway video, owner only (+ var RUNWAY_MAX_CREDITS as a per-video cap)
npx wrangler secret put GMESSAGES_TOKEN     # optional: texts on the owner's phone through their Google Messages bridge (var GMESSAGES_URL)
```
Connected accounts use more secrets (GITHUB_TOKEN, STRIPE_API_KEY, CLOUDFLARE_API_TOKEN, RAILWAY_API_TOKEN,
SLACK_USER_TOKEN, GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET, CANVA_CLIENT_ID + CANVA_CLIENT_SECRET) — see Settings → Connections.

### Passcode guard
Wrong passcodes are held off by the `Guard` Durable Object (`src/guard.js`, binding `GUARD`; the first deploy with it adds
the class, migration `v3`). It counts failures per network (an IPv4 address, or an IPv6 `/64`) in one serialized step,
so parallel guesses can't race past it: 10 failures lock that network for 15 minutes, and the lock is checked before the
passcode is compared, so a right passcode is refused there too. Across all networks, 20 compared wrong passcodes in 15
minutes leave guessing only to networks with no recent failure (one try each), and 30 stop it (the seal) for everyone
without a clearance. A guess refused by the seal or the strict mode counts nowhere, so the owner's own app, retrying
while someone else holds the seal, never locks its own network. In front of the Guard, the `GUARD_LIMIT` ratelimit
binding lets at most 30 passcode requests a minute from one network reach it; the rest get the same 429 with nothing
compared, so one address can't flood the single object.

A clearance is the `__Host-atelier_owner` cookie (HttpOnly, 30 days) that a passcode the Guard accepted gets. It is signed
in the Worker with a key derived from `GUARD_SECRET` and the passcode, so with it and the right passcode a request never
waits on the Guard: the owner's signed-in devices pay no extra round trip, and no lock, seal, flood or Guard outage shuts
them out. Without `GUARD_SECRET` no clearance is minted or honoured, and `npm run ship` refuses to deploy (for
`npm run dev`, put a made-up one in `.dev.vars`, or every request goes through the Guard and its throttle). A new
`APP_PASSCODE` or `GUARD_SECRET` voids every clearance. A clearance sent with a wrong passcode is burned (the Guard keeps a
one-way code of it until it would have expired, and every Worker isolate picks that up within about 15 seconds), so a
copied cookie can't be used to test guesses past the lockout. Clearing the passcode in Settings, or Clear this device,
ends the browser's own (`POST /api/clearance/end`, which answers only the app's own pages). Settings → Access warns, on
the device only, when the passcode is short or common.

Runbook:
- **Someone is holding the seal** ("Too many wrong passcodes are being tried right now"): devices already signed in keep
  working; use one of them. To sign in a new device meanwhile, `npx wrangler secret put GUARD_RELAX` (value `1`; it takes
  effect at once, no ship), sign in, then `npx wrangler secret delete GUARD_RELAX`. While it is set the global cap is off
  (per-network locks stay), so keep it short.
- **Changing the passcode during a seal** signs every device out into that seal: rotate the passcode only if it leaked,
  and set `GUARD_RELAX` first, then sign each device in again before deleting it.
- **The Guard itself failing** (every passcode request without a clearance answers 503 `guard_unavailable`): signed-in
  devices are unaffected. `GUARD_RELAX` also lets the others through on `GUARD_LIMIT`'s per-network throttle alone (the
  routes compare the passcode; no clearance is minted) until a fix ships.
- **No rollback past the Guard:** once the deploy that adds the `Guard` class (migration `v3`) is live, this Worker cannot
  be rolled back to a version before it (Cloudflare refuses rollbacks across a Durable Object class change, and ship
  refuses an older VERSION). Recovery is a forward fix through `npm run ship`, with `GUARD_RELAX` to bridge the gap.

### LinkedIn testers
**On** (reopened in v90; it was switched off in v85–v89). `TESTERS_ENABLED` in wrangler.jsonc `vars`: `"1"` on, `"0"` or unset off. Off, every
`/api/li/*` route answers `410 {code:"tester_closed"}`, a tester cookie is never looked up (and is cleared), every tester
route refuses with `410 tester_closed`, owner routes still need the passcode, and the app hides the sign-in button,
spots, allowance pill and feedback (`/api/health` → `testers: false`); the owner's Testers panel stays, for erasure requests. The code and the Ledger stay;
`"1"` and a deploy switch it on. What follows describes it while it is on.

Up to 25 people can sign in with LinkedIn and use paid models under a hard spending ceiling. The passcode path is
unchanged: a request with the passcode is always the owner, even if it also carries a tester cookie.
Design: `docs/superpowers/specs/2026-09-30-atelier-tester-access-design.md` plus the addendum (the addendum wins).

- **Sign-in:** `GET /api/li/start` → LinkedIn OpenID Connect (`openid profile email` only, never `w_member_social`) →
  `GET /api/li/callback` → `/?tester=welcome|full|revoked|paused|denied|error`. The session is a random token in the
  `__Host-atelier_tester` cookie (HttpOnly, Secure, SameSite=Strict, 30 days); only its SHA-256 is stored. The LinkedIn
  access token is used once for userinfo and never kept. `POST /api/li/logout` ends the session. `GET /api/li/spots`
  → `{spotsLeft, cap, paused}` (public, cached 60 s).
- **Deny by default:** a tester request goes only through `src/tester/router.js` (`TESTER_ROUTES`): `GET /api/tester/me`,
  `GET/PUT /api/tester/profile` (their own "You", ≤ 300 KB, kept in the Ledger), `POST /api/chat`, OpenAI / Meta / Nano
  Banana images, Gemini Omni video (one clip, 4/6/8 s, ≤ $1.00 reserved) with status checks and downloads of their own jobs only, and
  `/api/video/*` for their own uploads (≤ 200 MB). Everything else answers `403 {code:"owner_only"}`. Non-GET tester
  requests must come from `https://atelier.ciprari.ai` (or `http://127.0.0.1:8787`). No NVIDIA and no free models.
- **The meter (`src/tester/ledger.js`, Durable Object `Ledger`, SQLite):** every metered call reserves its worst case
  (`src/tester/prices.js`: chat ≤ $0.25 per call, ≤ $0.50 with web search) before the provider is called, then settles to
  the provider's reported usage (`src/tester/usage.js`), never above the reservation. Unfinished reservations settle at
  the full amount after 15 minutes. Limits: $1/day and $10/month per tester, $100/month for all testers together. Every
  metered response carries `x-tester-allowance: {"dayLeft","monthLeft","poolLeft"}` (micro-dollars). Refusals are
  `402 tester_budget {scope, resetsAt}`, `503 tester_paused`, `403 tester_model | tester_owner | tester_origin`,
  `413 tester_too_large` or `401 tester_signin`; when the server swaps the model (web search too big for Opus → Sonnet 5.5,
  a long video on 3.1 Pro → 3.8 Flash) the response says so in `x-tester-model`.
- **Owner controls (passcode):** `GET /api/testers` (config, pool, last refused sub, roster with today/month spend),
  `POST /api/testers/revoke {sub}`, `/restore {sub}`, `/config {cap?, paused?, day_limit?, month_limit?, pool_limit?, preview_subs?}`
  (limits in micro-dollars; the pool can't go above $1,000). A fresh Ledger starts **paused**; while paused only subs in
  `preview_subs` can sign in and spend (still within their limits). Tester records (profile included) are deleted 90 days
  after last use.
- **Deleting a tester's data on request (privacy §8):** Settings → Access → Testers → **Delete data** on their row, i.e.
  `POST /api/testers/forget {sub}` (passcode; works with tester access on or off). The Ledger's `forgetTester` revokes them
  and ends every session, deletes their whole cloud namespace (`testers/<sha256(sub)>/`, `testers-x/<hash>/`,
  `testers-v/<hash>/`) and their feedback (`feedback:v1:…:tester-<sha256(sub)>` in KV), then their roster row, sessions,
  spend, jobs, profile, any preview_subs entry and a "last refused" record naming them. A purge or feedback deletion that
  can't finish answers `503 forget_retry` and leaves them on the roster, revoked: press Delete data again. Another
  isolate can still honour their cookie for up to 60 s (and a request already let in finishes), so the sub stays in the
  Ledger's `forgotten` table and the alarm deletes their cloud data and feedback once more after `FORGET_SWEEP` (10
  minutes; it runs 10-20 minutes after the delete), then drops it. With no record left, nothing keeps them out: they
  can sign in again as a new tester while a spot is free, even if they were revoked (the confirm says so). Their own
  devices keep their copies until they remove them (the sign-in screen offers "Remove my tester data from this device").
- **Setup:** add `https://atelier.ciprari.ai/api/li/callback` and `http://127.0.0.1:8787/api/li/callback` to the LinkedIn
  app's authorized redirect URLs, and set `npx wrangler secret put LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET`.
  The first deploy adds the `Ledger` class (migration `v2`).

### Read aloud (the Atelier voice)
`POST /api/tts` (`src/tts.js`) speaks one segment of an answer in a soft, human voice. The client sends only
`{voice, text}` or `{voice, preview: true}`; the model, the voice brief (`TTS_BRIEF`, versioned by `TTS_BRIEF_V`) and the
format are server constants. Voices: `atelier` (default: OpenAI `gpt-4o-mini-tts-2025-12-15`, voice marin), `cedar`,
`sage` (same model) and `sulafat` (Gemini `gemini-3.8-flash-lite-tts`); `device` (the browser's own voice) never reaches
the server. OpenAI voices stream `audio/mpeg`; Sulafat answers a whole `audio/wav`. Text is capped at 4,000 characters per
request for the owner and 1,000 *spoken units* for testers (`spokenUnits`: a character each, plus 3 per digit, 2 per
symbol read as a word and 2 per Chinese/Japanese/Korean character, since those take longer to say; `public/readaloud.js`
sizes its segments with the same count). Gemini's output is bounded at the source (`maxOutputTokens` 4,369, about 175 s,
what fits in one request's 8 MB of audio); an answer longer than that anyway is settled at its real length and answered
with 502. Errors are our own (`400 bad_request`, `413 too_large`, `429 tts_busy` with `retry-after`, `502/503
tts_unavailable`): provider error bodies and headers are never passed on. Settings previews are cached per voice, brief
version and preview line (`PREVIEW_ID`, a hash of `PREVIEW_TEXT`) in the data center's cache for 30 days. Testers are
metered like chat: the worst case (`ttsWorstCase` on the spoken units, about $0.094 per 1,000 on OpenAI; for Gemini at
most its `maxOutputTokens`) is reserved, then settled from the `speech.audio.done` usage (OpenAI) or the seconds of audio
returned (Gemini, 25 tokens/s); a tester may start about 20 paid read-aloud requests a minute (the `LI_LIMIT` binding,
keyed `tts:<sub>`; past it `429 tts_busy`, `retry-after: 30`). `GET /api/tester/me` lists the tester's voices in
`models.tts` and `features.tts`. Change the default voice by editing the `atelier` row of `TTS_VOICES` and bumping
`TTS_BRIEF_V`; a new `PREVIEW_TEXT` needs only the matching `PREVIEW_ID` in `public/readaloud.js` (a test checks it). The
answer text is sent to OpenAI (or Google for Sulafat) to make the audio, and the voice is AI-generated.

### Canva
Canva uses OAuth 2.0 with PKCE. Each connected Canva account's refresh token is kept in KV (`canva_accounts`), and access
tokens are cached separately (`canva_access:<id>`). Canva refresh tokens are single-use: each refresh stores the
replacement token immediately, and parallel refreshes are shared, so the old token is never used twice.
1. Turn on multi-factor authentication for your Canva account (Canva account settings → Login & security; if you sign in
   with Google/Apple, set a Canva password first). The Developer Portal has required MFA to create an app.
2. https://www.canva.com/developers/apps → **Create an app** (name ≤ 18 characters, e.g. "Atelier"). Choose **Public** unless
   your team is on Canva Enterprise. The choice is permanent, and you don't need to submit a public app for review to connect your own account.
3. **Outside Canva → Start integrating**; under Configuration make sure **Canva REST APIs** is on. Copy the Client ID and
   **Generate secret** (starts with `cnvca`, shown once).
4. Scopes: tick exactly **design:meta Read**, **design:content Read + Write**, **asset Read + Write**, **profile Read**.
5. Redirect URLs (exactly, no trailing slash): URL 1 `https://atelier.ciprari.ai/api/oauth/canva/callback`,
   URL 2 `http://127.0.0.1:8787/api/oauth/canva/callback`. Canva rejects `localhost` redirect URLs.
6. `npx wrangler secret put CANVA_CLIENT_ID` and `npx wrangler secret put CANVA_CLIENT_SECRET`. For local testing, also
   add both to `.dev.vars`. Run `npx wrangler dev --local-upstream 127.0.0.1:8787`: without that flag, wrangler presents
   requests as coming from the custom domain, so the Worker would send Canva `http://atelier.ciprari.ai/...` as the redirect.
7. Settings → Connections → **Connect Canva**. Image results then offer **Send to Canva** (`POST /api/canva/send-image`),
   and the agent gets `canva_designs`, `canva_design`, `canva_export` (read), plus `canva_create_design` and `canva_upload_image`
   (these need your approval).
   The Library's **From Canva** view uses `GET /api/canva/designs`, `GET /api/canva/designs/<id>/formats` and `POST /api/canva/import` (PNG pages, max 10, or one MP4), then downloads each export through `GET /api/canva/file`, which only fetches `https://export-download.canva.com` links (PNG/JPEG/MP4, max 100 MB, no redirects to other hosts).

## Automatic deploys
Every push to `master` that changes what the site serves (`public/`, `src/`, `extension/`, `wrangler.jsonc`, the
package files or the ship scripts) deploys itself: `.github/workflows/deploy.yml` runs `node scripts/ship.mjs --yes
--no-push` on GitHub's machine. That is the same checked ship as below: the tree, version and live-record checks, every
test in a clean worktree, then `wrangler deploy` and the live check. A failed check stops it before anything uploads,
and the run's log in the Actions tab says why. A push whose VERSION is already live (docs, tests) skips the deploy. Pull
requests never run it, so unmerged code never sees the token. To redeploy by hand: Actions → Deploy → Run workflow.

One-time setup: a Cloudflare API token as the repository secret `CLOUDFLARE_API_TOKEN`.
1. Cloudflare dashboard → My Profile → API Tokens → Create Token → the **Edit Cloudflare Workers** template.
   Account resources: your account. Zone resources: `ciprari.ai`. Create it and copy it (it is shown once).
2. GitHub → this repository → Settings → Secrets and variables → Actions → New repository secret:
   name `CLOUDFLARE_API_TOKEN`, value the token.
3. Actions → Deploy → Run workflow, once, to see it go live.

## Develop / deploy
```bash
npm install
npx wrangler dev                      # http://localhost:8787
node scripts/bump-version.mjs 83      # live VERSION + 1: sw.js, index.html ?v=, module imports, APP_BUILD
git commit -am "v83: …"
npm run ship                          # → https://atelier.ciprari.ai (npm run deploy is the same command); asks you to type 83
npm run ship -- --dry-run             # steps 1–3 only: never deploys or pushes
```

`npm run ship` (`scripts/ship.mjs`) is the only checked way to deploy, and `npm run deploy` runs it too. It deploys
only when it is safe, in this order:
1. The working tree is clean (only `public/atelier-browser.zip` and untracked `promo/` folders may differ), and HEAD is
   not behind or diverged from `origin/master` after a `git fetch`. Ahead is fine: it is pushed at the end.
2. `public/sw.js` VERSION at HEAD is newer than the live one (fetched from `https://atelier.ciprari.ai/sw.js`), and the
   bump is complete: index.html `?v=`, every module import `?v=` and `APP_BUILD` agree. The service worker serves the
   app cache-first, so without a bump installed phones keep running their old cached modules.
   Every module import, sw.js SHELL/LAZY path and index.html `src`/`href` names a file git has in exactly that case: the
   live site is case-sensitive (it answers a miscased module with index.html), while Windows and the :8791 fixture are not.
   The live deploy's record (`https://atelier.ciprari.ai/ship.json`, written by every ship) names a commit that is in
   HEAD's history, so a ship never rolls back someone else's deploy; when it isn't, ship lists the commits that would go.
   A live site without a record (deployed before this check, from an older branch, or by a rollback) needs
   `--allow-unrecorded-live` once you have checked it. When `extension/` changed since the live commit,
   `extension/manifest.json`'s version must be higher there: the extension is installed unpacked from the zip and never
   updates itself, so the version (and `MIN_EXT` in public/app.js, which must match it) is how an old copy is told apart. (Since v90 a Cloudflare rollback can't go back past the deploy
   that added the `Guard` Durable Object: see Passcode guard.)
3. A clean, detached worktree of HEAD in the OS temp folder runs `npm ci`, `npm run check` and every
   `tests/*.test.mjs`, gated on the real exit codes. On Windows that checkout is forced to CRLF line endings
   (`core.autocrlf=true`, whatever git's own config says), so tests that only pass with LF fail here. Failing test names
   are printed. node_modules is installed there, never linked. Every test must run: a skipped or todo test fails this
   step and is named (no test may turn itself off; `tests/ship.test.mjs` checks the test files for skip and todo).
   Since `npm ci` installs the lockfile, `tests/vendor.test.mjs` also fails here when a library in `public/vendor/` is not
   the lockfile's version: after `npm i dompurify@<new>` (or marked, highlight.js, fflate, mediabunny), run
   `node scripts/vendor.mjs` and bump the VERSION.
4. You type the VERSION to go ahead (or pass `--yes`, which a run outside a terminal needs). Then from that worktree:
   `node scripts/pack-extension.mjs`, `public/ship.json` (the commit), and `wrangler deploy`. Just before deploying it
   checks `origin/master`, the live VERSION and the live record again. If wrangler fails after the new version is already
   live (a routes or custom-domain step), ship still checks it and pushes.
5. It polls the live `sw.js` until it reports the new VERSION (up to about 120 s), then checks that the live index.html
   loads `/app.js?v=<N>`.
6. `git push origin <deployed commit>:master` (skip with `--no-push`).
7. The worktree is always removed. Windows "Permission denied" leftovers there are harmless, and nothing outside the temp
   folder is ever deleted.

Step 2 also reads the `atelier-sync` bucket's R2 lifecycle rules (`scripts/check-r2-lifecycle.mjs`, read-only, via
`wrangler r2 bucket lifecycle list`) and warns, without stopping the ship, when one of the four rules privacy.html's
30-day promise rests on is missing or different: `expire-trash` (`x/`), `expire-history` (`v/`), `expire-tester-trash`
(`testers-x/`) and `expire-tester-history` (`testers-v/`), each expiring objects after 30 days. It also flags any rule
that would expire thread documents or media, and any other expiring rule (by days or on a date) that would remove trash
or earlier versions before 30 days. `node scripts/check-r2-lifecycle.mjs --add-missing` adds only rules that are wholly
absent; it never removes, disables or changes one (fix those in the Cloudflare dashboard).

Step 2 also lists the Worker's secret names (`wrangler secret list`: names only, never values) and refuses to ship when
`APP_PASSCODE` or `GUARD_SECRET` is missing (see Passcode guard above); when the list can't be read it only notes that.

Flags: `--dry-run`, `--no-push`, `--yes`, `--allow-unrecorded-live`, and `--skip-live-check` (offline, only together
with `--dry-run`). Pass flags after `--`. ship honours `npm run deploy --dry-run` without the `--`, and refuses to run
at all when npm took any other ship-like flag for itself (`--dryrun`, `-n`, `--skip-live`, …), since npm still runs
the script.
`npm run deploy:raw` is the unchecked escape hatch. It prints a loud warning and asks you to type the VERSION (off a
terminal it needs `ATELIER_RAW_DEPLOY=I-UNDERSTAND` instead), then packs and deploys this folder as it is, with no
tests, no VERSION check and no push. It records itself in `ship.json` as a raw deploy, so the next ship asks for
`--allow-unrecorded-live` when it had uncommitted changes.

`wrangler deploy` itself is guarded: wrangler.jsonc's `build.command` runs `scripts/deploy-guard.mjs`, which stops any
deploy or `versions upload` that doesn't come from ship's clean worktree or a confirmed deploy:raw, before anything is
uploaded (`wrangler dev` and `wrangler types` are never stopped).

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm run check` and `node --test tests/*.test.mjs` on Ubuntu and on
Windows with CRLF, for every push and pull request to master, and fails when any test skipped itself or is todo. A
"version bumped" job (`scripts/check-bump.mjs`) fails when a change touches `public/` or `src/` without raising the
sw.js VERSION, or `extension/` without raising `extension/manifest.json`'s version. Docs-only and tests-only changes don't need a
bump. A force push to master fails it too (what it replaced can't be compared), and a shallow clone is refused. Runs for
pushes to master are never cancelled by a later push; only pull request runs are. To check before pushing, run
`npm run check:bump -- origin/master`. CI needs no secrets and never deploys.

## Verification and UI review

```bash
npm run check            # syntax checks
npm test                 # backup safety, recovery and offline-cache regression tests
npm run review:ui        # isolated fixture at http://127.0.0.1:8791
npm run ship -- --dry-run   # clean-checkout check + tests (wrangler deploy, --dry-run included, runs only through ship)
```

The isolated UI fixture uses the passcode `review-only`. It serves canned responses and a small interactive test app, never loads `.dev.vars`, and never calls providers or connected accounts. It is a development script, not part of the deployed app. Real development continues to use `npm run dev` on port 8787.

The September 2026 UI pass adds desktop workspace navigation, balanced mode cards, phone-sized controls, clearer onboarding, grouped settings, keyboard navigation and modal focus handling. Thread imports are validated before a single atomic write, use new IDs to preserve existing work, and discard stale tool approvals. Backups explicitly contain threads and creations; they exclude passcodes, profiles and account connections. Clearing a device now removes Atelier's saved sign-in backup and legacy thread database as well as current threads, without clearing other applications' local storage.

Validation: 14 regression tests; syntax checks; production bundle dry run; production-dependency audit with zero reported vulnerabilities; browser checks at 320px, 390px and 1440px, in dark and paper themes. Browser checks cover draft preservation, keyboard mode selection, streamed fixture responses, thread search, settings, app preview interaction, code view, full-screen view and library persistence. Local Worker smoke checks confirm the shell loads, unauthenticated profile requests return 401, and API responses are not cached.

Release verification still requires the deployed environment: real provider generation and streaming, image/video output and editing, OAuth connections, browser-extension pairing and action approval, and a service-worker upgrade on an installed PWA. The automated tests cover offline cache behavior but do not replace an installed-device check. Atelier remains a personal app; this pass does not add multi-user identity or tenant isolation. No production deployment is performed by the review commands.

## Using it
- **Modes**: Alt+1…6, or slash commands: `/img`, `/vid`, `/code`, `/idea`, `/build`, `/ask`.
- **Ask** with an image attached → vision model. **Deep think** → reasoning model.
- **Image**: FLUX.1 dev / FLUX.2 klein / FLUX.1 schnell. Attach a photo in Image mode to *edit* it (FLUX.2 klein).
- **Video**: NVIDIA Cosmos 3 Nano when the key has access; otherwise a **Motion still** — FLUX paints the frame and the browser films a slow push-in/pan (MP4/WebM).
- **Ideas** → each card can *Expand*, *Build it* or *Visualize*.
- **Build**: single-file apps previewed in a sandbox; keep chatting to refine; download as `.html`.
- **Library** collects every image, video and app. Threads live in IndexedDB; export/import in Settings.
- Models are editable per role in Settings ("Load my model catalog" lists every model your key can use). Retired models fall back automatically.

## Atelier Browser (Chrome / Edge extension)
`extension/` is a Manifest V3 companion that lets the agent use your real, logged-in browser.
- Talks **only** to the Atelier page (content script on atelier.ciprari.ai / localhost:8787 ↔ `window.postMessage`).
- Free: list tabs, read an open tab, list page controls, bring a tab to the front.
- Needs your approval in Atelier: open a page, read a page by its address (both load an address the model chose, signed
  in as you), click, type. The approval card shows the address, or the real target element and page. The approval
  travels as a flag that the server (`/api/relay/cmd`), the Relay and the extension each check again: since this change
  the extension refuses open and a read by address without it, so reload the installed extension (Load unpacked → the
  reload icon, or unzip the new `/atelier-browser.zip` over the old folder) to get that last check.
- Since v1.3.0 the extension also asks on the computer itself before every click or type (a small Atelier Browser window:
  Deny is the default, Allow unlocks after ~1 s). After a Deny or timeout, further click/type from that source is refused
  for 30 s (doubling, up to 10 min). Password and payment fields are refused outright.
- Hard block: never types into password, payment or ID fields.

Install: download `/atelier-browser.zip` (Settings → Connections → Get extension), unzip, then
`chrome://extensions` → Developer mode → **Load unpacked** → pick the `atelier-browser` folder.
`npm run deploy` re-packs the zip before deploying. The production zip only runs on atelier.ciprari.ai; for `wrangler dev`
use Load unpacked on `extension/` or `node scripts/pack-extension.mjs --dev` (writes `atelier-browser-dev.zip`, never served).

### Remote browser (use your computer's browser from your phone)
The extension keeps a WebSocket open to the `Relay` Durable Object (`src/relay.js`) while Chrome is running.
Opening Atelier on the computer pairs the extension automatically (`/api/relay/pair` issues a device token; re-pairing
revokes the old one). Other devices send browser commands through `/api/relay/cmd` (passcode + approval for click, type,
open and a read by address; `src/relay.js` relayNeedsApproval).
Works whenever the computer is awake and Chrome is open (minimized is fine).
