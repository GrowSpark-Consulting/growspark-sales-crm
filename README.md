# Grow Spark Sales & CRM

An internal Sales & CRM tool for Grow Spark Consulting, covering the
sales journey end to end: a lead comes in (manually entered, or from the
website's contact forms), gets qualified, converts into a company and a
contact, becomes a deal, moves through a pipeline, and is tracked to Won
or Lost — with tasks, calls, meetings, notes, a daily "Today" workspace,
and a dashboard along the way.

Two roles: **Admin** (everything, plus user management, the audit log, and
API keys) and **Staff** (the full sales workflow — leads, companies,
contacts, deals, activities, the dashboard, CSV export — everything except
user administration and settings).

This is a single-organisation deployment today, built with future
multi-tenancy and integration in mind (every record is organisation-scoped
from the start).

## What's built so far

| Area | Status |
| --- | --- |
| Auth, sessions, roles, user management, audit log (backend) | Done |
| Companies, Contacts | Done |
| Leads — manual entry, duplicate detection, status workflow | Done |
| Lead conversion (lead → company/contact/deal, one transaction) | Done |
| Deals, pipeline (Kanban + list), Won/Lost | Done |
| Activities (tasks/calls/meetings/notes), timelines, Today workspace | Done |
| Dashboard (KPIs, charts, All/Mine, date range) | Done |
| Website intake API, API keys, Enquiries inbox | Done |
| CSV export (Leads, Companies, Contacts, Deals) | Done |
| Docker: one-command full stack for a reviewer | Done |
| Audit log (Admin-only page: plain-words search, actor and date filters, paginate) | Done |
| Quotations (line items, GST, Draft → Sent → Accepted/Rejected/Expired, duplicate, PDF download) | Done |
| In-app notifications (bell, list, mark read; assignments, new enquiries, quotation decisions, due/overdue tasks) | Done |
| Reports (pipeline, lead sources and conversion, sales by owner, quotations, overdue tasks; date range, All/Mine, CSV) | Done |
| Settings (organisation profile, lead sources, pipeline stages, My profile + change password) | Done |
| Global search (top bar, Ctrl+K; leads, contacts, companies, deals, quotations) | Done |
| CSV import of leads and contacts (map columns, row-by-row preview, duplicate skip, errors file) | Done |
| Day 6b refinements: pickers that list options on open, company required on leads/contacts, one phone input with per-country digit limits, My Tasks "Assigned to" | Done |

Not built yet (see `docs/decisions.md` and the project state docs for the
full P0/P1/P2 breakdown): a product/service catalogue and a CGST/SGST/IGST
split for quotations (future items, D87), notification preferences and
deal-change notifications (future items, D91), PDF reports (D87), custom
fields and saved filters (D93), Excel (.xlsx) import (D95), bulk operations
on lists, a calendar view and enquiry read/unread (approved deviations, D96),
self-service password reset, and everything explicitly scoped to P1/P2 in the
roadmap.

## Stack

- **apps/web** — Next.js 16 (App Router), React 19, TypeScript, Tailwind
  CSS v4, shadcn/ui, TanStack Query, React Hook Form + Zod, `@dnd-kit/core`
  (pipeline drag-and-drop), Recharts (dashboard).
- **apps/api** — Express 5, TypeScript (ESM), Zod, pino, helmet,
  `express-rate-limit`, `@node-rs/argon2` (password hashing).
- **packages/shared** — Zod schemas, enums, and the permission map, shared
  by both apps.
- **Database** — PostgreSQL 17, Prisma 7 with the `@prisma/adapter-pg`
  driver adapter. Sessions are our own server-side opaque tokens (hashed in
  the database), not JWTs — see `docs/decisions.md` D2 for why.
- Pinned, exact dependency versions throughout (no `^`/`~` ranges) — see
  `docs/decisions.md` for the reasoning behind any non-obvious choice.

## Two ways to run this

### A — Native dev (what you'd use to actually work on the code)

Only PostgreSQL runs in Docker; both apps run directly on your machine with
hot reload.

```powershell
# 1. Install dependencies (also builds packages/shared and runs `prisma generate`)
pnpm install

# 2. Copy env files and fill in values (dev-only credentials are fine locally).
#    apps/api/.env additionally needs SEED_ADMIN_PASSWORD and SEED_STAFF_PASSWORD
#    filled in by hand — there is no default in code.
copy apps\api\.env.example apps\api\.env
copy apps\web\.env.example apps\web\.env

# 3. Start Postgres (creates crm_dev, crm_test, and crm_docker in one container)
pnpm db:up

# 4. Apply migrations and seed demo data (both idempotent — safe to re-run)
pnpm db:migrate
pnpm db:seed

# 5. Run both apps
pnpm dev
```

- Web: http://localhost:3000 — Admin: `admin@growspark.test`, Staff:
  `staff@growspark.test`, both with whatever password you put in
  `apps/api/.env`.
- API: http://localhost:4000/health, http://localhost:4000/health/db

### B — Docker, the whole stack, one command (what a reviewer would use)

Builds both apps from their own Dockerfiles and runs the complete stack —
Postgres, API, web — with **one command**, against its **own, separate
database** (`crm_docker`) that can never read, write, or reseed your native
setup's data. A fixed, documented demo login is seeded automatically, every
time the API container starts, so there is nothing else to configure.

```powershell
docker compose --profile full up --build -d
```

- Web: **http://localhost:3100**
- API: **http://localhost:4100**
- Demo login — **Admin**: `admin@growspark.test` / `dev-only-admin-password`.
  **Staff**: `staff@growspark.test` / `dev-only-staff-password`. (Same
  placeholder values as `apps/api/.env.example` — not secret, not real,
  fine to publish.)

**Different ports on purpose** (3100/4100, not 3000/4000): this profile is
designed to run *at the same time* as native dev mode (A, above) without
either one silently stealing the other's traffic. Earlier in this
project's own history that collision happened for real — Windows let both
a container's `127.0.0.1:3000` mapping and a native process's `0.0.0.0:3000`
bind at once, and quietly routed browser requests to the *native* server
instead of erroring, which looked exactly like a data-isolation bug until
it was traced back to two servers sharing a port. See `docs/decisions.md`
D80 for the full story.

Stop it with `docker compose --profile full down` (this does **not** touch
the native-dev Postgres volume or any of its databases — only the `api`/
`web` containers and their own images are affected; `crm_dev`/`crm_test`
are a separate concern entirely from `crm_docker`).

Optional extras, once the stack is up:

```powershell
# Richer fictional demo data (companies, contacts, leads, deals, activities)
docker compose --profile full exec api pnpm db:seed:sample -- --confirm

# Confirm no real .env file could ever leak into a rebuilt image
pnpm docker:check-env-leak
```

**What "full" means here, honestly**: this is a demo/reviewer convenience,
not a production deployment artefact. Both images are single-stage and keep
the whole workspace (including devDependencies) on disk — simple and
reliable to build, not optimised for image size. See `docs/decisions.md`
D77 for the tradeoff.

## Other scripts

| Script | What it does |
| --- | --- |
| `pnpm db:up` / `pnpm db:down` / `pnpm db:logs` | Manage the Postgres container (native dev only) |
| `pnpm db:migrate` | Apply migrations to `crm_dev` |
| `pnpm db:seed` | Idempotent seed: organisation, Admin + Staff, lead sources, pipeline |
| `pnpm db:seed:sample` | Richer fictional demo data (companies/contacts/leads/deals/activities) |
| `pnpm db:reset` | Safety-checked wrapper for `prisma migrate reset` (refuses non-local/non-`_dev`/`_test` targets) |
| `pnpm db:verify-fresh` | Confirms `crm_test` migrates cleanly from zero |
| `pnpm build` / `pnpm typecheck` / `pnpm lint` / `pnpm test` | The usual, across the whole workspace |
| `pnpm docker:check-env-leak` | Confirms no real `.env`-style file would be copied into a Docker image |
| `docker compose --profile full up --build -d` | The whole stack, one command, port 3100/4100 (see above) |
| `docker compose --profile full exec api pnpm db:seed:sample -- --confirm` | Optional richer demo data for the Docker stack |
| `docker compose --profile full down` | Stop the Docker stack (never touches native dev's database) |

## Project structure

```
apps/
  api/            Express 5 API (port 4000 native / 4100 in Docker)
    prisma/       schema.prisma, migrations/, seed.ts — see SCHEMA-SUMMARY.md
    src/
      modules/    one folder per feature: auth, users, leads, companies,
                  contacts, deals, pipeline, activities, workspace (Today/
                  dashboard), api-keys, intake, enquiries, audit, lead-sources
      lib/        scoped(), permissions, duplicate detection, rate limits,
                  CSV writer, session handling, database config guards
      middleware/ session, CSRF/Origin check, validation, error handling
    tests/        Vitest + Supertest against a real test database (crm_test)
  web/            Next.js App Router app (port 3000 native / 3100 in Docker)
    app/          routes, grouped under (protected) behind one auth layout
    components/   one folder per feature, plus a shared ui/ (shadcn-based)
    hooks/        one TanStack Query hook module per resource
packages/
  shared/         Zod schemas, enums, the permission map — the one source
                  of validation both apps import
docs/             decisions.md (why things are the way they are), the
                  per-day summaries, manual test scripts, PROJECT-STATE.md
                  (the detailed handover reference), STAGING.md
docker-compose.yml, apps/*/Dockerfile, .dockerignore, docker/init-db.sh
```

## Permissions

Role-based, enforced at the API — the frontend hides what a role can't do,
but every route independently checks the same permission server-side, so
there is no path where hiding a button is the actual security control.

| Capability | Admin | Staff |
| --- | --- | --- |
| Leads, Companies, Contacts, Deals, Activities — read & write | Yes | Yes |
| Convert leads, move/close deals | Yes | Yes |
| Archive / restore business records | Yes | Yes |
| Dashboard, Today, CSV export | Yes | Yes |
| Website Enquiries inbox | Yes | Yes |
| Quotations — read, write, change status, duplicate, download PDF | Yes | Yes |
| Notifications (your own only) | Yes | Yes |
| Reports — read (`reports:read`) and CSV download (`reports:export`) | Yes | Yes |
| Global search (each record type only if the role can read it) | Yes | Yes |
| CSV import — leads (`leads:write`), contacts (`contacts:write`) | Yes | Yes |
| My profile, change own password | Yes | Yes |
| Use the AI features (`ai:use`; also needs the normal permission for the record) | Yes | Yes |
| Manage users, roles, deactivate | Yes | No |
| Read the audit log | Yes | No |
| Manage settings (organisation, lead sources, pipeline stages) and API keys | Yes | No |

## AI features

Optional, off by default, and the CRM works the same without them. Plan and
decisions: `docs/decisions.md` D106–D177.

**Built so far:** the shared AI foundation and **Draft with Aira** on lead and
deal pages (D108, D114, D115, D168–D176): a side sheet (full screen on a phone)
with two modes, **New follow-up** and **Reply to customer** (paste the
customer's message; email addresses and phone numbers are removed in the
browser and again on the server, and "Aira understood" shows their intent and
a tone chip from the same AI call). A compact settings row: Email | WhatsApp,
purpose, tone and language (English, Tamil or Hindi; names, amounts and dates
kept as written; the choice is remembered). "Context used" (collapsed) lists
what the draft is based on: latest activity, last contact, deal stage,
quotation status, lead score; never contact details. The draft has three
subject suggestions, an editable body, quick edits (Shorter, More formal,
Friendlier, Add urgency, or "Change it to…"), Copy, Open in mail / Open
WhatsApp, Regenerate, Save as template (saved per user, a Templates popover
applies them), Log as activity (a note, only after you confirm the title) and a
suggested next follow-up date that becomes a task only when you click Create
task. The first "Open in mail" asks once where to open it (Gmail, Outlook, or
your computer's default mail app) and remembers it; phones go straight to the
device's mail app (D115). The CRM never sends anything: you press Send in your
own app.

**AI lead scoring** (D116–D120): a "Lead score" card on the lead page shows a
score from 0 to 100, a Hot (70+) / Warm (40–69) / Cold band, 2–4 plain
reasons, when it was scored, "Indicative, not a guarantee", and a "Rules only"
tag when AI did not contribute. Score = a rules score computed in our own code
(weights in one file, `packages/shared/src/lead-score-config.ts`, D121)
plus an AI adjustment of −15 to +15. If AI is off, busy, slow or returns
something unusable, the rules score is saved alone and the card says why.
Unqualified leads are always Cold. Staff can **Set priority** (band plus a
reason) to override the band, and Clear it. The leads list has a sortable
Score column, a score filter, checkboxes with "Score with AI" (up to 20 at a
time) and "Score unscored leads". Scoring only happens when someone clicks;
never automatically. The AI never sees the lead's name, email, phone or
location; those are also redacted from the enquiry text and activity notes it
does see.

The score card (D121–D128) shows an animated gauge with the band zones, a
one-line headline, how the score was built (rules + AI), one bar per rule, the
reasons, a recommended next action with Draft message / Log a call / Create
task buttons, "Boost this score" (what is missing and the points it adds) and a
"How is this calculated?" drawer. A ScoreBadge with a hover card appears on the
leads list, the lead header, search results and Today. The leads list has a
summary strip (donut, quick filters Hot / Needs attention / Going cold / Stale
score / Not scored, "Score N unscored leads"), and batch scoring runs in a
dialog with progress, results and Continue. Today has "Hot leads needing
attention"; Reports has "Lead quality" (bands and average score by source,
scored leads only). None of these make an extra AI call.

**Aira, the CRM assistant** (D134–D141, D147–D163): the "Ask Aira" button in
the top bar, the floating launcher at the bottom right, or Ctrl+J (Cmd+J on a
Mac) opens a side panel
that answers questions about leads, deals, the pipeline, revenue and tasks
("Which deals close this month?", "What's overdue for me?"), with chips that
open the records it found. **The AI never writes to the database.** The model
can only ask for one of nine tools: eight lookups (`search_records`,
`list_leads`, `lead_stats`, `list_deals`, `pipeline_summary`,
`revenue_summary`, `list_tasks`, `get_record`) and `propose_task`, which saves
nothing and only prepares a task card (D179). Our code checks the user's
permission for each tool, runs the existing services, and sends back at most
10 trimmed rows — never email, phone, enquiry text or a lead's notes. At most 4
tool rounds per question, then one final answer; the lookups the model asks
for in one round run in parallel, and the model is asked for its lowest
thinking level (D185). A 503 or a timeout is retried once when the question's
time budget allows; a 429 never is. If the AI fails after something was found,
our code answers with what was found, says why in plain words ("the AI service
was busy / took too long / has reached its usage limit for now"), and offers
**Try again**; empty tables and charts are never shown (D186). Each request
logs one `assistant request timing` line at info level (durations, call and
tool counts, tokens, failure class; never the question, answer or record
data). Links come only from the tools, never from the model's text.

Richer answers cost **no extra AI calls** (D178): each lookup also builds
candidate displays from its own rows — a compact table (at most 10 rows, with
"View lead" / "View deal" row links) or a small bar or line chart (theme
colours, a "Show data" table, no animation under reduced motion). The model
picks one by id in a short `<answer_meta>` trailer on the same answer, along
with 2–3 follow-up questions shown as chips; every figure in a table or chart
comes from the tool result, never from the model's text. On a lead or deal
page, **Catch me up** asks `get_record` for a fuller picture (D181): recent
activities with the start of their notes (contact details removed), open and
overdue tasks, the last call or meeting, and a deal's latest quotation. "Add a
follow-up task for tomorrow" (in English, Hindi, Tamil or a mix) returns a
task card with the due date resolved in the organisation's time zone (10:00 by
default); the person can edit the title, date and time, and only **Create
task** calls the normal `POST /api/v1/activities` with their own permissions —
"Nothing is saved until you confirm." Each answer has a quiet thumbs up/down
(D180): `POST /api/v1/ai/assistant/feedback` stores the rating, an optional
reason, the question's length and the tool names — never the question or the
answer — and admins see 7-day counts on the AI usage card (Settings → Audit
log → **AI usage** tab, `?tab=ai-usage`; D188). A microphone
button (Chrome and Edge only; hidden elsewhere) fills the question box from
speech in English, Hindi or Tamil using the browser's own recognition; the
CRM never receives audio, and nothing is sent until the person presses Send
(D182).
Nothing about the conversation is stored (closing the panel keeps it; a refresh
or "New chat" clears it). The name is one constant, `AI_ASSISTANT_NAME` in
`packages/shared/src/ai.ts` (D147); tests fail if it, or the old "Ask AI"
label, is written anywhere else in the code. The starter questions follow the
page; on a lead or deal page the panel sends only that record's type and id,
which the server checks before use (D150).

Aira has a small outline "assistant bot" mascot (head, antenna,
earpieces), `AiraMark` in `apps/web/components/ai/aira-mark.tsx`. It is
drawn to fixed shapes in currentColor (D159) and blinks when idle (D154).
While a question loads it tilts its head, widens its eyes, glances and
straightens its mouth, next to "Aira is working on it" with three fading
dots; under reduced motion only the mouth changes (D160). The launcher is a
capsule with a soft moss glow and border, the mascot in a tinted circle with a
filled antenna dot that gently "breathes", "Ask Aira", a page-aware second
line and a Ctrl J / Cmd J keycap; on phones it is just the round mark (D156,
D164). A radar of two rings plays twice after load, then every 15 seconds;
every 45 seconds it is a "beacon" instead (three rings, the capsule lifts 3px
once, the antenna dot glows). Never while the panel is open, the launcher is
hovered or focused, the tab is hidden or the welcome card shows; all values
live in `RADAR` in `aira-launcher.tsx` (D165, D166). On a first visit a
320px welcome card with a "New" pill arrives with one beacon, stays about 20
seconds (paused while hovered or focused), offers two starter questions and
never opens the panel by itself (D167). Under reduced motion none of it moves.

Aira also answers **how-to and product questions** ("how do I convert a
lead?", "what is the Reports module for?") from a built-in guide to the app
(`apps/api/src/modules/ai/assistant/product-guide.ts`, about 2,500 tokens, part
of the system prompt), so such a question costs one AI call and no lookups
(D142). A test fails if a sidebar module is added without updating the guide.
It copes with informal wording, typos and Hinglish, follows up on earlier
turns, asks one clarifying question when a request is truly ambiguous, and
declines unrelated questions politely (D145). Counts come only from the
lookups, which return exact, labelled totals per record type that match the
list pages (D143, D144).

**Turn it on (API, `apps/api/.env`):** all values are blank in
`.env.example`; fill in your own. The key stays server-side. It never
reaches the browser; with the relay (below) it lives in the web app's server
settings instead of the API's.

| Variable | Meaning |
| --- | --- |
| `AI_ENABLED` | Master switch, `true` or `false` (default `false`). |
| `AI_PROVIDER` | `gemini` (default) or `fake` (tests force this). |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | From Google AI Studio. The model id is config, never hard-coded. |
| `AI_TIMEOUT_MS` | Give up on one call after this long (default 20000). |
| `AI_USER_HOURLY_LIMIT`, `AI_ORG_DAILY_LIMIT` | Our own caps, counted from the database (defaults 30 and 400). An assistant question only starts when there is room for 5 calls. |
| `AI_ORG_MINUTE_LIMIT` | All AI calls of the organisation in any 60 seconds, every feature together (default 12). Over it: "AI is busy. Try again in a minute." (`AI_ORG_BUSY`). |
| `AI_RELAY_URL`, `AI_RELAY_SECRET` | Optional, both or neither (D198). Set them where Gemini refuses the API's region (staging on Render). The API's Gemini calls then go to the web app's `/ai-relay` route, which holds `GEMINI_API_KEY`, `GEMINI_MODEL` and the same `AI_RELAY_SECRET` in its own server settings. Leave both unset locally: calls go straight to Gemini. |

If the key or model is missing the API still starts; AI endpoints answer
`AI_DISABLED` (503) and the AI buttons stay hidden.

**Endpoints** (all under `/api/v1/ai`): `GET /status` (any signed-in user),
`POST /follow-up` (`ai:use` plus `leads:read` or `deals:read`; takes
`channel` `EMAIL` or `WHATSAPP`, `mode` `NEW` or `REPLY` with `customerMessage`,
`language` `ENGLISH|TAMIL|HINDI` (anything else is English), and an optional
`revision` for the quick edits; answers with the draft, `subjectVariants`,
`understood`, `contextItems` and `nextFollowUp`), `GET /follow-up/context`
(the panel's record line and "Context used" items; no AI call),
`GET|POST /templates` and `PATCH|DELETE /templates/:id` (the signed-in user's
own saved templates; `ai:use`; at most 50 each), `GET /recipient` (which
contact details a record has), `GET /usage`
(Admin; shown in Settings → Organisation), `POST /leads/:id/score` and
`POST /leads/score-batch` (`{ "leadIds": [...] }` up to 20, or
`{ "mode": "unscored", "limit": 5 }`; both need `ai:use` plus `leads:write`;
the batch answer lists each lead's old and new score), `GET /leads/summary`
(band and quick-filter counts; `ai:use` plus `leads:read`). Outside `/ai`:
`GET /api/v1/reports/lead-quality` (`reports:read` plus `ai:use`). Outside
`/ai`: `PUT /api/v1/leads/:id/priority-override` (`leads:write` only, no AI)
and three leads-list parameters, `sort=aiScore:desc` (unscored last),
`priorityBand=HOT,WARM,COLD,UNSCORED` (the effective priority: the override if
set, otherwise the band) and `quick=NEEDS_ATTENTION|GOING_COLD|STALE_SCORE`.
`GET /api/v1/leads/:id` also returns `scoreDetails` (the rules applied to the
current details). `POST /assistant` (`ai:use`; each lookup then needs its own
read permission) takes `{ "messages": [{ "role": "user", "content": "..." }] }`
(up to 10 turns, the last one the question) and answers
`{ reply, links, toolsUsed, fallback }`.

**Rules the code follows:** CRM code only talks to our `AiProvider` interface
(one file imports Google's SDK); the model only sees fields a context builder
picked by name (no phone numbers, password hashes or other users' data), and
every email address and phone number is removed from free text before it is
sent (one shared function, `redactContactDetails` in `packages/shared`);
customer-written text is wrapped in `<untrusted_enquiry>` tags and every model
answer is validated with Zod; every call has a timeout, per-user and
per-organisation limits, and a usage row (metadata only — never the prompt or
the answer); an AI failure never breaks a CRM page. Tests use the fake provider
and never call Gemini.

**Data:** while on Gemini's free tier, Google may use prompts to improve its
products, so keep the data fictional (D107).

## Key decisions worth knowing before you dig in

Full reasoning for every decision is in `docs/decisions.md` (append-only,
numbered D1 onward). A few that shape how the code reads:

- **Sessions, not JWTs** — a random opaque token, hashed in the database,
  so deactivating a user or changing a password revokes access instantly.
- **Organisation-scoped from day one** — every table carries
  `organizationId`; a small `scoped(ctx)` helper builds the `where` clause
  so this is hard to forget, even though this deployment only has one
  organisation today.
- **One error shape everywhere** — `{ error: { code, message, details?,
  requestId } }` — mapped centrally from Zod/Prisma errors.
- **Archive, never delete** — every business record has an `archivedAt`;
  nothing is permanently deletable in this version.
- **CSV export defends against formula injection** — a cell starting with
  `=`, `+`, `-`, `@`, a tab, or a carriage return is neutralised before
  it's written, on top of standard RFC4180 quoting (`apps/api/src/lib/csv.ts`).
  Every export also leads with a UTF-8 BOM and never starts with the bare
  letters "ID" as its first column (`rowsToCsv` throws if it ever would) —
  both there specifically because Excel on Windows misreads such a file as
  an old SYLK spreadsheet and refuses to open it; see `docs/decisions.md` D82.
- **The audit log's `metadata` field is allowlisted, not trusted as-is** —
  `apps/api/src/lib/audit-metadata.ts` only lets a known-safe set of field
  names through the API response (names, ids, enum values, changed-field
  lists), so a future call site can never accidentally leak something
  sensitive into an Admin-visible screen just by adding a new field.
- **The Docker "full" profile is intentionally isolated from native dev** —
  its own database (`crm_docker`), its own host ports (3100/4100). This
  wasn't the original design — see `docs/decisions.md` D78–D80 for what
  went wrong the first time and why it's built this way now.

## Testing

```powershell
pnpm typecheck && pnpm lint && pnpm test
```

Current count: **apps/api 658 tests, apps/web 183 tests — 841 total**, all
against a real Postgres test database (`crm_test`), not mocked — including
RBAC/permission matrix tests, the lead-conversion transaction (with a real
concurrency/rollback test), dashboard-metric reconciliation against
independent SQL, and the website-intake idempotency/honeypot/rate-limit
behaviour.

One Playwright end-to-end test and every manual click-through script are
Day 6 work per the roadmap — see `docs/MANUAL-TEST-DAY*.md` for what's
written but not yet run by a human in a real browser (this development
environment has no browser-automation tool).

## Staging

A separate, already-deployed staging environment exists (Render + Vercel +
Supabase) — unrelated to the Docker profile above, which is local-only.
See `docs/STAGING.md` for the full walkthrough before touching anything
staging-related.

## Troubleshooting

**Port already in use (native dev, Windows)** — `pnpm dev` needs 3000/4000
free, `pnpm db:up` needs 5433:

```powershell
netstat -ano | findstr :3000
Get-CimInstance Win32_Process -Filter "ProcessId = <PID>" | Select-Object CommandLine
taskkill /PID <PID> /T /F
```

**Running native dev and the Docker profile at the same time** — this is
fine and expected (that's why the Docker profile uses 3100/4100, not
3000/4000) — just don't expect them to share data; they're deliberately
two separate databases.

**A Docker build fails on a slow/flaky package download** — this has been
seen to be a transient npm registry issue, not a real problem with the
repo; retrying the same `docker compose --profile full up --build -d`
command has always resolved it.

## Notes

- The seed (`apps/api/prisma/seed.ts`) refuses to run when
  `NODE_ENV=production`, and is safe to re-run any number of times
  (upserts by unique email/name).
- The full P0 database schema is in one migration,
  `apps/api/prisma/migrations/20261118202744_init`, plus one later addition
  for website-submission spam/archive support. See
  `apps/api/prisma/SCHEMA-SUMMARY.md` for a factual per-model reference
  instead of reading `schema.prisma` by hand.
- `pnpm dev` runs `packages/shared` in `tsc --watch` mode, so editing its
  source rebuilds automatically.
