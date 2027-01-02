# FuegoLAB

<p align="center">
  <img src="https://img.shields.io/badge/Bun-000000?style=for-the-badge&amp;logo=bun&amp;logoColor=white" alt="Bun" />
  <img src="https://img.shields.io/badge/Hono-E36002?style=for-the-badge&amp;logo=hono&amp;logoColor=white" alt="Hono" />
  <img src="https://img.shields.io/badge/SQLite-003B57?style=for-the-badge&amp;logo=sqlite&amp;logoColor=white" alt="SQLite" />
  <img src="https://img.shields.io/badge/React-20232A?style=for-the-badge&amp;logo=react&amp;logoColor=61DAFB" alt="React" /><br/>
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Drizzle-C5F74F?style=flat-square&amp;logo=drizzle&amp;logoColor=black" alt="Drizzle" />
  <img src="https://img.shields.io/badge/Better%20Auth-000000?style=flat-square&amp;logo=betterauth&amp;logoColor=white" alt="Better Auth" />
  <img src="https://img.shields.io/badge/Vite-646CFF?style=flat-square&amp;logo=vite&amp;logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Tailwind%20CSS-06B6D4?style=flat-square&amp;logo=tailwindcss&amp;logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Docker-2496ED?style=flat-square&amp;logo=docker&amp;logoColor=white" alt="Docker" />
</p>

Self-hosted multi-agent platform: **one Core only** (multi-session chat, SSE streaming,
HITL Propose & Commit, multi-user auth, agent workspaces and sandbox) plus a set of
**plugins** that add agents and domain.

The stack: Bun + Hono + SQLite/Drizzle + Better Auth + Pi SDK on the server, a React + Vite +
Tailwind v4 PWA on the client, and a `fuego` CLI so external agents can drive the domain services.

Today's apps: **Books** (`books`), **Fitness** (`fitness`: gym + diet), **Files**
(`files`: editor with shell), **Briefing** (`briefing`: the Curator's morning briefing),
**Studio** (`studio`: lessons as artifacts), **Media** (`media`: YouTube Music and video,
two agents and two panels), **Viaggi** (`trips`: itineraries, days and stops), **YACA**
(`film`: curating the Stremio home).
Adding a fourth app does not require touching the Core — that is the whole point of the
architecture, and it is what the [guide below](#adding-an-agent-the-plugin-mechanism) explains.

---

## Repository map

| Path | What it is |
| --- | --- |
| `shared/src/` | Shared server/client contracts: `plugin.ts`, `pluginValidation.ts`, `apps.ts`, `sse.ts`, `hitl.ts`, domain DTOs (`books.ts`, `fitness.ts`, …). No React, no DB. |
| `server/src/core/` | The engine: auth, DB + migrations, **instances and members** (`instances/`: routes, 404/403 guards, default instance), agent providers (Pi adapters), chat/SSE, HITL, workspace, sandbox, plugin registry, metrics. |
| `server/src/index.ts` | Entry point: `parseEnv` → `createCore` → `Bun.serve`. |
| `server/drizzle/` | The **Core's** migration chain (0000–0021, including the legacy books/fitness tables and `instances`/`instance_members`/`instance_agents`). |
| `server/scripts/` | Fake servers for the e2e tests (`e2e-fake-server.ts`, `e2e-sharing-fake-server.ts`), `smoke.ts`, `contract.ts`. |
| `web/src/core/` | The frame: layout (`AppWorkspace`, panel, mobile bar), chat, HITL carousel, design system, i18n, PWA. |
| `web/src/apps/` | `registry.ts` (validates the set) and `generated.ts` (plugin manifests, generated). |
| `plugins/<id>/` | A plugin: `capabilities.ts`, `server/`, `web/`. See `plugins/books` (complete), `plugins/files` (minimal), `plugins/fitness` (two agents, tables, multiple routes). |
| `cli/src/` | The `fuego` CLI: `auth`, `books`, `gym`, `diet`, `agent`, `instances` (with `--instance <name|id>`). |
| `sandbox/`, `supervisor/` | The agents' workshop: containers where commands (`bash`) run, with a supervisor that spawns one per workspace. |
| `scripts/` | `gen-plugin-registry.ts`, `gate-fourth-app.ts`, `gate-instance.ts`, `e2e.sh`, `e2e-sharing.sh`, `backup.sh`, `reset-workspace.sh`, gate fixtures (`fixtures/fourth-app/`, `fixtures/gate-instance/`). |
| `docs/spec/` | Technical specification by area (`08-plugins.md` is the long version of this guide, with **instances, members and `instanceId`**). |
| `.scratch/wayfinder/` | Working map and internal tickets (not part of the product). |

---

## Quickstart (development)

Requires **Bun ≥ 1.4** and, for real agents, an LLM key.

```bash
bun install
cp .env.example .env        # fill in secrets and API keys
bun run db:migrate          # Core + plugin migrations into ./data/app.db
bun run dev:server          # Hono on :3000 (--watch)
bun run dev:web             # Vite on :5173, proxy /api -> :3000
```

Verify before committing:

```bash
bun run typecheck && bun run plugins:gen && bun test
```

Without API keys the offline suite stays green (see [Tests](#tests-smoke-and-e2e)): to really
use the chat you need `LLM_PROVIDER`, `LLM_MODEL` and `OPENCODE_API_KEY`.

### Configuration (`.env`)

| Variable | Notes |
| --- | --- |
| `PORT`, `DATA_DIR`, `DB_PATH` | Dev defaults: `3000`, `<repo>/data`, `<DATA_DIR>/app.db`. |
| `BETTER_AUTH_URL`, `TRUSTED_ORIGINS` | Public URL (Cloudflare Tunnel: `https://lab.gabrielefuoco.dev` in production) or `http://127.0.0.1:3000` in dev. |
| `BETTER_AUTH_SECRET` | Required, ≥ 32 bytes (`openssl rand -base64 32`). |
| `SIGNUP_MODE` | `invite` (default) / `closed` / `open`; with `invite` you need `INVITE_CODE` (≥ 24 characters). |
| `LLM_PROVIDER`, `LLM_MODEL`, `OPENCODE_API_KEY` | Pi SDK provider used by the agents. |
| `GOOGLE_BOOKS_API_KEY` | Metadata for the Books plugin. |
| `SECRETS_KEY` | Server key for **instance secrets** (ticket 208): 32 bytes in hex (`openssl rand -hex 32`) or base64. Optional: without it the server starts, but writing or reading a secret returns a clear error. **If you lose or change it, already-written secrets become unreadable** (they must be reloaded by hand by the owner): back it up together with `.env`, not just the DB. |
| `SANDBOX_URL`, `SANDBOX_TOKEN` | The agents' workshop. `SANDBOX_TOKEN` is a shared HMAC secret, not a plaintext token. |
| `SANDBOX_MODE`, `SANDBOX_BASH`, `WORKSPACES_HOST_DIR` | `single`/`agent`, global `bash` switch, **host** path of the workspaces (the supervisor needs it to mount them). |
| `MAX_CONCURRENT_TURNS` | Cap on concurrent turns; beyond it the turn starts failed with `PROVIDER_BUSY` in chat. |
| `AGY_BIN` | Path to the Antigravity CLI for the `agent: "agy"` slave (default `agy` in `PATH`). It also needs the Antigravity subscription login on the server; details in [docs/spec/11-slaves.md](docs/spec/11-slaves.md). |
| `YT_DLP_BIN` | Path to the `yt-dlp` binary used by the Media plugin's `video` agent for channel catalogues and subtitles (default `yt-dlp` in `PATH`). See [yt-dlp (Media plugin)](#yt-dlp-media-plugin). |
| `AUTOMATION`, `AUTOMATION_AGENTS`, `AUTOMATION_REQUESTS_PER_HOUR` | Local port for cron jobs and scripts (`POST /api/v1/agents/…/messages`). Default `off`: routes answer `404`. `on` = "I trust every process of this OS user". See [docs/automation.md](docs/automation.md). |

If `SANDBOX_URL`/`SANDBOX_TOKEN` are missing (or `SANDBOX_BASH=off`), no agent has `bash`:
`read`/`write` keep working.

### yt-dlp (Media plugin)

The Media plugin's `video` agent uses `yt-dlp` **only** for public data: resolving the
followed channels, reading the light catalogue (id + title) and downloading **subtitles only**
(`it`/`en`, no audio/video, no `ffmpeg`). No session, no cookies. It must be installed on the
server machine (same host as the FuegoLAB process, not in the sandbox):

```bash
uv tool install yt-dlp          # or: pipx install yt-dlp / py -m pip install yt-dlp
yt-dlp --version
```

If it is not in `PATH`, point to it with `YT_DLP_BIN`. Update it when YouTube changes the
extractor (download error): `uv tool upgrade yt-dlp` (or `pipx upgrade yt-dlp`). The plugin
serialises calls and waits ~3 s between them (anti-ban); on 429/gating it answers
`rate_limited` and the agent stops. Development and tests do not require it: the suite uses
a fake `yt-dlp`.

### YouTube Music (`ytm`) and session (Media plugin)

The Media plugin's `ytm` wrapper runs the CLI **vendored and pinned** in
`plugins/media/server/ytm/` (a copy of `ytm.py` + `ytmlib/` from the `youtube-music` skill;
pin and hash in `plugins/media/server/ytm/PIN.json`). The only override is `DATA_DIR` in
`ytmlib/config.py` (`YTM_DATA_DIR`); pacing is untouched. The skill must not be installed on
the server: everything runs on the FuegoLAB machine, not in the sandbox.

Requirements on the server machine (same host as the FuegoLAB process):

```bash
python --version        # >= 3.11
uv --version            # https://docs.astral.sh/uv/  (or: pipx install uv)
```

`uv` runs `plugins/media/server/ytm/ytm.py` with the dependencies declared at the top
(PEP 723: `ytmusicapi>=1.12`, `websocket-client>=1.7`) in an ephemeral environment, with no
global Python installs. If `uv` is not in `PATH`, point to it with `YTM_UV_BIN`. The video
side also needs `yt-dlp` (section above). **Updating**: replace the files in
`plugins/media/server/ytm/` with a new version of the skill, regenerate `PIN.json` and rerun
the tests; pacing in `ytmlib/config.py` is not touched.

**Session (instance secret).** Requires `SECRETS_KEY` (see above). The **owner** loads the
session from their own PC with the Google login in the real page (Chromium/Chrome/Edge with a
temporary profile; if Playwright lacks the browser: `bunx playwright install chromium`):

```bash
bun run ytm-login -- --instance "I miei media"     # name or id of the instance; also accepts --url, --token
bun run ytm-login -- --instance <id> --manual --file headers.txt   # fallback without a browser
```

The script opens `accounts.google.com/ServiceLogin?...&continue=https://music.youtube.com/`,
and when the page returns to `music.youtube.com` it reads the cookie jar keeping **only** the
`youtube.com`/`music.youtube.com` domains (never `.google.com`), probes `ytcfg`, computes
`authorization: SAPISIDHASH …`, closes the browser, deletes the temporary profile and
`PUT /api/v1/instances/:id/secrets/session`. It never prints cookies, headers or the secret
value. If Google shows the "browser not secure" warning (login inside an automated browser),
use the `--manual` fallback. The `--manual` fallback accepts the header block (`cookie`,
`authorization`, `x-goog-authuser`, `origin`) or a cURL copied from DevTools and recomputes
`SAPISIDHASH`.

On the server the wrapper materialises `browser.json` from the secret in
`<DATA_DIR>/private/media/<instanceId>/` (0600 permissions, **outside the workspace**) and
runs the CLI with `YTM_DATA_DIR` pointing there: the file and the folder never appear in
logs, errors or responses. Calls to `ytm` are **serialised** (single queue, no parallel
process), have a timeout and map exit codes to typed errors: `0` ok, `1` dead session (stops
and points back to `ytm-login`, no retry), `2` usage error, `3` rate limit/gating. The CLI's
`auth` command is not exposed to tools.

The plugin's **Session** panel (owner only): `GET /api/media/ytm/status` runs `ytm doctor`
and shows status (alive/dead/unset), capture date and the command to copy to renew it; the
secret value never goes back to the client. In a shared instance the session belongs to the
owner: members use it read-only and writes go to the owner's YouTube Music account.

### Commands

| Command | What it does |
| --- | --- |
| `bun run dev:server` / `dev:web` | Hono backend in watch mode / Vite with `/api` proxy. |
| `bun run build:web` | Build the PWA into `web/dist`. |
| `bun run typecheck` | `tsc --noEmit` on `shared`, `server`, `web`, `cli`. |
| `bun test` | Full offline suite (core, plugins, web, cli, scripts). |
| `bun run plugins:gen` | Regenerate the two plugin registries from `plugins/*`. |
| `bun run gate:fourth-app` | Proves on a temporary copy of the repo that a fourth app does not touch the Core. |
| `bun run gate:instance` | Proves a new plugin declares its default instance and uses `instanceId` without touching the Core. |
| `bun run db:generate` | `drizzle-kit generate` for the **Core** chain. |
| `bun run db:migrate` | Backup (if needed) + Core migrations, then plugins. |
| `bun run smoke` / `test:contract` | Runs against the real Pi SDK (network + API key). |
| `bun run reset:workspace <userId> <agentId>` | Wipes `lib/ bin/ node_modules/ .cache` of a workspace, leaving notes and output alone. |

---

## Tests, smoke and E2E

- **`bun test`** — offline, no network, no keys: temporary SQLite DBs, `FakeAgentSession`,
  Google Books fixtures. It includes the **golden SSE transcripts**
  (`server/src/core/__tests__/fixtures/golden/`, regenerable with
  `GOLDEN_UPDATE=1 bun test src/core/__tests__/goldenTranscript.test.ts` from `server/`), the
  property-based test on the SSE reducer, chaos/backpressure tests, the **plugin boundary**
  tests (import graph + scoped db) and the alignment of the generated registries
  (`scripts/__tests__/genPluginRegistry.test.ts`). It includes the end-to-end scenario for
  **background slaves** (pi + fake `agy`, no network):
  `bun test server/src/core/slaves/__tests__/e2e.test.ts` (see
  [docs/spec/11-slaves.md](docs/spec/11-slaves.md)), and the **sharing** end-to-end scenario
  (two members on the same trip: instance, chat with author, HITL proposed by A and confirmed
  by B, 404/403 isolation, member leaving):
  `bun test server/src/core/instances/__tests__/sharingE2E.test.ts`. It also includes the
  **notifications** end-to-end scenario (mention, presence, artifact, HITL, member, pruning,
  preferences, Web Push with a fake sender):
  `bun test server/src/core/notifications/__tests__/notificationsE2E.test.ts`
  (see [docs/spec/12-notifiche.md](docs/spec/12-notifiche.md)).
- **`bun run test:contract`** — talks to the real `@earendil-works/pi-coding-agent` and checks
  the session host assumptions (exact active tools, end of turn on `agent_settled`,
  `getContextUsage().tokens`, `abort()` that resolves, compaction). Without an API key it
  exits 0 with `skipped`: do not put it in CI without secrets.
- **`bun run smoke`** — isolated copy of `~/.pi/agent` (or `AGENT_DIR`) and one real turn.
- **`scripts/e2e.sh`** — `curl` flow against `BASE_URL`: signup/login → chat → `turn_end` →
  `pending_actions` → confirm → `GET /api/books`. Without keys you can run the fake first:
  `bun run server/scripts/e2e-fake-server.ts`.
- **`scripts/e2e-sharing.sh`** — `curl` flow for **sharing** against `BASE_URL`: three
  registered users (A, B, C), A creates "Cracovia con Marco" from the Trips app, adds B,
  shared chat with bubbles and authors, A asks for a stop → the Planner proposes → **B
  confirms** (`proposed by A · confirmed by B`), B is not an admin (403), C sees nothing
  (404), A removes B and for B the instance, chat, days, stops and files disappear. Without
  keys, run the fake first: `bun run server/scripts/e2e-sharing-fake-server.ts`.
- **`bun run gate:fourth-app`** — the most important test for extensibility: materialises the
  `notes` plugin from `scripts/fixtures/fourth-app/`, regenerates the registries and demands
  that `typecheck` and `bun test` pass with **zero** changes under `server/src/core/` and
  `web/src/core/` (apart from the two generated files).
- **`bun run gate:instance`** — the gate of the **instance model**: materialises the `journal`
  plugin from `scripts/fixtures/gate-instance/` (declares `defaultInstanceName` in manifest
  and server, uses `instanceId`), regenerates the registries, runs `typecheck`, exercises the
  runtime check (the default instance is created on first use, A and B share the same diary,
  C receives 404) and demands **zero** changes under `server/src/core/` and `web/src/core/`
  (apart from the generated registries). The model is described in
  [docs/spec/08-plugins.md](docs/spec/08-plugins.md) §"Instances, members and `instanceId`".

---

## Background slaves (delegation between agents)

A **master** agent can spawn **background slaves** and be woken up when they finish: it is the
`slaves` protocol (Herdr) implemented as a Core service (`server/src/core/slaves/**`),
generic and reusable. A plugin only declares *who* may delegate with
`policy: { slaveTools: true }`; without the flag the master tools do not exist in the session.

- **Master tools** — `slave_spawn(name, brief, agent?, effort?)`, `slave_check()`
  (drains the mailbox), `slave_wait(name?, all?, timeout_ms?)` (blocks once, not a loop),
  `slave_show(name)`, `slave_answer(name, text)`, `slave_release(name)`.
- **Worker tools** (only in the pi slave session) — `slave_done(outcome, body)`,
  `slave_progress(message)`, `slave_note(text)`, `slave_ask(question, options?)`.
- **Two slave agents** — `"pi"` (default): an isolated in-memory Pi session that inherits the
  master (same plugin tools, workspace, policy, `effort` = `thinkingLevel`, default `low`),
  without the master's slave tools (no recursion), plus the worker tools;
  `"agy"`: a one-shot process of the Antigravity CLI (`agy --dangerously-skip-permissions
  --effort <e> -p …`) in the workspace, with no tool protocol.
- **Files in the workspace** — the Core writes the brief to `slaves/<runId>.brief.md`; the
  report (the result channel) is `slaves/<runId>.md` and the Core writes it from the `body` of
  `slave_done` (or from agy's output) if the slave did not. For agy the outcome is read from
  the last line `REPORT: succeeded|failed - <summary>`.
- **Wake-up** — `slave_done` and `slave_ask` queue a message in chat and close the wait in
  `agent_waits`; if the chat is busy the message stays durable in `chat_queue` and resumes
  when the finished turn drains. `slave_progress` and `slave_note` stay in the mailbox without
  waking anyone.
- **Limits** — at most **4** parallel slaves per master (pi and agy together; the fifth is
  refused with a clear error), report cap **50 KB** (truncated with a note), no recursion,
  agy timeout 10 minutes.
- **`agy` on the server** — prerequisites: Antigravity CLI installed (`agy` in `PATH` or
  `AGY_BIN`) and login with the **Antigravity subscription**. The agy slave consumes the
  subscription, not FuegoLAB's provider tokens (no `[model]` line); if it is missing or fails
  to start, `slave_spawn` fails with a clear error. Tests use a fake `agy` with no network.

Full protocol, limits, prerequisites and end-to-end proof (scenarios 1–6 in
`server/src/core/slaves/__tests__/e2e.test.ts`): [docs/spec/11-slaves.md](docs/spec/11-slaves.md).

---

## Notifications: inbox, presence, Web Push

One notice per person, with memory (read/unread), generated by a fact that concerns them: a
**mention** in chat, an **artifact** saved by the agent, an **HITL proposal** from the agent,
being **added to or removed from** an instance. It is a **Core** service
(`server/src/core/notifications/**`, `presence/**`, `push/**`): no plugin owns it; plugins call
it with `notify()`.

- **Where you see it** — in the launcher's **notification popup** (current day only, one
  notification per page; clicking marks it read and opens the target), in the **dots** with
  the unread count (rail, instances, chat) and as **Web Push**; the four per-type toggles and
  the push switch live in the settings.
- **Not generated** for what the person **is looking at**: the client sends a presence
  heartbeat (`POST /api/presence`, 45 s TTL) and the notification for that chat/artifact/
  instance is not created; nor for a type switched off in the preferences (no row, no push).
- **Today's inbox** — `GET /api/notifications` returns your own for today with `unreadCount`
  and **prunes** everything from yesterday (read or not): there is no history beyond the day.
  The derived inbox `GET /api/inbox` (pending HITL + routine runs) stays for the popup that
  pairs the HITL card with its notification.
- **Web Push** — per-device subscriptions (`/api/push/subscriptions`), VAPID keys in `.env`
  (without them push is off and the inbox still works), service worker
  `web/public/push-sw.js`.
- **End-to-end proof** (scenarios 1–8: mention, presence, artifact, HITL, member, pruning,
  preferences, Web Push with a fake sender, no network and no LLM keys):
  `bun test server/src/core/notifications/__tests__/notificationsE2E.test.ts`.

Routes, model, presence suppression matrix and limits:
[docs/spec/12-notifiche.md](docs/spec/12-notifiche.md).

## Briefing: the morning briefing

The **Briefing** app (`briefing`) is the morning briefing: a single agent, the **Curator**,
reads the new items of the sources (RSS/Atom and YouTube channels, two tiers: `important` and
`normal`) and writes **today's briefing** as an **artifact** — `briefings/YYYY-MM-DD.md` in the
instance workspace — visible in the **Artifacts** surface (the Core's third panel) and
rendered by the shared rich engine: markdown, OpenUI widgets, mermaid, sanitised HTML, YouTube
embeds, link previews.

- **Sources and fetch** — `plugins/briefing/` with two tables (`briefing_sources`,
  `briefing_items`): the fetch job is deterministic (conditional GET with ETag, window from
  the last successful fetch, 24–48 h; a second fetch does not duplicate). Sources are added
  from the **Sources** panel (with discovery: paste the site or channel URL) or in chat with
  the Curator.
- **06:00 routine** — when the instance is created the Core creates its default routine
  (`curator`, `0 6 * * *`, `Europe/Rome`): `beforeRun` = fetch, then the Curator writes the
  briefing. The same by hand: "fammi il briefing di oggi" in chat or "Genera adesso" in the
  panel.
- **Artifacts as documents** — the Curator writes it with `write` and registers it with
  `save_artifact` (a Core tool): an artifact is a workspace document, the file is the truth;
  same path = same artifact (updates, does not duplicate). The **notification** in the inbox
  (`type: artifact`) arrives only on first creation and only if you are not looking (presence
  heartbeat); an update is silent. Even on an empty day the file exists and says
  "Niente di rilevante oggi".
- **The Curator's skill** — `skills/briefing/` in the workspace (seeded by the plugin,
  read-only): `SKILL.md` with the procedure and the references (`fonti`, `redazione`,
  `approfondimenti`), progressively disclosed; the prompt stays short.
- **Offline E2E** (no network, no LLM keys):

  ```bash
  bun test plugins/briefing/server/__tests__/briefingE2E.test.ts        # scenarios 1–6
  bun test web/src/core/markdown/__tests__/briefingRichRender.test.tsx  # the document in the renderer
  ```

Details and contract (document-artifacts, `save_artifact`, renderer, skill):
[docs/spec/08-plugins.md](docs/spec/08-plugins.md) §"Case study: the Briefing plugin".

---

## Studio: lessons as artifacts

The **Studio** app (`studio`) is the **minimal plugin** (ticket 205): a single agent, the
**Teacher**, and its skill — **zero tables, zero routes, zero panel**
(`plugins/studio/`: `capabilities` with reserved prefixes only, no migration,
`createTools: () => []`). Sources live in `inbox/` in the instance workspace, lessons are Core
**artifacts** in `studio/<subject>/NN-slug.md` and are read in the **Artifacts** surface
(grouped by folder, filterable by tag and status, sorted by date or `order`). The default
instance is created with the name **"Studio"** (`inst-studio-<userId>`).

- **Uploading a source** — files arrive in **`inbox/`** through the Files panel (upload to
  `POST /api/workspace/upload?appId=studio&agentId=insegnante&instanceId=…`): the Teacher has
  the shell (`toolbox.sandbox: true`), so the server accepts **any format** (up to 20 MB) and
  the agent works with it. Text, markdown and code are read with `read`; **PDFs, Excel,
  Word, CSV and other common documents** are extracted to text automatically by the same
  `read` (`pdftotext -layout inbox/reti.pdf out/reti.txt` or `pypdf` remain available through
  `bash` for heavier conversions), and conversions stay in `out/`/`notes/`. `inbox/`
  belongs to the user: it is read, not written.
- **The Teacher and its skills** — the prompt is short and names two skills, both
  **progressively disclosed** (in the prompt only name, description and path; the body is read
  with `read` when needed):
  - `studio`, from the plugin (`skillSeeds` → `<workspace>/skills/studio/SKILL.md` + references
    `fonti`, `lezione`, `esempi`): the Teacher's craft — sources and `fonti.md`, PDFs via
    `bash`, lesson structure (callouts, tables, mermaid, formulas, widgets), draft or
    published;
  - `artefatti`, **shared** (the Core seeds it once per server in
    `<DATA>/workspaces/_shared/skills/artefatti/`, visible to every instance): the artifact
    convention — one folder per goal, the ordering prefix in the name, frontmatter and
    `save_artifact`.
- **The artifact convention** — one folder per **subject** (`studio/reti/`, `studio/python/`)
  and lessons `NN-slug.md` with `order` matching the prefix. The **frontmatter** at the top of
  the file is the truth of the properties: `title`, `date` (`YYYY-MM-DD`), `tags` (e.g.
  `[reti, protocolli]`), `status` (`bozza` by default, becomes `pubblicata` when the person
  asks in chat) and `order`. The Teacher writes the file with `write` and registers it with
  `save_artifact({ path })` (Core tool): same path = same artifact (updates, not duplicates).
  `studio/<subject>/fonti.md` is the source index (name, type, what was drawn from it, read
  yes/no): a service file, **not** an artifact. It writes only in `notes/`, `scripts/`, `out/`,
  `studio/`; `inbox/` and `skills/` are read-only.
- **Selection → "ask the agent"** — in a lesson you select a passage: the surface offers
  "Spiega" / "Chiedi all'agente" and leaves in the chat composer the message pre-filled by
  `composeArtifactQuestion` (ticket 203) — the quote as a block, the instruction,
  `Artefatto: <titolo> — <path>` and `Sezione: <nearest heading>`. The draft can be edited and
  sent by hand; the Teacher answers about that passage.
- **Code-teacher corpus** — `bun run --cwd plugins/studio seed -- [--instance <id>]` imports
  once `data/lessons/**/*.md` as artifacts in `studio/<section>/` with derived frontmatter
  (`title` from the first H1, `date` from mtime, `tags` from the section, `order` from the
  prefix, `status: pubblicata`) and copies images alongside; the markdown (callouts, tables,
  mermaid, formulas) is left as is. Details and mapping: [plugins/studio/README.md](plugins/studio/README.md).
- **Offline E2E** (no network, no LLM keys, fake agent with the real tools and a fake
  `pdftotext` behind a fake sandbox):

  ```bash
  bun test plugins/studio/server/__tests__/studioE2E.test.ts        # scenarios 1–6: sources → lesson → artifact → selection → chat
  bun test plugins/studio/web/__tests__/studioLibrary.test.ts       # grouping, filters, order from the surface
  bun test plugins/studio/web/__tests__/studioRichRender.test.tsx   # the imported corpus rendered: callouts, tables, mermaid, formula
  ```

Details and contract (minimal plugin, seeded skill, artifacts with frontmatter, reading shared
skills): [docs/spec/08-plugins.md](docs/spec/08-plugins.md) §"Case study: the Studio plugin".

---

## Fitness: two agents, two panels and the food catalogue

The **Fitness** app (`fitness`, `plugins/fitness/`) has two agents on the team — **Gym Coach**
(`gym-coach`) and **Dietitian** (`dietitian`) — each with **its own panel**: `Palestra`
(Training · History · Metrics · Body) and `Nutrizione` (Today · Plan · Recipes · Body), with a
shared **Body** view. The data (profile, check-ins, schedules, plans, meals) belong to the
instance: "Palestra" is a **personal** instance (see `docs/spec/03-fitness.md`).

**Food catalogue** (`foods`) loads **by itself** on the first useful request from an instance
without base foods — `ensureFoodCatalogue` tries the **CREA eTCA 2019** (900 Italian foods,
downloaded from the Kaggle mirror, 30 s timeout) and, if the network is missing or the
download fails, seeds the committed **USDA FoodData Central** base (65 CC0 entries). It is
idempotent: a second start does not re-import. **Packaged** foods are resolved by **barcode**
through Open Food Facts (the row enters `foods` only if the macros are consistent:
`kcal ≈ 4·P + 4·C + 9·G`, deviation ≤ 25%); **custom** foods live per instance.
Attribution in the UI (Nutrition panel): CREA eTCA 2019 · USDA · Open Food Facts (ODbL).

Re-import by hand (optional):

```bash
bun run --cwd plugins/fitness/server seed:base   # USDA base (65, CC0)
bun run --cwd plugins/fitness/server seed:crea   # CREA (900) from the Kaggle mirror
```

**CREA licence**: CREA data may be used with source attribution but **must not** be committed
to the repo — that is why they come from a script/download and not as a dump (see
`docs/research/food-data.md`).

---

## Media: YouTube Music and video, two agents and two panels

The **Media** app (`media`, `plugins/media/`) is the **single engine** with **two agents** in
the same instance ("I miei media", `inst-media-<userId>`): instance data — catalogue by
`videoId`, collections, followed channels — and every change to the YouTube Music account is a
**proposal** to confirm, never a direct write. Everything runs **on the server**: the plugin
calls the CLIs on the FuegoLAB machine, not in the sandbox.

- **`musica`** (YouTube Music, with the instance session) — reads (`media_search`,
  `media_get_library`, `media_get_history`, `media_list_collections`,
  `media_get_collection`) and proposes (`media_propose_collection`: create / update / add /
  remove / delete a collection, including linking an existing playlist;
  `media_propose_like`: like / unlike). The HITL card shows the **titles**; on confirm the
  handler calls `ytm` and updates collection and catalogue; on cancel it touches nothing. It
  has no files and no commands: everything it can do goes through its tools.
- **`video`** (all public, **without** a session) — followed channels (`media_list_channels`,
  `media_add_channel` from URL or `@handle`, `media_remove_channel`), `media_channel_videos`
  (id + title, they enter the catalogue as `kind: video`), `media_transcribe` (subtitles
  `it`/`en` only with `yt-dlp`, never audio/video; the clean markdown lands in
  `out/transcripts/<videoId>.md`, the summary is done in chat by reading the file) and
  `media_propose_music` (when the transcript names an artist, a proposal with `origin: video`
  that `musica` picks up). It has the workspace (reads the transcript, saves summaries as
  **artifacts** with `write` + `save_artifact`), not the shell.
- **The panel follows the active agent** — the rail switches from **Musica** (collections with
  tracks, queue of pending proposals, **Session** tab with status and the command to renew it)
  to **Video** (followed channels: enable/disable, add, remove; catalogue videos with
  "transcribed" yes/no). Long summaries are artifacts: they are read in the **Artifacts**
  surface like the others.
- **Installation on the server machine** (same host as the FuegoLAB process, not in the
  sandbox): `python` ≥ 3.11 and `uv` for the vendored `ytm` CLI (`uv run` with PEP 723
  dependencies: `ytmusicapi`, `websocket-client`) and `yt-dlp` for the video side — sections
  [YouTube Music (`ytm`) and session](#youtube-music-ytm-and-session-media-plugin) and
  [yt-dlp](#yt-dlp-media-plugin) above. If `uv`/`yt-dlp` are not in `PATH`: `YTM_UV_BIN`,
  `YT_DLP_BIN`.
- **The session belongs to the instance** (`SECRETS_KEY` required): the **owner** loads it from
  their own PC with `bun run ytm-login -- --instance "I miei media"` (Google login in a real
  browser, or `--manual --file headers.txt`); the `session` secret never goes back to the
  client. In a shared instance the members use the same session (writes go to the owner's
  account) and only the owner sees the status. Dead session → the tool answers "dead session"
  and stops (no retry), the panel shows a warning and points to `ytm-login`. Calls to `ytm`
  are **serialised** (single queue, no parallel process) and codes `0/1/2/3` become typed
  errors; the `auth` command is not exposed to tools.
- **Offline E2E** (no network, no LLM keys, the fake CLIs `ytm` and `yt-dlp`, the fake agents
  with the **real tools** and the real Core routes):

  ```bash
  bun test plugins/media/server/__tests__/mediaE2E.test.ts      # scenarios 1–5, 7 and 8
  bun test plugins/media/web/__tests__/mediaRailPanels.test.tsx # scenario 6: the rail changes agent → the panel changes
  ```

Details and contract (panel per agent, the Media plugin, the CLI wrapper):
[docs/spec/08-plugins.md](docs/spec/08-plugins.md) §"The panel per agent" and §"Case study:
the Media plugin".

---

## Contracts (minimal version)

There are two and a half clients (the installed PWA, the `fuego` CLI, the web) and they do not
update together: that is why the shared vocabulary has a version number, `PROTOCOL_VERSION` in
`shared/src/version.ts`, which every request declares in `X-Client-Version`.

> **A feature that changes the protocol bumps `PROTOCOL_VERSION` and the table; one that does
> not change it touches nothing.**

In practice: a new SSE event or a new **optional** field are additive (an old client ignores
them, and the test proves it); removing or renaming a field requires a new route or a
`-v(N+1)`. The server **counts and logs** clients below `MIN_SUPPORTED_CLIENT` —
`GET /api/metrics` → `clients.byVersion` — and does not refuse them: the threshold is raised by
looking at that number.

The whole rule, the three tests that make it executable and the PWA behaviour ("new version
available" notice, which **waits** for an in-progress turn) are in
`docs/spec/10-contratti.md`.

---

## Adding an agent (the plugin mechanism)

### The idea in five lines

An app is an **npm package** inside `plugins/<id>/` with two entrypoints, `./server` and
`./web`. The plugin declares agents, tables, routes and (if it wants) the content of the side
panel; the Core renders the frame — single bar, chat, draggable panel, full screen, mobile bar,
tablet, phone, theme — **once, for all apps**.

Adding an agent is therefore not "rewriting a UI": it is declaring a
`BackendAgentDefinition` and an entry in the web manifest. Adding an **app** is declaring a
whole plugin.

### How the Core discovers plugins (static discovery)

There is no runtime discovery. `scripts/gen-plugin-registry.ts` reads `plugins/*/package.json`
and writes **two committed files**:

| Generated file | Export | Used by |
| --- | --- | --- |
| `server/src/core/registry/generated.ts` | `backendPluginSources` | `createCore` (mounts routes, agents, migrations) |
| `web/src/apps/generated.ts` | `discoveredFrontendApps` | launcher, routes, theme, header |

Launchers, navigation, themes and chat are built from those lists. The Core **does not contain
a list of apps**: `backendApps`, `frontendApps`, routes and themes are derived from the
registries. The files are deterministic (sorted by folder) and a test fails if someone edits
them by hand or forgets `bun run plugins:gen`.

Discovery is static on purpose: no runtime `import()`, Vite tree-shaking intact, `bun --watch`
keeps working, configuration errors **at startup** instead of on the first request.

### Naming convention (trap number one)

The generator derives export names from the **folder name**:

| Folder | Declaration (server) | Factory (server) | Manifest (web) |
| --- | --- | --- | --- |
| `plugins/notes` | `notesBackendApp` | `createNotesBackendApp` | `default` from `<pkg>/web` |
| `plugins/fitness-tools` | `fitnessToolsBackendApp` | `createFitnessToolsBackendApp` | `default` |

Rule: camelCase of the folder + `BackendApp` suffix; the factory is `create` + PascalCase of
the folder + `BackendApp`. If the name does not match, the generated file does not compile —
and that is the fastest way to notice.

### File checklist

```
plugins/<id>/
├── package.json          # exports "./server" and "./web"  (required)
├── capabilities.ts        # the boundary: table and route prefixes  (required)
├── server/
│   ├── index.ts           # declaration + factory  (required)
│   ├── schema.ts          # Drizzle tables (if needed)
│   ├── drizzle/0000_*.sql # migration of the plugin only (if it has tables)
│   ├── prompt.ts          # system prompt
│   ├── tools.ts           # agent's custom tools
│   ├── <domain>Service.ts # pure logic, reused by tools + routes + CLI
│   ├── hitlHandlers.ts    # Propose & Commit (if the agent writes)
│   └── routes/            # domain REST routes
└── web/
    ├── index.ts           # `export { <id>Manifest as default } from "./manifest"`
    ├── manifest.ts        # definePlugin({...}) + icon + lazy RootComponent
    ├── <Id>App.tsx        # RootComponent (usually ~50 lines with AppWorkspace)
    ├── components/        # panel views
    └── hitl/              # renderers for the HITL cards
```

Take `scripts/fixtures/fourth-app/plugins/notes/` as the complete minimal model (the same one
the gate uses) and `plugins/books/` as the "done well" model.

---

### Step 1 — the boundary: `capabilities.ts`

```ts
import type { PluginCapabilities } from "@fuegolab/shared/plugin";

export const notesCapabilities: PluginCapabilities = {
  tablePrefix: "notes_",        // all plugin tables start with this
  routePrefix: "/notes",        // all routes live under /api/notes
  // crossReadDeps: ["fitness"], // optional: declared read-only bridge
};
```

This file imports neither React nor DB and is **imported by both sides**: it is the one thing
server and web must share to agree.

Prefixes are `startsWith` and accept a list, because legacy plugins are not renamed (`fitness`
declares `["fitness_", "body_", "exercise", "workout", "food", …]` and `["/fitness", "/gym",
"/diet"]`). The **first** `routePrefix` must equal `/<id>`.

### Step 2 — `package.json`

```json
{
  "name": "@fuegolab/plugin-notes",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": { "./web": "./web/index.ts", "./server": "./server/index.ts" },
  "dependencies": {
    "@fuegolab/shared": "workspace:*",
    "drizzle-orm": "0.45.4",
    "hono": "5.0.0",
    "lucide-react": "^0.480.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "typebox": "1.4.8"
  },
  "devDependencies": {
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "@types/bun": "1.4.5",
    "typescript": "7.0.2"
  }
}
```

Without `exports["./server"]` or `exports["./web"]` the generator stops with an explicit error.
The dependencies the plugin really uses must be declared here (not "borrowed" from the Core):
that is what makes the package self-contained.

### Step 3 — the server: declaration + factory

A server plugin exports **two things**:

1. the **declaration** (`notesBackendApp`): `defineBackendApp({...})` built **without** a
   database. It validates the boundary and plans migrations before any request can arrive.
2. the **factory** (`createNotesBackendApp({ db })`): builds the live instance with the
   plugin's **scoped db**, which the Core passes after opening the connection.

```ts
// plugins/notes/server/index.ts
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb, type CoreDb } from "@core/db/client";
import {
  defineBackendApp,
  type RegisteredBackendApp,
} from "@core/registry/defineBackendApp";
import { notesCapabilities } from "../capabilities";
import { notesEntries, notesSchema } from "./schema";

const SCRIBE_PROMPT = `Sei lo Scriba: tieni le note dell'utente in ordine.
Leggi le note con list_notes e proponi nuovi appunti solo quando servono davvero.
Rispondi in italiano, conciso.`;

export function createNotesBackendApp(
  options: { db?: CoreDb } = {},
): RegisteredBackendApp {
  // `options.db` is the scoped db: outside the declared tables it is an error.
  // The fallback to the global db is only for tests and the CLI, where there is no Core.
  const database = options.db ?? defaultDb;

  return defineBackendApp({
    id: "notes",
    capabilities: notesCapabilities,
    schema: notesSchema,
    migrationsDir: path.resolve(import.meta.dir, "drizzle"),
    agents: {
      scribe: {
        id: "scribe",                     // must match the key
        name: "Scriba",                   // shown in the agent selector
        systemPrompt: SCRIBE_PROMPT,
        thinkingLevel: "low",
        toolLabels: { list_notes: "Leggo le tue note..." },
        createTools: (ctx) => [
          {
            name: "list_notes",
            label: "Leggo le tue note...",
            description: "Elenca le note dell'utente, dalla più recente",
            parameters: Type.Object({}),
            async execute() {
              const rows = database
                .select()
                .from(notesEntries)
                .where(eq(notesEntries.userId, ctx.userId)) // userId comes from the Core
                .all();
              return {
                content: [{ type: "text" as const, text: JSON.stringify(rows) }],
                details: {},
              };
            },
          },
        ],
      },
    },
    hitlHandlers: {},
    mountRoutes(router: Hono<AppEnv>) {
      // The Core mounts this sub-router under /api: the final route is GET /api/notes.
      router.get("/notes", (c) => {
        const user = c.get("user");
        return c.json(
          database
            .select()
            .from(notesEntries)
            .where(eq(notesEntries.userId, user.id))
            .all(),
        );
      });
    },
  });
}

export const notesBackendApp: RegisteredBackendApp = createNotesBackendApp();
export default notesBackendApp;
```

What `defineBackendApp` validates **immediately** (error at startup, not on the first request):

- `id` as a slug (2–24 characters) and well-formed `capabilities` prefixes;
- at least one agent, with key = `agent.id`, `name`, `systemPrompt` and `createTools`;
- every table of `schema` inside the declared `tablePrefix`es;
- HITL keys in the form `<domain>.<action>` (`book.upsert`, `diet.daily_log`);
- at mount time, **every route** inside the `routePrefix`es (the plugin mounts on a blind
  router: if a route leaves the boundary, the plugin does not attach).

What `createBackendRegistry` validates (called by `createCore`): unique ids, tables and
`routePrefix`es that do not overlap between plugins, `crossReadDeps` citing existing plugins.

#### What an agent can declare

| Field | Effect |
| --- | --- |
| `systemPrompt` | The agent's instructions. Keep them in `prompt.ts`, not inline. |
| `modelOverride`, `thinkingLevel` | Dedicated model/reasoning (`off`/`low`/`medium`/`high`). |
| `createTools(ctx)` | Custom tools. `ctx` = `{ userId, appId, agentId, chatId, turnId, assistantMessageId?, emitHitlProposed, emitDelivered? }`. |
| `toolLabels` | Human labels for tools ("Cerco nel catalogo..."): they end up in the stream steps. |
| `toolNames` (optional) | Explicit allowlist: if declared, **only** those names count (so list yours too) plus the Core tools provided by the toolbox; if not declared, all of `createTools` plus the Core tools count. |
| `toolbox` | The three independent switches below. |
| `policy` | Write boundaries: `writableDirs`, `deniedWriteDirs`, `maxWriteBytes`, `hitlToolNames`; plus `slaveTools: true` to mount the master tools of background slaves (see [docs/spec/11-slaves.md](docs/spec/11-slaves.md)). |

```ts
toolbox: {
  workspace: true,        // read/write in its workspace (note/, scripts/, out/)
  sandbox: false,         // bash in the workshop container
  skills: "readonly",     // "readwrite" | "readonly" | "off"
}
```

Everything off (default) = the agent has **only** the plugin's tools. `workspace: true` makes
the Core's Files panel appear on its own. `sandbox: true` also widens the attachable formats
(whoever has the shell can handle any file; the others have the list in
`shared/src/attachments.ts`).

The write policy is **fail-closed**: whoever is not declared writable is not, paths are
compared after `realpath` (symlinks do not fool the prefix), `write` has a per-call cap (5 MB
by default) and a refusal is an explicit `ToolPolicyViolationError`, never a silently
truncated file. The effective diagnostics are read from
`GET /api/apps/:appId/agents/:agentId/capabilities`.

### Step 4 — tables and migrations (only if needed)

```ts
// plugins/notes/server/schema.ts
import { integer, sqliteTable, text, index } from "drizzle-orm/sqlite-core";
import { user } from "@core/db/schema"; // the only import allowed from the Core schema

export const notesEntries = sqliteTable("notes_entries", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [index("idx_notes_entries_user").on(t.userId, t.updatedAt)]);

// The map is mandatory: `defineBackendApp` uses it to check the prefixes.
export const notesSchema = { notesEntries };
```

The migration lives **in the plugin**, not in the Core chain:

```sql
-- plugins/notes/server/drizzle/0000_init_notes.sql
CREATE TABLE IF NOT EXISTS `notes_entries` ( ... );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_notes_entries_user` ON `notes_entries` (`user_id`, `updated_at`);
```

and is attached with `migrationsDir: path.resolve(import.meta.dir, "drizzle")`.

How they run (both at server startup and in `bun run db:migrate`):

1. pending migrations are computed for the Core **and** the plugins;
2. if there is work and the DB is not empty, a **single** pre-migration backup is taken
   (`VACUUM INTO`); if the backup fails, nothing is applied;
3. the Core first (Drizzle migrator on `__drizzle_migrations`), then the plugins in registry
   order and file order, each in its own transaction, tracked in
   `__pos_plugin_migrations(plugin_id, filename, applied_at, baseline)`.

The **baseline** rule is computed by looking at `sqlite_master`, not at a hand-written flag: no
row for the plugin and all its tables already existing → the files are recorded without being
run (the case of legacy plugins, whose tables were born inside the Core); no existing table →
they are applied from scratch; some yes and some no → explicit error, no SQL.

⚠️ Do not let a new plugin's tables end up in the Core chain: `server/drizzle.config.ts` also
lists `../plugins/*/server/schema.ts`, so a `bun run db:generate` can emit SQL for them into
`server/drizzle/`. For a new plugin write the `.sql` in `plugins/<id>/server/drizzle/` (as the
fixture does), or add to the plugin its own `drizzle.config.ts` with `out: ./server/drizzle`.

### Step 5 — writes: HITL Propose & Commit

A tool **never writes the DB** waiting for the user's tap: the Pi session is busy and a PWA
reload would lose everything. The cycle is:

1. the tool validates and inserts a row in `pending_actions` (`status: "pending"`) with
   `proposePendingAction(...)` from `@core/hitl/propose`, then calls
   `ctx.emitHitlProposed(action)` and answers the LLM "proposal created, awaiting confirmation";
2. the turn closes cleanly, the card arrives over SSE;
3. the user confirms/dismisses via REST (`POST /api/actions/:id/confirm`): on SQLite, so nothing
   is lost;
4. the commit runs the plugin handler and saves `result_json`.

The link between tool and handler is the **key** `<domain>.<action>`, identical in all three
places:

```ts
// plugins/notes/server/hitlHandlers.ts
export function createNotesHitlHandlers(...): Record<string, HitlHandler> {
  return {
    "note.create": defineHitlHandler({
      payloadSchema: NoteCreatePayloadSchema,     // typebox: validated before commit
      computeDedupeKey: (p) => p.title.toLowerCase(), // optional, from the payload only
      async plan(payload, ctx) { /* I/O: network, temp files — outside the transaction */ },
      commit(tx, plan, ctx) { /* ONLY synchronous queries on tx. Never `async`. */ },
      afterCommit(result, plan, ctx) { /* rename, cleanup — best effort */ },
      abortPlan(plan) { /* delete the temp files */ },
    }),
  };
}
```

Three phases with typed contracts: `plan` is async and outside the transaction, `commit` is
**synchronous** inside `db.transaction` (an `async function` does not compile),
`afterCommit`/`abortPlan` do the cleanup. `ctx.emitHitlProposed` must receive the action
**only** if `proposePendingAction` did not deduplicate it.

On the web side the plugin passes its renderers to the frame:

```ts
export const noteHitlRenderers = {
  "note.create": { getHeader, CardBody, ReceiptRow },
};
```

`getHeader` decides label and tone, `CardBody` is the card's form (`draft`, `onDraftChange`,
`disabled`), `ReceiptRow` is the receipt row in chat after the commit.

### Step 6 — the web: manifest + RootComponent

```ts
// plugins/notes/web/manifest.ts
import { lazy } from "react";
import { StickyNote } from "lucide-react";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { notesCapabilities } from "../capabilities";

export const notesManifest: FrontendAppManifest = definePlugin({
  id: "notes",
  name: "Note",
  tagline: "Appunti rapidi e bozze",
  basePath: "/notes",          // must be "/" + id
  icon: StickyNote,            // lucide component
  accent: "blue",              // fuego | green | purple | red | yellow | blue
  layout: "focus",             // focus | split | tabs
  hasPanel: true,              // false => no segmented Chat | <panel>
  frame: "core",               // "core" = the Core frame, "custom" = you draw it yourself
  capabilities: notesCapabilities,
  agents: [
    {
      id: "scribe",            // must also exist in the server
      name: "Scriba",
      badgeLabel: "Note",
      description: "Tiene in ordine le note dell'utente",
      workspace: true,         // shows the Core Files panel
      attachments: "list",     // "any" only if the agent has the shell
    },
  ],
  RootComponent: lazy(() => import("./NotesApp")),
});
```

```ts
// plugins/notes/web/index.ts — the package entrypoint: the Core imports only the default
export { notesManifest as default } from "./manifest";
```

`definePlugin()` validates id/basePath/accent/layout/frame/agents and throws an error listing
**all** the problems together. `validatePluginSet` (called by `web/src/apps/registry.ts`)
rejects ids, paths, tables and routes shared between plugins, and `crossReadDeps` citing
non-existent plugins: in development it is an error, in production a `console.error` and it
continues with the valid plugins.

The `RootComponent` is usually almost all frame:

```tsx
// plugins/notes/web/NotesApp.tsx
export default function NotesApp() {
  return (
    <AppWorkspace
      manifest={notesManifest}
      hitlRenderers={noteHitlRenderers}
      onActionsCommitted={reload}                 // invalidates queries after a commit
      panel={{                                    // only if hasPanel: true
        label: "Note",
        count: notes.length,
        tabs: [{ id: "all", label: "Tutte" }, { id: "recent", label: "Recenti" }],
        activeTab,
        onSelectTab: setActiveTab,
        content: <NotesList ... />,
      }}
      overlay={<NoteDetailSheet ... />}            // sheets/dialogs above the frame
    />
  );
}
```

| Piece | Who decides |
| --- | --- |
| Single bar (title, agent badge, segmented `Chat \| <panel>`, history, theme, new) | Core |
| Chat (streaming, HITL, history) | Core, fed by the manifest's `agents` |
| Panel: dragging, 80%, threshold, `Expand`/`F`, `Esc`, tabs, close | Core |
| Two-entry mobile bar, exclusive pages < 768 px, two columns 768–1199 px | Core |
| Agent's Files and Skills panels (if `workspace`/`skills`) | Core |
| Panel content, prompt, tools, schema, HITL handlers, cards | **Plugin** |

With `frame: "custom"` the `RootComponent` ignores `AppWorkspace` and draws everything itself
(for example a dashboard with no chat). It stays responsible for responsiveness, themes and
accessibility, and loses future Core improvements: it is the exception, not the normal path.

#### Web details that get forgotten

- **Strings**: the catalogue is `web/src/core/i18n/strings.it.ts` and `t()` is typed on its
  keys. If you want to use `t("notes.appName")`, add the `notes` namespace to the catalogue
  (`shared`-style: a data file, at most two levels). If you prefer not to touch the Core, keep
  the strings in a plugin module — but no scattered strings in JSX.
- **Tailwind**: `@source "../../../../plugins"` in `web/src/core/theme/tokens.css` makes the
  plugins scanned too. Classes must be literal strings (no `` `text-${tone}` ``), otherwise
  they are not generated.
- **Imports**: `@core/...` and `@/core/...` for the Core, `@fuegolab/shared/...` for the
  contracts, package name for other workspace packages. A plugin does **not** import another
  plugin: cross data goes through `crossReadDeps` and read-only tools.
- **Routes**: call `/api/...` with `credentials: "include"`; the Core mounts your sub-router
  under `/api` and does not rewrite the paths.

### Step 7 — register the plugin

It is two manifest lines and one command; no Core file changes by hand.

```bash
# 1. the workspace dependency, as `bun add @fuegolab/plugin-notes` would do
#    (in the two package.json: server and web, "workspace:*")
bun install
# 2. the two generated registries
bun run plugins:gen
```

`plugins:gen` prints the list of plugins found and whether the registries changed. Add to the
commit **both** the plugin **and** the two generated files
(`server/src/core/registry/generated.ts`, `web/src/apps/generated.ts`), otherwise the alignment
test fails.

### Step 8 — verify

```bash
bun run typecheck        # types on shared/server/web/cli, plugins included
bun test                 # offline suite, including the plugin boundary
bun run gate:fourth-app  # proves on a copy of the repo that the Core was not touched
bun run db:migrate       # if the plugin has tables
bun run dev:server       # and `dev:web`, to look at it
```

The gate is the litmus test: it copies the repo to a temporary folder, materialises the `notes`
plugin from the fixture, runs `bun install` → `plugins:gen` → `typecheck` → `bun test` and
fails if a single file under `server/src/core/` or `web/src/core/` changed beyond the two
generated ones. If your plugin requires changes to the Core, the right question is: *is it a
missing capability of the contract (and then it must be added to the Core, for everyone) or a
shortcut?*

---

### The boundary, in practice

Declaring the capabilities is not enough: the boundary is **enforced** in three places.

1. **Static — import graph.** `server/src/core/registry/__tests__/tableBoundary.test.ts` uses
   `Bun.Transpiler.scanImports` on every file of `plugins/<id>/server/**` and fails if a plugin
   imports another plugin (instead of going through `crossReadDeps`) or imports `@core/db/schema`
   outside `schema.ts` (where it is only needed for `user.id` as the FK).
2. **Runtime — scoped db.** The Core does not pass the global `db`: it passes
   `createScopedPluginDb(db, pluginId, { tables, readTables })`, a `Proxy` on the existing
   Drizzle instance (no new ORM, no extra connection) that rejects `insert`/`update`/`delete`
   outside the declared tables — even inside `db.transaction(tx => …)` — with
   `TableBoundaryError` (`code: TABLE_BOUNDARY_VIOLATION`), and rejects reads and joins on
   tables that are not its own. `crossReadDeps` become **read-only table names**: a declared
   bridge never becomes a write permission.
3. **Registry.** Collisions of id, tables or route prefixes are startup errors, not warnings:
   two plugins writing the same table have no way of working, and the right time to know is
   before the first request.

Known, accepted residues: raw SQL (`db.run(sql\`…\`)`, `sqlite.exec`) and the HITL transactions
(owned by the Core) do not go through the guard — which is why the static layer stays
mandatory.

---

### Adding only an agent to an existing plugin

Much less work, three changes and no regeneration:

1. **Server** — an entry in the `agents` of `defineBackendApp` (key = `id`), with prompt,
   tools, `toolbox` and `policy`; new HITL handlers go in `hitlHandlers`, with keys
   `<domain>.<action>`.
2. **Web** — an entry in the manifest's `agents`, with the **same `id`** (if they do not match,
   the chat answers `400 VALIDATION` "Agente non valido"). The manifest order is what the
   selector shows; on the server the first agent of the map is the default when the client does
   not send `agentId`.
3. **Strings/name** — i18n catalogue or plugin module; the badge is only needed if there is
   more than one agent.

If the agent writes, the whole HITL cycle is needed too (tool → proposal → handler → renderer).
An agent that only reads needs none of that.

---

### Typical errors

| Symptom | Cause |
| --- | --- |
| The generated file imports a name that does not exist | The exports do not follow the `<folder>BackendApp` / `create<Folder>BackendApp` convention. |
| `Plugin non conforme: …` at startup | It lists them all: `basePath !== "/" + id`, unknown `accent`, agent without description, empty prefix. |
| `Registro plugin non conforme: tabella "x" dichiarata da "a" e da "b"` | Two plugins declare the same prefix: the boundary is exclusive. |
| The plugin does not appear in the launcher | Its `dependencies` is missing in `web/package.json`, or you did not rerun `plugins:gen`. |
| `Plugin "x": la rotta "/y" è fuori dai prefissi dichiarati` | `mountRoutes` mounts outside `routePrefix` (remember the implicit `/api` prefix). |
| `TableBoundaryError` at runtime | The service uses a table not declared in `schema`, or the global `db` instead of `options.db`. |
| `DB in stato ambiguo, alcune tabelle esistono e altre no` | Plugin migrations applied halfway, or `schema` out of sync with the DB: restore the backup and realign. |
| The Tailwind classes of my view have no style | Dynamically built class: `@source` only sees literal strings. |
| `t("notes.x")` does not compile | The key does not exist in the typed i18n catalogue: add the namespace or use a local module. |
| `bun test` fails on `genPluginRegistry` | You modified `plugins/*` without `bun run plugins:gen` (or edited the generated files by hand). |

---

## Deploy (production on `mate`)

The deployment is Docker Compose: app + workshop (`fuegolab-sandbox`) + a supervisor that
spawns one container per workspace (`agent-image`, built from the `tools` profile). The app
never has access to the Docker socket.

1. Prepare the data **before** the first `up` (otherwise Docker creates `./data` as `root:root`):

```bash
cd /srv/fuegolab
mkdir -p data/{sessions,covers,pi-home,workspaces}
chown -R "${PUID:-1000}:${PGID:-1000}" data
```

2. `.env` from `.env.example`, permissions `600`, LF line endings, with `BETTER_AUTH_SECRET`
   (`openssl rand -base64 32`), `INVITE_CODE`, `OPENCODE_API_KEY`, `GOOGLE_BOOKS_API_KEY`,
   `SANDBOX_TOKEN` (`openssl rand -hex 32`), `SECRETS_KEY` (`openssl rand -hex 32`) and
   `WORKSPACES_HOST_DIR`.

```bash
cp .env.example .env && chmod 600 .env && sed -i 's/\r$//' .env
```

3. Build and start on the mate (not a git checkout: copy the code into `/srv/fuegolab`), then expose it at **`https://lab.gabrielefuoco.dev`** through Cloudflare Tunnel (`mate`, ingress→`3000`, **no Access**: better-auth login + invite-only registration). Since 2026-12-27 `tailscale serve :8444` is gone:

```bash
docker compose build agent-image          # the agents' image ("tools" profile)
docker compose up -d --build
curl -s https://lab.gabrielefuoco.dev/api/health
```

4. Updating: bring the new code to the server (the production checkout has no remote: `tar`/`rsync`, see `docs/spec/06-deploy.md`) and `docker compose up -d --build`. Migrations (Core, then plugins)
   run synchronously at startup inside `server/src/index.ts`, with an automatic pre-migration
   backup if there is anything to lose.

5. Backup: never `cp` a hot `app.db` (WAL). By hand:
   `sqlite3 /srv/fuegolab/data/app.db ".backup /tmp/fuegolab-app.db"`. Automatically:
   `scripts/backup.sh` + `scripts/fuegolab-backup.service`/`.timer` (7 daily + 4 weekly).

Full procedure, hostname migration and restore notes: `docs/spec/06-deploy.md`.
Backup to Google Drive with `rclone`: the `backup-drive` skill.

---

## Where to look

- Technical specification by area: `docs/spec/` (`01-core-backend.md`, `08-plugins.md`,
  `09-provider.md`, `10-contratti.md`, `06-deploy.md`, `09-soglie-sqlite.md`, …).
- Working map and open tickets: `.scratch/wayfinder/map.md` + `.scratch/wayfinder/tickets/`
  (`bash .scratch/wayfinder/frontier.sh`).
- Complete minimal plugin example: `scripts/fixtures/fourth-app/plugins/notes/`.
- Example plugin with a **default instance** and `instanceId`: `scripts/fixtures/gate-instance/plugins/journal/`.
- Instance model (members, `instanceId`, default instance): `docs/spec/08-plugins.md` §"Instances, members and `instanceId`".
- Reference plugins: `plugins/books/` (HITL, routes, local covers), `plugins/fitness/`
  (two agents, many tables, numeric engines in TypeScript), `plugins/files/` (agent with
  workspace and shell, no tables).
