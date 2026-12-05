# Decisions

Record of approved architectural decisions for the Sales & CRM project. Each entry
is a decision made once and not re-litigated without a new entry.

Numbering is append-only starting at D1; **D3 and D5 do not exist** (never
assigned in this file — presumably reserved in the user's own separate
planning roadmap, which uses different decision IDs than this file). Every
entry from D1 through D29 was made on **2026-11-19** — the entire Day 1 of
the project's 7-day plan happened on one calendar date — individual dates
are only called out inline where a specific fact (a version check, a doc
read) was itself dated for traceability.

- **D1** — pnpm monorepo: `apps/web` (Next.js), `apps/api` (Express), `packages/shared`.
- **D2** — Auth will be our own server-side sessions, built in a later package. Nothing
  implemented for it in package 1.1.
- **D4** — Single currency: INR.
- **D6** — Organisation timezone: Asia/Kolkata.
- **D7** — TypeScript is pinned to **6.0.3**, not the npm "latest" (7.0.2). TypeScript 7
  is the new Go-native compiler rewrite; `typescript-eslint@8.73.0`'s peer dependency
  caps support at `typescript: ">=4.8.4 <6.1.0"` (verified via `npm view typescript-eslint
  peerDependencies` on 2026-11-19). 6.0.3 is the newest version satisfying that range.
  Revisit once typescript-eslint supports TS 7.
- **D8** — ESLint: `next lint` was removed in Next.js 16.0.0 (confirmed on the official
  docs, https://nextjs.org/docs/app/api-reference/config/eslint, 2026-11-19).
  `eslint-config-next@16.4.6` officially supports ESLint 10 via flat config
  (`eslint.config.mjs`). All lint scripts call the ESLint CLI directly
  (`eslint .`), never `next lint`.
- **D9** — `packages/shared` is authored as TypeScript source (Zod schemas, enums) but
  ships a compiled build (`tsc` → `dist/*.js` + `.d.ts`). Both `apps/web` and
  `apps/api` consume the compiled output as a normal workspace dependency, rather than
  importing raw `.ts` source directly. This avoids needing a bundler to make
  `apps/api`'s production build (`tsc` + plain `node dist/index.js`, no runtime
  transformer) resolve a TypeScript-source workspace package — without adding any new
  dependency. Trade-off: editing `packages/shared/src` requires re-running
  `pnpm --filter @growspark/shared build` (or the root `pnpm build`, which runs in
  dependency-topological order) before the change is visible to either app in dev.
  `apps/web` additionally lists `@growspark/shared` in `next.config.ts`'s
  `transpilePackages` for robustness, though Next 16's own docs state Turbopack and
  webpack already auto-transpile workspace packages.
  *Amended by D12 (2026-11-19): the "manual rebuild" trade-off no longer applies
  under `pnpm dev`, which now watch-builds `packages/shared` automatically.*
- **D10** — pnpm 11 removed `onlyBuiltDependencies` in favor of `allowBuilds` (a map of
  `package: true|false`); unlisted packages' install/postinstall scripts are blocked
  by default (confirmed via the pnpm 11 docs, https://pnpm.io/settings/build#allowbuilds,
  2026-11-19). After a clean `pnpm install`, the only package pnpm actually blocked was
  **`esbuild`** (needed at runtime by `tsx` and `vitest`, both already in the approved
  plan) — allow-listed as `esbuild: true`. `@tailwindcss/oxide` (Tailwind v4's native
  engine), `sharp` (a transitive Next.js dependency, unused directly), and
  `unrs-resolver` are all present in `node_modules` but ship prebuilt platform binaries
  with no install script requiring approval, so none were added to `allowBuilds`. No
  blanket allow-all was used.
  pnpm also auto-added a `minimumReleaseAgeExclude` entry for `vitest@5.1.1` and its
  two companions (`@vitest/mocker`, `@vitest/spy`) — this is pnpm's supply-chain guard
  (`minimumReleaseAge`, default ~1 day) stepping aside for versions we pinned exactly
  on purpose, not something we configured by hand.
- **D11** — The `cn`, `radix-ui`, and `class-variance-authority` packages used by
  shadcn's generated `Button` are genuinely what the installed `shadcn@4.23.0` CLI
  requires, not a speculative addition. Verified 2026-11-19 by re-running
  `shadcn add button --view` (a dry run against our real `components.json`) and
  confirming it independently re-resolves to the same `import { cn } from "cn"` /
  `import { Slot } from "radix-ui"` — not just trusting the first `add` run.
  `cn`'s npm history is notable and worth recording: the name was an abandoned 2013
  joke package ("Chuck Norris jokes", 2 versions, by GitHub user `rumpl`), dormant for
  13 years, then taken over by the `shadcn-ui` GitHub org in September 2026 (now at
  `github.com/shadcn-ui/cn`, published via GitHub Actions OIDC trusted publishing,
  maintainer `shadcn <m@shadcn.com>`, ~24.5M downloads/week — same order of magnitude
  as the `shadcn` CLI package itself, ~18.9M/week). This pattern (an old dormant name
  reassigned to an active org) is a legitimate, if unusual-looking, npm practice, and
  is consistent with — not contradicted by — the CLI's own live behavior. Not switched
  to a hand-written `lib/utils.ts` + `clsx` + `tailwind-merge`, since that is not what
  the currently-installed tooling generates (that pattern belongs to an older/legacy
  static registry endpoint, `ui.shadcn.com/r/styles/new-york/button.json`, which the
  installed CLI does not actually call).
- **D12** — Hardened `packages/shared`'s build so a stale/missing `dist` can't silently
  break dependents:
  - Dropped `composite`/`references` (TS project references) from
    `packages/shared/tsconfig.json` / `apps/api/tsconfig.json` and set
    `incremental: false` on shared's build. Root cause: `composite: true` implies an
    incremental `.tsbuildinfo` cache, and that cache can go stale relative to the
    actual filesystem (e.g. `dist` deleted independently of the cache file) — TypeScript
    then wrongly skips re-emitting because the cache says it's already up to date.
    Reproduced during verification: deleting `dist` but leaving a pre-existing
    `tsconfig.tsbuildinfo` caused `pnpm --filter @growspark/shared build` to report
    success while writing nothing, and `apps/api`'s typecheck then failed with
    "Cannot find module '@growspark/shared'". Disabling incremental compilation for
    this small package removes the possibility entirely; the perf cost of a full
    rebuild is negligible for three small files.
  - Root `build`, `typecheck`, `lint`, and `test` scripts now all run
    `pnpm --filter @growspark/shared build` first, unconditionally, before the
    recursive `pnpm -r <script>` — not relying solely on pnpm's topological ordering
    of the same script name across packages (which doesn't help `typecheck`/`lint`/
    `test`, since those scripts don't build shared themselves).
  - Added a root `"prepare"` script (same build command) as a second safety net that
    fires automatically after any `pnpm install`.
  - `packages/shared` gained a `"dev": "tsc -p tsconfig.json --watch
    --preserveWatchOutput"` script, so the root `pnpm dev` (`pnpm --filter
    @growspark/shared build && pnpm -r --parallel dev`) builds shared once up front
    (avoiding a startup race with `apps/api`'s `tsx watch`) and then keeps rebuilding
    it on every source change. Verified `tsx watch` auto-restarts on the resulting
    `dist` change — no manual rebuild needed during `pnpm dev`.
  - Verified end-to-end: deleted `node_modules`, `packages/shared/dist`, and
    `apps/web/.next` repo-wide, ran `pnpm install --frozen-lockfile`, then `pnpm
    typecheck && pnpm lint && pnpm test` with no manual steps — all passed.
- **D13** — Same-organisation integrity (e.g. a `Deal.companyId` actually belonging
  to the same `organizationId` as the deal itself) is **not** enforced by the
  database. Postgres composite foreign keys were deliberately not used for this.
  It will be enforced at the service layer instead (tested Day 6, per the package
  1.2 brief). This is a conscious scope boundary for the schema package, not an
  oversight — every table still gets its own `organization_id` NOT NULL column +
  single-column FK to `organizations`, just not a composite FK tying it to each
  parent row's organisation.
- **D14** — Schema/migration amendments made at Phase A approval time (schema was
  never applied, so the unapplied `20261118201529_init` migration folder was
  deleted and regenerated as `20261118202744_init` rather than patched):
  - Added indexes: `LeadStatusHistory`/`DealStageHistory` each gained
    `(organizationId, <parent>Id, createdAt)` for efficient "history for this
    record, newest first" queries. `Lead` gained `(organizationId, ownerId)`
    and `(organizationId, sourceId)`. `WebsiteSubmission` gained
    `(organizationId, leadId)`.
  - `DealContact`'s plain `(organizationId)` index was replaced with
    `(organizationId, contactId)` — more useful for "which deals is this
    contact on" lookups, and `organizationId` alone was a weak index (low
    cardinality, every row in the table shares one of a handful of values).
  - Added uniques: `Pipeline` now has `(organizationId, name)` and
    `PipelineStage` now additionally has `(organizationId, pipelineId, name)`
    alongside its existing `(organizationId, pipelineId, position)` — so the
    seed (and any future pipeline setup) can safely upsert by name, not just
    by position.
  - `leads_has_email_or_phone` and `deals_lost_requires_reason` were tightened
    from "IS NOT NULL" to `NULLIF(btrim(col), '') IS NOT NULL` — an
    empty-string or whitespace-only value no longer satisfies either CHECK.
  - Added `users_email_lowercase` (`email = lower(btrim(email))`) — enforces
    the brief's "emails stored lowercased and trimmed" rule at the database
    level, not just application convention.
  - Added not-blank CHECKs on `companies.name`, `contacts.first_name`,
    `leads.first_name`, `deals.name`, `activities.subject` — required text
    fields can no longer be empty/whitespace-only strings, closing a gap the
    original schema left open (NOT NULL alone permits `''`).
  - **`id` is not the only client-generated column**: `updatedAt` (`@updatedAt`)
    is also set by Prisma Client on every write, not by a database trigger or
    `DEFAULT` — confirmed by the generated migration SQL, which has no
    `DEFAULT` clause on any `updated_at` column (only `created_at` gets
    `DEFAULT CURRENT_TIMESTAMP`). Any raw-SQL insert/update (including the
    Phase B constraint tests) must supply both `id` and `updated_at` itself.
- **D15** — Package 1.2 policy summary (consolidating choices already made
  above, plus a few new ones, since the brief asked for all of these recorded
  together):
  - **Lead contactability**: a lead must have a non-blank `emailNormalized`
    or `phoneNormalized` (`leads_has_email_or_phone`, D14) — enforced at the
    database, not just application validation, because leads can be created
    from several paths (manual entry, website submissions, imports) and the
    rule must hold regardless of which path skips application-level checks.
  - **Loss reasons are not a table.** `LOSS_REASONS` lives in
    `packages/shared/src/loss-reasons.ts` as a fixed `const` tuple (Price,
    Competitor, No budget, No decision, Timing, Not a fit, Unresponsive,
    Other) plus a Zod enum derived from it (`lossReasonSchema`). `deals.lost_reason`
    stays a plain `text` column — this list is closed/fixed per the brief, not
    something an admin configures per-organisation (unlike `LeadSource`, which
    *is* a real table because sources vary per organisation), so a shared
    constant is simpler than a table + FK for no behavioural benefit.
  - **snake_case mapping**: every table name is the model's plural snake_case
    form via `@@map` (`LeadStatusHistory` → `lead_status_histories`); every
    column is its field's snake_case form via `@map`. Enum *type* names are
    snake_cased too (`LeadStatus` → `lead_status`); enum *values* are left
    as-is (`NEW`, `CONVERTED`, …) — the brief only specified mapping for type
    names.
  - **Enum policy**: only the 8 enums the brief lists exist as real Postgres
    enum types. Every other categorical-looking field named in the brief
    (`lifecycleStatus`, `dealType`, `industry`, `employeeSize`,
    `purchaseTimeline`, `department`, `formType`, `lostReason`) is a plain
    `text` column, validated later by a Zod schema in `packages/shared`, not
    the database. This keeps adding a new, say, industry value a
    zero-migration change.
  - **Extra normalised columns**: `Contact` carries `emailNormalized`/
    `phoneNormalized` and `Company` carries `nameNormalized` purely so lookups
    and de-duplication can index/compare on a canonical form (lowercased,
    trimmed, phone-formatted) without repeatedly recomputing it from the raw
    user-entered `email`/`phone`/`name`. The normalisation logic itself is
    application code (not written yet); these columns are just where its
    output lives.
  - **Same-organisation integrity**: service-level, not a composite FK — see
    D13.
  - **UUID choice**: `uuid(7)` (time-ordered UUIDs — better index locality
    than random `uuid(4)` for a PK that's also usually the insertion/sort
    order) generated by **Prisma Client**, not the database (D14) — there is
    deliberately no `gen_random_uuid()` default in the migration SQL.
  - **Seed rules**: `apps/api/prisma/seed.ts` refuses to run when
    `NODE_ENV=production`; the two demo users' passwords come only from
    `SEED_ADMIN_PASSWORD`/`SEED_STAFF_PASSWORD` (no default in code, dev-only
    values in `.env.example`), hashed with `@node-rs/argon2`'s default
    (Argon2id). The organisation is found-or-created by name (it has no
    unique key); users, lead sources, the pipeline, and its stages are all
    upserted on their real unique keys — safe to run any number of times,
    verified by `tests/schema/seed.test.ts` running it twice and comparing
    row counts.
  - **Prisma 7 + driver adapters surfaces a different error code than classic
    Prisma for CHECK constraints**: `P2004` ("a constraint failed on the
    database") is the code older Prisma docs describe; empirically, with
    `@prisma/adapter-pg` in Prisma 7, a CHECK violation instead comes back as
    `PrismaClientKnownRequestError` with **`code: 'P2039'`** ("Database
    error"), `meta.driverAdapterError.cause.originalCode` holding the raw
    Postgres SQLSTATE (`23514`), and the constraint name inside `.message`.
    Unique violations are still `P2002`, and FK/RESTRICT violations are still
    `P2003`, both as classic Prisma docs describe. Verified directly (not
    assumed) before writing any test assertion — see
    `tests/schema/helpers.ts`'s `PG_ERROR` constants. Anyone writing
    production error-handling code against this schema needs to know to
    check `P2039` for CHECK violations, not `P2004`.
  - **`prisma migrate reset` is intentionally not an automated test.** Prisma
    7's CLI refuses to run it when it detects an AI agent invoking it,
    requiring explicit human consent each time. A one-time manual
    verification against `crm_test` (with that consent) confirmed a fresh
    database migrates cleanly from zero. The repeatable version of that check
    lives in `apps/api/scripts/db-verify-fresh.ts` (`pnpm db:verify-fresh`) —
    a human runs it before releases; it is deliberately **not** part of
    `pnpm test`, so routine test runs never drop `crm_test`.
- **D16** — Package 1.3 dependencies (both pre-approved by the brief; exact
  versions pinned, current npm "latest" at the time):
  - **`cookie@2.0.2`** (direct dependency of `apps/api`, not just express's
    transitive one at `0.7.2`): used directly for the session cookie's
    serialize/parse instead of the `cookie-parser` middleware, for full
    control over the exact flags (httpOnly, SameSite=Lax, Secure
    conditional on NODE_ENV, Max-Age). **cookie@2.x renamed its exports**:
    there is no `serialize`/`parse` in this major version — the real exports
    are `stringifySetCookie`/`parseCookie` (verified against its generated
    `.d.ts`, not assumed from memory of the classic API).
  - **`express-rate-limit@8.7.5`**: two independent limiters for login
    (per-normalised-email, and a global flood ceiling — see D23 for why
    there is no per-IP limiter), each with its own `MemoryStore` instance so
    counts never cross-contaminate. v8's options use `limit` (not the old
    `max`), a named `rateLimit` export (not default), `skipSuccessfulRequests`
    (counts only 4xx/5xx responses), and a `resetAll()` method on
    `MemoryStore` — used by `resetLoginRateLimiters()`
    (`apps/api/src/lib/rate-limit.ts`) to give every test a clean rate-limit
    slate, the same principle as `resetDatabase()` (D-in-PROJECT-STATE
    §0.5).
- **D17** — `@node-rs/argon2`'s library defaults (verified by inspecting its
  generated `.d.ts` and by generating a real hash): algorithm **Argon2id**,
  version `0x13`, memory cost **19456 KiB**, time cost **2**, parallelism
  **1**, output length **32 bytes**. Used as-is, no custom `Options` passed to
  `hash()`/`verify()`. The login timing-defense dummy hash
  (`apps/api/src/lib/password.ts`) is a fixed, hard-coded PHC string
  generated once with these same defaults — not computed at every process
  start — so startup is deterministic and an unknown-email login still pays
  one real argon2 verification, equalising response time against a
  known-email wrong-password attempt.
- **D18** — Body-parser (`body-parser@2.4.0`, via `express.json()`) error
  shapes, verified empirically (a controlled script, not assumed): a
  malformed JSON body throws with `{ status: 400, type:
  'entity.parse.failed' }`; an oversized body throws with `{ status: 413,
  type: 'entity.too.large' }`. Both status codes map to the single error
  code `BAD_REQUEST` in the central handler, per the brief's own table (400 /
  415 / 413 all share that one code, only the status differs).
- **D19** — Express 5's internal route-tree shape, used only by the
  route-registry test's auditor (`apps/api/tests/helpers/route-audit.ts`),
  verified empirically against the installed `express@5.3.0` (not part of
  `@types/express`'s public surface, and different from Express 4):
  - The route tree lives at **`app.router.stack`**, not Express 4's
    `app._router.stack`.
  - Each layer carries a **`rawPath`** string — the path segment it was
    mounted at — so a full path is reconstructed by concatenating `rawPath`
    down to each leaf `route` layer.
  - `req.query` is defined via **`defineGetter` with no setter**
    (`node_modules/express/lib/request.js`) — assigning to it throws under
    ESM's always-strict mode. `validateRequest`
    (`apps/api/src/middleware/validate.ts`) therefore writes a validated
    query to `req.validatedQuery` instead of overwriting `req.query`;
    `req.body` and `req.params` have no such restriction and are overwritten
    directly with the parsed/normalised value.
- **D20** — `enforceOriginAndContentType`
  (`apps/api/src/middleware/csrf.ts`) only requires `Content-Type:
  application/json` when the request actually carries a body (`Content-Length
  > 0` or `Transfer-Encoding` present) — not unconditionally on every
  POST/PUT/PATCH/DELETE. Found during package 1.3 verification: a bodyless
  write (logout) legitimately has no Content-Type header at all from a real
  `fetch()` call with nothing to send, and the original unconditional check
  would have 415'd every logout. The Origin check (which still runs
  unconditionally) is what actually defends against cross-site forgery here —
  a browser never lets script forge its own Origin header, body or no body —
  so this relaxation does not weaken CSRF protection.
- **D21** — **Next.js's `rewrites()` proxy does not forward the real client's
  IP.** Verified empirically (a throwaway raw HTTP server swapped in on port
  4000, hit once directly and once through the `localhost:3000` → `/api/*`
  proxy): a direct request's headers are whatever the caller sent; a request
  that went through Next's rewrite carries no `X-Forwarded-For` and no
  `X-Forwarded-Proto` at all (only `X-Forwarded-Host`), and the TCP peer the
  API sees is the Next.js server process itself (`::1` in dev), never the
  original browser. Consequence: **every browser request that reaches the
  API through the web app's proxy looks like it comes from the same
  address**, so a per-IP limiter here would, in the real browser → Next.js →
  API path, already be one shared counter across every user of the app, not
  a genuine per-client-IP limit (the per-email limiter is unaffected — it
  does not depend on IP). `TRUST_PROXY` stays `false` in this architecture,
  since there is nothing genuine to trust: trusting a Next-forwarded
  X-Forwarded-For would trust a header Next itself doesn't even set.
  **Addressed by D23**: rather than keep a per-IP limiter that was
  effectively already global, the login rate limiting was redesigned around
  that reality instead of hiding it. Genuine per-client-IP limiting needs
  the real client IP to reach this process — a deployment-architecture
  question (e.g. a reverse proxy in front of both apps that sets
  X-Forwarded-For, which Next would then need to forward downstream too),
  revisit then; the intake API in Day 5, called server-to-server and not
  through this proxy, is unaffected either way.
- **D22** — `NODE_ENV=test` during `pnpm test`: vitest sets this itself
  before any test file loads; `tests/setup.ts`'s `process.loadEnvFile`
  (which loads `NODE_ENV=development` from `.env`) does **not** override it,
  because `process.loadEnvFile` never overrides an already-set env var (the
  same behaviour already recorded for `TEST_DATABASE_URL`/`DATABASE_URL`).
  Confirmed by observing `env.NODE_ENV` resolve to `'test'` in a real test
  run. The logger (`apps/api/src/logger.ts`) now uses this to set its level
  to `silent` in tests, so `pnpm test` output isn't drowned in per-request
  log lines — purely cosmetic, no behavioural effect.
- **D23** — Package 1.3b-1: replaced the per-IP login limiter with a global
  flood ceiling, and made both remaining limiters count failed attempts
  only, per direct instruction after reviewing D21:
  - **Per-email limiter** (`loginEmailRateLimiter`): unchanged threshold (10
    per 15 minutes per normalised email), but now with
    `skipSuccessfulRequests: true` — a correct login is never counted,
    however many times in a row. A failed attempt is express-rate-limit's
    own definition of "failed": any response with status ≥ 400, which
    includes a wrong password, an unknown/inactive-user generic 401, *and* a
    422 validation failure (a malformed login body still looks like a
    credential-probing attempt and is deliberately not exempted).
  - **Global flood ceiling** (`loginGlobalFloodLimiter`, default 50 per 15
    minutes): replaces the per-IP limiter outright rather than keeping it
    under a misleading name. Built by `createGlobalLoginFloodLimiter(ceiling)`
    — a factory, not a module-level constant, specifically so tests can
    build an isolated instance with a low ceiling (verified with 3) without
    touching the real production limiter's configuration or threshold.
    Labelled "global flood ceiling" in both the code and here, not
    "per-IP" or "rate limiter" alone, so its real scope is never ambiguous
    to a future reader.
  - **Real per-IP limiting is deferred, not abandoned.** It needs the true
    client IP to reach this process, which (per D21) it currently does not
    when traffic comes through the Next.js web app. Revisit at deployment,
    once the actual network path in front of both apps is known (e.g. a
    reverse proxy that sets X-Forwarded-For *and* a Next.js config that
    forwards it through its own rewrite, or terminating the proxy
    differently).
  - `CreateAppOptions.trustProxy` (the test-only override added in package
    1.3 purely to simulate two different client IPs for the now-removed
    per-IP isolation test) was removed as dead code — `createApp()` again
    takes `TRUST_PROXY` only from `env`, which is still the correct,
    deployment-configurable source of truth for the real setting.
- **D24** — Package 1.3b-2: `pnpm dev` could hang with apps/api's `tsx watch`
  never binding its port and producing zero output (not even an error) —
  reproduced reliably, then root-caused with a sequence of isolated tests
  rather than guessed at:
  1. First hypothesis (wrong, but real and worth fixing anyway): `packages/shared`'s
     `tsc --watch` always does a full, unconditional first-pass compile —
     `incremental` is off on `tsconfig.json` (D12) — even though the root
     `dev` script had just built it a moment before via a plain `tsc`. That
     redundant first-pass write to `dist/*.js` lands while apps/api's
     `tsx watch` is also just starting, and — empirically — a restart that
     lands during `tsx watch`'s own startup window can hang rather than
     recover (a restart after full startup, proven separately, always
     recovers cleanly). **Fixed in isolation first** (verified by watching
     `dist/index.js`'s mtime across a `tsc --watch` start with a pre-warmed
     cache: unchanged, versus always-rewritten without one):
     `packages/shared` gained `tsconfig.watch.json` (extends `tsconfig.json`,
     re-enables `incremental` with its own `tsBuildInfoFile`,
     `tsconfig.watch.tsbuildinfo` — already covered by the existing
     `*.tsbuildinfo` gitignore entry) and a `dev:prepare` script
     (`scripts/clean-watch-cache.mjs` deletes that one cache file
     unconditionally, then runs `tsc -p tsconfig.watch.json` once) that the
     root `dev` script now runs instead of the plain `build` as its
     prebuild step. Because `dev:prepare` and `dev` (now `tsc -p
     tsconfig.watch.json --watch`) share that cache, and the cache is always
     freshly regenerated immediately beforehand, `tsc --watch`'s first pass
     correctly sees nothing changed and does not rewrite `dist` at all — the
     race trigger is removed, not just raced-around. Deleting the cache
     unconditionally first avoids resurrecting D12's exact bug (a stale
     cache surviving a hand-deleted `dist`) for this new file.
  2. **Real root cause**: with that fix applied, the hang still reproduced —
     with *no* restart line in the log at all. Isolated further:
     `pnpm --filter api run dev` alone always worked; `pnpm --filter api -r
     --parallel dev` *alone* (one package, through the `-r --parallel` code
     path) hung exactly the same way; two independently-spawned `pnpm
     --filter <pkg> run dev` processes (no `-r`, no `--parallel` — the moral
     equivalent of a developer opening two terminal tabs) always worked.
     Conclusion, confirmed by elimination rather than inferred:
     **pnpm's own `-r --parallel` scheduler breaks `tsx watch`'s child
     process startup on this machine** — it is not about shared, not about
     timing, not about which or how many packages are in scope.
  - **Fix**: `scripts/dev.mjs` (new, root-level, Node built-ins only —
     `child_process` + `readline`, no new dependency) spawns
     `packages/shared`, `apps/api` and `apps/web`'s `dev` scripts as three
     independent `pnpm --filter <pkg> run dev` children (not through `pnpm
     -r`), forwarding and prefixing each one's stdout/stderr itself so the
     interleaved-output readability of the old `--parallel` output is kept.
     The root `dev` script now runs `... && node scripts/dev.mjs` as its
     final step. Child cleanup uses `taskkill /PID <pid> /T /F` (not a plain
     `child.kill()`), because each child is itself a multi-process tree
     (`pnpm` → `tsx`/`tsc`/`next` → their own spawned children) that a
     single non-tree kill would not reliably stop on Windows.
  - **Verified**: from a cold state (no node processes, ports 3000/4000
    free), `pnpm dev` started cleanly five times in a row — `/health` on
    :4000 and `/` on :3000 both answering within 10–22 seconds each time —
    and, once up, editing `packages/shared/src/roles.ts` produced exactly
    one clean `tsx watch` restart (`[tsx] change in .../dist/roles.js
    Restarting...` → a fresh `"api listening"` line, new PID) with `/health`
    answering immediately after. Every run's full process tree was
    confirmed gone (no leftover `node.exe`, ports free) before the next run
    started.
- **D25** — Package 1.4 notes:
  - **Last-Admin enforcement uses a raw `SELECT ... FOR UPDATE`**
    (`apps/api/src/modules/users/users.service.ts`,
    `assertNotLastActiveAdmin`), not Prisma's query builder — there is no
    builder API for row locking. Locks every currently-active Admin row for
    the organisation (not just the target), so two concurrent
    demote/deactivate attempts against different Admins genuinely serialize
    at the database rather than racing; verified with a real concurrency
    test (two Admins demoted at once, exactly one succeeds, exactly one
    active Admin remains). The raw query casts to the Postgres enum type by
    its mapped name, `role` (from `@@map("role")` on the `Role` enum, per
    D15), e.g. `role = 'ADMIN'::role`.
  - **A query-string boolean must not use `z.coerce.boolean()`** —
    `Boolean("false")` is `true` in JS, so `z.coerce.boolean()` would accept
    `isActive=false` and produce `true`. `packages/shared/src/common.ts`'s
    `booleanQueryParam` instead validates against the literal strings
    `"true"`/`"false"` and transforms explicitly.
  - **Sort convention**: `sort=<field>:asc|desc`, validated against a perresource field whitelist (`sortQuerySchema`, `packages/shared/src/
    common.ts`) — an unlisted field or malformed value is a 422, never
    silently ignored or silently sorted by something else.
  - A single `PATCH /users/:id` writes one audit row, not two, even when
    both `name` and `role` change in the same request: `user.role_changed`
    (with `oldRole`/`newRole` in metadata) takes priority over
    `user.updated` when role is among the changed fields, since the brief's
    metadata shape ("changed field names and old/new role") implies one
    row per update, not one per field.
  - `createTestTenant()`/`createTwoTestTenants()` (built in package 1.2c,
    ahead of needing them) turned out to be exactly what this package's
    last-Admin and isolation tests needed, unchanged.
- **D26** — Package 1.5 (web shell, login, Users page):
  - **No `proxy.ts`/`middleware.ts` was written, deliberately.** Next 16
    renamed `middleware` to `proxy` (confirmed in the installed version's
    own docs,
    `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md`)
    and explicitly recommends against relying on it. Per the brief, the API
    is the only real access control; `AuthGuard`
    (`apps/web/components/auth-guard.tsx`) is pure client-side navigation
    convenience built on `useMe()` — an attacker bypassing it entirely still
    hits a 401/403 at the API on every request, same as always.
  - **`lucide-react` was missing.** The shadcn CLI's `add` for
    `dialog`/`dropdown-menu`/`select`/`sonner` wrote files that import icons
    from it, but did not actually add it as a dependency — the first
    `next typegen`/`tsc` run surfaced `Cannot find module 'lucide-react'`.
    Added and pinned exactly (`1.76.0`, current npm "latest" at the time).
    `next-themes` (`0.4.6`) was pulled in correctly by the CLI for
    `sonner`'s `useTheme()` call — not a separate "UI library" choice, just
    that component's own dependency; wired with a fixed `forcedTheme="light"`
    (no toggle UI in this package) so Sonner renders correctly.
  - `@hookform/resolvers`, `next-themes`, `react-hook-form`, `sonner` were
    all added by the shadcn CLI with `^` ranges — re-pinned to the exact
    versions pnpm had already resolved (`7.0.7`/`0.4.6`/`7.92.0`/`2.0.8`),
    per this repo's no-range convention. `@hookform/resolvers/zod`'s peer
    range (`zod: "^3.25.0 || ^4.0.0"`) covers the project's `zod@4.6.7`.
  - **A `Suspense` fallback of `null` is a real blank flash, not a no-op** —
    found during this package's own curl verification (not assumed): with
    `cacheComponents: true`, `/login`'s form (behind a `Suspense` boundary
    because it reads `useSearchParams()` for the `next` redirect target) was
    entirely absent from the prerendered HTML shell when its fallback was
    `null` — curl showed a page with only the heading, no form markup at
    all, until client-side hydration ran. Fixed with a real skeleton
    fallback matching the form's shape (confirmed via curl: 5
    `animate-pulse` elements now appear in the static shell).
  - **Route group `(protected)`** holds every authenticated page
    (`/`, `/users`, `/forbidden`) behind one shared `layout.tsx`
    (`AuthGuard` + `AppShell`); `/login` and the root `not-found.tsx` sit
    outside it, unauthenticated. The route group requires removing the
    original `app/page.tsx` (the 1.1-era health-check Home page) — it would
    otherwise collide with `app/(protected)/page.tsx` at the same `/` URL.
  - Server-side pagination/filtering for the Users table reuses the exact
    query shape package 1.4's API already expects (`page`, `pageSize`, `q`,
    `role`, `isActive`) — no new list-helper abstraction introduced on the
    frontend; TanStack Query's `placeholderData: (prev) => prev` keeps the
    table showing the previous page while a new one loads, instead of
    flashing empty.
  - API errors are deliberately split two ways, per the brief: a 422's
    field-level details go onto the form inline (`form.setError`); 409
    `LAST_ADMIN`/`CONFLICT`/401/403 render as an inline banner in the
    dialog (the user caused these, context is visible right there); 500
    `INTERNAL` (or an unrecognised code) and a plain network failure report
    as a toast carrying the request id instead — there's no specific field
    or known cause to point at for those. One shared helper,
    `handleApiFormError` (`apps/web/lib/handle-form-error.ts`), implements
    this split once rather than duplicating it across four dialogs.
- **D27** — Package 1.6 (Grow Spark design system applied to `apps/web`):
  - Source of truth was `docs/design-system/` (README.md, tokens.css,
    `components/*/README.md`, `components/bundle.css`) — all present, none
    missing, so nothing was worked around.
  - **Theming switched from `attribute="class"`/`forcedTheme="light"`
    (D26) to `attribute="data-theme"`, `defaultTheme="system"`,
    `enableSystem`** — matches the design system's own documented
    convention (`<html data-theme="light|dark">`) instead of inventing a
    parallel one. The Light/Dark/System toggle lives in the user menu
    (`DropdownMenuRadioGroup`), per the brief.
  - **`apps/web/app/design-tokens.css` is a verbatim copy of
    `docs/design-system/tokens.css`**, imported once from `globals.css`.
    Nothing in app code may declare a new hex value — every colour,
    radius, shadow, size and font flows from this file through Tailwind
    v4's `@theme inline` block in `globals.css`, which maps every shadcn
    semantic variable (`--color-background`, `--color-primary`,
    `--color-destructive`, `--color-sidebar`, etc.) to a GS token.
  - **shadcn's structural `accent` and GS's brand `accent` (clay) are not
    the same thing and are not merged.** shadcn/Radix use `--color-accent`
    internally as a generic hover/highlight fill for menu and select
    items; GS's `accent` is "brand moments only... not for buttons" and
    must stay rare. Mapping GS's clay onto shadcn's accent would have
    painted every dropdown/select hover state clay. Resolution: shadcn's
    `--color-accent`/`--color-accent-foreground` now point at GS's own
    `surface-hover`/`ink` (its documented neutral hover fill); GS's actual
    brand clay gets distinct `--color-brand-accent*` names, used only at
    deliberate call sites (sidebar product chip, the `accent` Badge tone).
    `accent` is never used for a Button variant.
  - **`@custom-variant dark` now targets `[data-theme="dark"]`, not
    `.dark`.** Several shadcn-generated components ship baked-in
    `dark:*` utilities (e.g. `button`/`input`/`select`/`badge`). Removing
    the custom-variant override entirely (rather than repointing it) would
    have let those utilities fall back to Tailwind's default
    `prefers-color-scheme` media query, fighting the app's own
    `data-theme` toggle whenever the OS theme and the in-app choice
    disagree.
  - **Modal/drawer scrim is `bg-ink/40`, not `bg-black/50`.** README §4
    ("Elevation") specifies the scrim as "`ink` at 40% opacity" literally;
    `components/ui/dialog.tsx`'s overlay was the one remaining hard-coded
    `black` in the app and is fixed to match.
  - **Button variants remapped, not renamed**, so every existing call site
    (`variant="outline"`, `"secondary"`, `"ghost"`, `"destructive"`) kept
    working with no call-site changes: `outline`/`secondary` both render
    the Button README's one "Secondary (default)" bordered style (the
    spec has no third bordered variant); `destructive` is now an **outline**
    recipe (`bg-surface border-danger text-danger`, hover `bg-danger-soft`)
    instead of `bg-destructive text-white` — the old recipe's `text-white`
    was a literal, non-token colour and violated "never hard-code hex/pure
    white or black" on its own. Sizes use the design system's named
    control tokens directly (`h-(--control-sm|md|lg)`) rather than
    Tailwind's numeric scale, since GS's sizes are explicitly named tokens
    the scale only coincidentally lines up with.
  - **Badge's variant set was replaced**, not extended: shadcn's
    `default/secondary/destructive/outline/ghost/link` don't match how the
    Badge README actually uses colour (status tones: `success`/`warning`/
    `danger`/`info`/`accent`, always dot + word, never colour alone). The
    one existing call site (`users/page.tsx`'s Active/Inactive badge) was
    updated to `success`/`default` accordingly.
  - **Alert kept the `destructive` variant name** (all five existing call
    sites use it) but it now renders the Alert README's danger tone
    (`bg-danger-soft`, icon `text-danger`) instead of a flat destructive
    fill; `role` is `"alert"` for `destructive`, `"status"` otherwise, per
    the README.
  - **AppShell's page title is a flat pathname → title lookup**
    (`PAGE_TITLES` in `apps/web/components/app-shell.tsx`), not derived
    from the route tree — there are only 3 protected routes today. Revisit
    once more pages land; flagged in-code as a known limitation, not
    hidden.
  - Removed the per-page `<h1>` from `/`, `/users` and `/forbidden` — the
    design system's layout puts the page title in the 56px top bar, not
    in page content, so keeping both would have shown it twice.
  - **`vitest@5.1.1` added to `apps/web`** (same pinned version already in
    `apps/api`) so the new INR/date/time formatters
    (`apps/web/lib/format.ts`) could ship with real unit tests instead of
    the placeholder `echo` test script — confirmed with the user before
    adding, per this file's no-dependency-without-asking rule. Config is
    `apps/web/vitest.config.mts` (`.mts`, not `.ts` — Vite's native config
    loader otherwise warns about ESM syntax loaded as CommonJS in a
    package with no `"type": "module"`), with one alias (`@` → the web
    package root) mirroring `tsconfig.json`'s existing path alias so tests
    import the same way app code does.
  - **INR formatting**: `formatINR` uses `Intl.NumberFormat("en-IN")` for
    Indian digit grouping only (no `style: "currency"`) and prepends
    `"₹ "` itself, since `Intl`'s own currency formatting in `en-IN` does
    not reliably produce the specific "₹ " + grouped-digits shape the
    brief asked for. `formatINRCompact` switches to `L`/`Cr` suffixes at
    exactly one lakh (1,00,000) and one crore (1,00,00,000), falling back
    to the full grouped form below one lakh (nothing to compact yet).
    Dates use `Intl.DateTimeFormat("en-GB", { day, month: "short", year })`
    (→ "19 Nov 2026"); times use `Intl.DateTimeFormat("en-US", { hour,
    minute: "2-digit", hour12: true })` (→ "2:30 PM") — `en-US` specifically
    for reliably upper-cased `AM`/`PM`.
  - Login's `Input`/`Button` use `control-lg` (44px) via explicit
    `className` overrides (`h-(--control-lg)`), not a new component size
    baked into every input — the brief scopes 44px to login/mobile
    specifically, every other control stays `control-md` (36px).
  - Console-clean on `/login` and `/` after the hydration fix
    (`suppressHydrationWarning` on `<html>`, added per this package) was
    verified via `curl` against the running dev server — the SSR payload
    confirms `suppressHydrationWarning: true` is actually reaching
    `<html>` and no server-side exception markers are present — not via a
    live browser console, since no browser-automation tool is available in
    this environment. The full visual/console check is in
    `docs/MANUAL-TEST-DAY1.md` §15 (renumbered from §12 in package 1.7) for
    the user to confirm directly.
- **D28** — Package 1.7 (search box pattern, session expiry, Cache
  Components validation):
  - **`SearchInput` (`apps/web/components/ui/search-input.tsx`)** replaces
    the Users page's separate `Input` + "Search" `Button`: a magnifier
    icon inside the field runs the search (same as Enter), and a clear
    `x` appears once there's text, clearing it **and** re-running the
    search with an empty value (not just emptying the text box and
    leaving stale filtered results on screen). Built as a thin wrapper
    around the existing `Input` (reusing its `gs-input` styling, not a new
    primitive) so Leads/Companies/Contacts can reuse it unchanged. The
    search value was never actually reflected in the URL before this
    package (checked — `apps/web/app/(protected)/users/page.tsx`'s `q`/
    `page`/`role`/`status` are plain `useState`, not `useSearchParams`),
    so "keep the search value in the URL as before" meant: don't regress
    anything, not: add new URL-sync behaviour that didn't exist. Flagged
    here rather than silently expanding scope.
  - **Global 401 handling lives in `apps/web/lib/api-client.ts`, not in
    TanStack Query's `QueryCache`/`MutationCache` hooks.** Several
    mutations in this app (`users/page.tsx`'s deactivate/reactivate,
    the dialogs' direct `apiPost`/`apiPatch` calls) are plain awaited
    function calls, not `useMutation` — a `QueryCache`/`MutationCache`
    `onError` config would miss every one of them. `apiFetch` itself now
    calls a module-level listener (`onUnauthorized`/registered by the new
    `SessionExpiryHandler`) on any `res.status === 401`, so it fires for
    literally every `apiGet`/`apiPost`/`apiPatch` call in the app,
    regardless of how it was invoked.
  - **`SessionExpiryHandler` (mounted once in `providers.tsx`, inside both
    `QueryClientProvider` and `ThemeProvider`) is the one place that
    clears the cache and redirects.** Two guards prevent a redirect loop:
    a synchronous `redirectingRef` (so a burst of parallel requests
    failing together produces exactly one redirect, re-armed on the next
    pathname change) and an explicit no-op while `pathname === "/login"`
    — necessary because `POST /auth/login` itself returns **401** on a
    wrong password (`auth.service.ts`'s `UNAUTHENTICATED`), which is a
    normal, expected, inline-handled outcome on the login page itself,
    not a session expiry.
  - **`AuthGuard`'s existing redirect-on-401 (from `useMe()`'s own error
    state, added in package 1.5) was left as-is, not removed.** It's now
    partly redundant with `SessionExpiryHandler` for the "/me itself
    returns 401" case, but the two compute the same destination and
    `router.replace` to an unchanged URL is a no-op — not worth the risk
    of touching tested first-paint-redirect behaviour to deduplicate it.
  - **Revalidation**: `useMe()` now sets `refetchOnWindowFocus: true`,
    overriding the `QueryClient`'s own app-wide default of `false` (set
    deliberately in package 1.5 so data queries like `useUsersList` don't
    refetch on every tab-focus) — this one query is the exception, since
    the whole point is catching a deactivation that happened while the
    tab was unfocused. `AuthGuard` also now calls
    `queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY })` on every
    `pathname` change after the first mount (guarded by a ref so it
    doesn't double-fetch alongside `useMe()`'s own initial fetch).
  - **Tests**: `apps/web/tests/lib/api-client.test.ts` (4 tests) covers
    `onUnauthorized` with a mocked `fetch` — pure logic, no DOM needed.
    `SearchInput` and `SessionExpiryHandler` themselves are not unit
    tested: both need a DOM (`jsdom` + `@testing-library/react`), which
    aren't installed, and adding a second new testing dependency wasn't
    asked for in this package the way `vitest` itself was in 1.6 — flagged
    as a gap rather than silently added. `docs/MANUAL-TEST-DAY1.md` §13/§14
    cover both by hand, including the two-cookie-store (normal +
    incognito) scenario for session expiry.
  - **Cache Components "instant navigation" dev notice**: confirmed with
    the user (this project's earlier decision on this was not recoverable
    from `decisions.md`, `PROJECT-STATE.md`, or any stored session
    transcript, so it was asked again rather than guessed) —
    `export const instant = false` on the affected routes. Root cause,
    read from Next's own docs (`authentication-with-cache-components.md`,
    `route-segment-config/instant.md`, both bundled in the installed
    `next` package): with `cacheComponents: true`, Cache Components
    validates "instant navigation" for every Page/Default segment by
    default (`validationLevel: 'warning'`, dev-only) — i.e. it flags any
    route whose navigation can't resolve to a UI update immediately. This
    app's whole protected area reads the session client-side
    (`AuthGuard` → `useMe()`) rather than via `cookies()` + `use cache:
    private` behind a `<Suspense>` boundary (the pattern Next's own guide
    recommends for Cache Components), so it is genuinely, deliberately
    not "instant" by that definition — restructuring it onto the
    recommended pattern is out of scope for a 3-item package. Fix: one
    `export const instant = false;` on `apps/web/app/(protected)/
    layout.tsx` — the single Server Component ancestor shared by every
    protected route. Not set per-page: `instant` throws if exported from a
    Client Component, and `users/page.tsx` is one (`"use client"`, uses
    hooks directly); `page.tsx` (Home) and `forbidden/page.tsx` are
    Server Components but don't need their own export since nothing in
    their subtree opts into `instant = true` — only an ancestor `false`
    with a descendant `true` needs both set, per the "Disabling instant"
    section of Next's `instant` doc. `/login` was left untouched — it's
    outside the brief's "protected pages" scope for this fix, and it has
    its own, already-solved `Suspense` boundary (D26) for its one dynamic
    piece (`useSearchParams()`).
- **D29** — End-of-Day-1 handover: four Day 2 rules approved by the user,
  **not yet implemented** (no Lead/Company/Contact model or module exists
  yet — these govern work starting in package 2.1+):
  - **Lead status transitions**: any open (non-terminal) status may move
    to any other open status directly — no fixed linear pipeline order
    enforced between open statuses. `CONVERTED` is reachable **only**
    through the dedicated convert action (planned for Day 3, when
    Company/Contact/Deal creation-from-lead exists), never via a plain
    status-field edit. Every status change, including the eventual
    convert, writes a `LeadStatusHistory` row — this is an audit trail
    requirement, analogous to the existing `AuditEvent` rows for users
    (D25), not optional telemetry.
  - **Lead creation requires a name, plus at least one of an email or a
    phone** — not both required, but not neither. Validate this in the
    shared Zod schema (`packages/shared`), not duplicated in the API
    service and the frontend form separately.
  - **Duplicate detection warns, it never blocks.** A duplicate is an
    exact match (after normalising: lower-cased/trimmed email, digits-only
    phone, lower-cased/trimmed company name) against an existing
    email, phone, or company name within the same organisation. On a
    match, surface a warning to the user; the record **still saves** —
    this is a heads-up, not a validation failure, and must not use the
    same 422/409 error-response shape the rest of the API uses for actual
    rejections.
  - **Staff may create, edit, and archive companies, contacts, and leads**
    (same standing as Admin for these three resources specifically) — this
    was an open question going into Day 2 ("D3" in the user's own separate
    roadmap numbering, unrelated to this file's missing D3); answered yes.
    Does **not** extend to the Users module (still Admin-only, `users:manage`
    — D16/D25) or to anything deal/pipeline-related, which hasn't been
    discussed yet.
- **D30** — Notes policy for Day 2/package 2.x, decided before 2.1–2.3 started
  (no code change, a scope boundary): **no dedicated notes table is added.**
  `leads.notes` and `contacts.notes` (both already real `text` columns per
  the existing schema) remain simple internal free-text remarks fields,
  read/write like any other lead/contact field. `companies` gets **no** notes
  field at all — not present in the schema, and none is being added. Day 4
  (activities/timelines) is expected to introduce real notes-as-timeline-
  entries instead of expanding this. **Checked whether `activities` can
  already hold a Day-4-style note**, per the user's explicit ask, without
  changing the schema: yes — `activity_type` already includes `NOTE`
  alongside `TASK`/`CALL`/`MEETING` (`SCHEMA-SUMMARY.md`'s enum table), and
  the roadmap's own Day 4 plan ("Notes are created as DONE") matches the
  existing `activities_done_has_completed_at` CHECK
  (`status <> 'DONE' OR completed_at IS NOT NULL` — a note would be created
  with `status: 'DONE'` and `completedAt` set at creation time, satisfying
  the CHECK immediately). No gap found; nothing to flag for a schema
  amendment.
- **D31** — Package 2.0 (Day 1 leftovers):
  - **Thin Server Component page wrapper is now the rule for every
    `page.tsx` under `app/(protected)/`** — carries `export const instant =
    false` itself (not just inherited from the shared layout), with any
    actual client-side interactivity moved into a separate `"use client"`
    component the page renders. Applied to all three existing protected
    pages: `users/page.tsx` (previously a Client Component itself, unable to
    carry `instant` at all per Next's rule that it throws when exported from
    a Client Component) is now a thin wrapper rendering the new
    `components/users/users-page-client.tsx` (`UsersPageClient`, unchanged
    logic, just moved); `page.tsx` (Home) and `forbidden/page.tsx` stay
    Server Components with no interactivity to extract, so they simply gained
    the same `export const instant = false` directly — no artificial client
    split was introduced for static content. The layout-level `instant =
    false` (D28) is left in place too, as a safety net for any future page
    that forgets its own export, not removed in favour of the per-page one.
  - **`PasswordInput`** (`apps/web/components/ui/password-input.tsx`): a
    thin wrapper around the existing `Input`, adding a show/hide toggle
    (Lucide `Eye`/`EyeOff`, `aria-label`/`aria-pressed` reflecting state) —
    same styling, drops into react-hook-form's `{...field}` spread exactly
    where a bare `<Input type="password" />` was used before (same pattern
    `Input`/`SearchInput` already use: a plain function component, no
    `forwardRef`, relying on React 19 treating `ref` as an ordinary prop that
    flows through the `...props` spread onto the host `<input>`). Replaces
    the password field in `login-form.tsx`, `create-user-dialog.tsx`, and
    `reset-password-dialog.tsx` — all three, not just one, since the brief
    asked for every password field in the app. No new dependency: `lucide-
    react` was already pinned (D26).
  - One lint fix needed: ESLint's `@typescript-eslint/no-empty-object-type`
    rejected `interface PasswordInputProps extends Omit<...> {}` (a no-member
    interface is flagged as equivalent to its supertype) — changed to a
    `type` alias instead, which isn't subject to that rule.
  - `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all pass clean
    (140 tests, unchanged from package 1.7 — this package touched no test
    files and added no new logic needing its own test, only UI
    restructuring/wiring already covered by existing build/typecheck/lint
    gates). No process was started this package; nothing to stop.
- **D32** — Conflict found before starting 2.3, stopped and asked rather than
  choosing (per explicit instruction): the 2.3 brief says every lead status
  change writes `LeadStatusHistory` "(from, to, who, when, optional note)",
  but the actual, already-migrated `lead_status_histories` table
  (`schema.prisma` and `SCHEMA-SUMMARY.md` both confirmed) has only `id,
  organization_id, lead_id, from_status, to_status, changed_by_id,
  created_at` — no column to hold a note. **Resolved: drop the note
  entirely.** The lead status-change endpoint (built in package 2.3) takes
  only `{ status }`; `LeadStatusHistory` keeps recording from/to/who/when
  exactly as the schema already supports, with no schema change. D29's own
  wording (the original Day-2-rules approval) never mentioned a note either
  — only the later roadmap brief did — so this also resolves the discrepancy
  in D29's favour.
- **D33** — Package 2.1 (foundations: shared list helper, normalisers,
  duplicate finder, lookups):
  - **Normalisers** (`packages/shared/src/normalize.ts`):
    `normalizeEmail`/`normalizePhone`/`normalizeCompanyName`, pure functions,
    reusable by both the backend (every leads/companies/contacts write) and
    later the frontend (live duplicate hints before submit).
    `normalizeCompanyName` lower-cases, trims, collapses punctuation
    (`. , ' " & ( ) -`) to spaces, then iteratively strips a trailing
    legal-entity suffix from a fixed list (private limited, pvt ltd, pte
    ltd, ltd, llp, llc, pvt, inc, incorporated, corporation, corp, limited,
    co) — iterative because a name can stack more than one ("Acme Corp
    Inc" needs two passes). Returns `null` (never `""`) for blank,
    suffix-only, or missing input, so a normalised column stays genuinely
    empty rather than holding an empty string the database would then have
    to special-case.
  - **`LEAD_STATUSES`/`PRIORITIES`** (`packages/shared/src/lead-statuses.ts`,
    `priorities.ts`): built as `as const` tuples + `z.enum`, **not** TS
    `enum`s like `ROLES` — deliberately, because Prisma's own generated
    `LeadStatus`/`Priority` types are also string-literal unions with
    identical values, so a tuple-derived literal type is directly
    assignable to a Prisma field with no bridge cast needed (unlike `ROLES`,
    which does need `toSharedRole`/`toPrismaRole` — see D25's note on that
    pattern). `OPEN_LEAD_STATUSES` (everything except `CONVERTED`) is a
    separate, smaller tuple — D29: `CONVERTED` is reachable only through the
    Day 3 convert action, never a plain status edit, so the shared schema
    for that edit should structurally exclude it, not just validate it away
    at runtime.
  - **Duplicate finder** (`apps/api/src/lib/duplicates.ts`):
    `findDuplicateCompanies`/`findDuplicateContacts`/`findDuplicateLeads` —
    three explicit functions, not one generic one, because each queries a
    different Prisma model with a different set of normalised columns
    (Company: name only; Contact: email/phone only; Lead: all three — see
    D15's "extra normalised columns" note for why). Each takes an
    `excludeId` (so editing a record doesn't flag itself) and
    `includeArchived` (default false — a match against an already-archived
    record isn't a live duplicate to warn about). When a single row matches
    more than one field, the reported reason prioritises email over phone
    over company name (the more certain identity signal wins). Shared
    response shape: `duplicateMatchSchema` (`packages/shared/src/
    duplicates.ts`) — `{ id, reason }`, deliberately not the `{ error: {...}
    }` envelope, since D29 is explicit that a duplicate warns and never
    blocks.
  - **Shared list-query helper** (`apps/api/src/lib/list-query.ts`):
    `buildOrderBy(sort, fallback)` — the one line of the Users module's
    list-query pattern (`query.sort ? {...} : { createdAt: 'desc' }`) that
    was being hand-written per module, now a single generic helper.
    Deliberately small: `page`/`pageSize`/`sort` parsing and validation
    (unknown field -> 422) already live in `packages/shared`'s
    `pageQuerySchema`/`sortQuerySchema`, and pagination math already lives
    in `apps/api/src/lib/pagination.ts`'s `toSkipTake`/`buildPaginationMeta`
    (both from package 1.4) — this package reuses both unchanged rather than
    replacing them with a new monolithic query builder, per "reuse shared
    helpers instead of duplicating them." `users.service.ts`'s existing
    `listUsers` was left as-is (out of this package's scope) rather than
    retrofitted to use the new helper.
  - **`GET /api/v1/lead-sources`** (new `lead-sources` module): active
    sources only, ordered by `sortOrder` then `name` — not a paginated
    admin list (managing lead sources is P1 per the roadmap). Gated on
    `leads:read` (both roles already have it).
  - **`GET /api/v1/users/options`** (added to the existing `users` module,
    not a new one — it's a `/users` route): id+name of active users for
    owner pickers. Deliberately gated `auth: 'authenticated'`, not
    `users:manage` — every role that can own a record (Staff included)
    needs to populate its own owner dropdown, so this one `/users*` route
    is intentionally *not* Admin-only. Registered before `GET
    /api/v1/users/:id` in `users.routes.ts`, since Express matches routes
    in registration order and `:id` would otherwise capture the literal
    path segment `options`. This required updating
    `tests/users/registry-permissions.test.ts`'s "every `/users*` route is
    403 for Staff" sweep to exclude this one route (now asserted 200 for
    Staff instead, with its own test) — a necessary consequence of adding
    the route, not scope creep.
  - Tests: normaliser unit tests (`tests/shared/normalize.test.ts`,
    including the "stacked suffix" and "different casing/suffix variants
    normalise equal" cases); duplicate-finder tests against a real database
    (`tests/lib/duplicates.test.ts` — match-by-each-field, archived
    exclusion, `excludeId`, cross-organisation isolation, null-input
    no-ops); lead-sources list/sort/isolation/auth-required tests
    (`tests/lead-sources/list.test.ts`); a cross-organisation isolation test
    for `/users/options` added to the existing `tests/users/isolation.test.ts`.
    `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all pass clean
    (149 tests: 124 carried over + 25 new, all `apps/api`; `apps/web`
    unchanged at 16). One lint fix needed:
    `normalize.ts`'s character-class regex had an unnecessary escape on
    `-` (`no-useless-escape`) — removed (a trailing `-` in a character
    class is already literal, no escape needed).
- **D34** — Package 2.2 (Companies and Contacts API):
  - **Response envelope for create/update**: `{ data, duplicates }`, via
    `companyWithDuplicatesResponseSchema`/`contactWithDuplicatesResponseSchema`
    (`packages/shared`) — `duplicates` is always present (an empty array
    when there are none), never folded into or replacing `data`, and never
    the `{ error: {...} }` shape, per D29. `GET` (list and single) responses
    carry no `duplicates` field — only a create or an update can produce a
    new candidate worth surfacing.
  - **`archived` list filter is tri-state via the existing
    `booleanQueryParam`**: omitted or `archived=false` -> only
    non-archived rows (`archivedAt: null`); `archived=true` -> only
    archived rows (`archivedAt: { not: null }`). There is no "both" mode —
    matches the brief's "archived hidden by default."
  - **Archiving an already-archived record (or restoring an active one) is
    a 404, not a no-op or a 409.** Both `archiveCompany`/`restoreCompany`
    (and the Contact equivalents) look the existing row up pre-filtered by
    the state they expect it to be in (`archivedAt: null` for archive,
    `archivedAt: { not: null }` for restore) — a mismatch means "the active
    [or archived] record you asked for doesn't exist," consistent with
    every other cross-organisation/missing-id case in this codebase using
    404 rather than a different status per situation. Covered by a test.
  - **Clearing an optional text field is `""` on `PATCH`, not `null`** —
    `blankToNull` (duplicated once per service file, not shared: it is two
    lines and the alternative was a generic helper fighting Prisma's
    per-model generated types for no real benefit) converts a submitted
    empty string to `null` in the database; omitting the key entirely
    leaves the field untouched. Relation-valued optional fields
    (`companyId`, `ownerId`) instead accept `null` directly (the schemas
    were changed to `.nullable().optional()` specifically so this works —
    `z.uuid()` alone rejects `""`, which would otherwise make "detach the
    owner/company" inexpressible through the API). Both conventions are
    deliberately different because a UUID field has no valid empty-string
    form to overload as "clear," while a free-text field does.
  - **exactOptionalPropertyTypes gotcha**: a `blankToNull` that accepted
    `string | undefined` and returned `string | null | undefined` made the
    conditionally-spread object literal's inferred property type include
    `undefined`, which Prisma's generated `*UpdateInput` types (compiled
    with `exactOptionalPropertyTypes: true`) reject — Prisma distinguishes
    "key present with value `undefined`" from "key absent" and only the
    Zod/application layer is supposed to produce the latter. Fixed by
    typing `blankToNull` as `(value: string) => string | null` and only
    ever calling it from inside a ternary that already narrowed
    `input.field` away from `undefined` — not a runtime bug, a type-level
    one, caught by `pnpm typecheck` before any test ran.
  - **Same-organisation integrity for `ownerId` (Company, Contact) and
    `companyId` (Contact) is enforced in the service**, not left to the FK
    alone: the database's plain (non-composite) FK only proves the id
    exists *somewhere*, not that it belongs to the caller's organisation
    (D13) — a real, reachable gap once Day 2 modules started writing real
    foreign keys, not just a theoretical one deferred to "Day 6" as D13's
    schema-package-era note assumed. `assertOwnerInOrg`/
    `assertCompanyInOrg` (one pair per service file, not shared — same
    reasoning as `blankToNull`) look the referenced row up scoped to
    `organizationId` first and 404 if it isn't found, before the write.
    Covered by cross-organisation tests in both modules.
  - **`lifecycleStatus` is free text, not a fixed enum** — the brief names
    the field on Contact but never enumerates its values (unlike lead
    status/priority, which the database itself constrains with a real
    Postgres enum, D15's "Enum policy"). Defaults to `'ACTIVE'` server-side
    on create, and an empty-string `PATCH` resets it back to `'ACTIVE'`
    rather than to `null` (the column is `NOT NULL` with that default, per
    `SCHEMA-SUMMARY.md`) — a judgment call, flagged here rather than
    silently invented.
  - Tests: full CRUD + archive/restore round-trip for both resources;
    Staff-can-write proof for both (the opposite of the Users module's
    Staff-blocked default, per D29); duplicate-warns-but-still-saves for
    both; blank-clears-to-null; cross-organisation 404s on every mutating
    route plus list-never-leaks; duplicate detection never matches across
    organisations; a company/owner id from another organisation is
    rejected (404) when referenced from Contact/Company create; re-pointing
    and detaching a Contact's company via `PATCH`. `pnpm typecheck && pnpm
    lint && pnpm test && pnpm build` all pass clean (187 tests: 149 carried
    over + 38 new, all `apps/api`; `apps/web` unchanged at 16).
- **D35** — Package 2.3 (Leads API):
  - **Status endpoint is a separate `POST /leads/:id/status`, not part of
    the general `PATCH`** — `updateLeadStatusSchema` takes only `{ status:
    OpenLeadStatus }` (D32: no note field), and `OpenLeadStatus`
    structurally excludes `CONVERTED` as a target (2.1's
    `openLeadStatusSchema`, D33), so submitting `CONVERTED` here is a 422,
    not a runtime check. The complementary "from" direction — a lead that
    is *already* `CONVERTED` — can't be expressed in the type system, so
    `updateLeadStatus` checks `existing.status === 'CONVERTED'` in the
    service and refuses with 409 `CONFLICT` (a state conflict, not a
    validation failure: the request body itself was well-formed). Every
    successful change writes one `LeadStatusHistory` row
    (from/to/who/when) and one audit row, in the same transaction.
  - **`requirement` and `capturedFields` are genuinely unreachable from
    `PATCH`** — not rejected, simply absent from `updateLeadSchema`'s
    shape. Zod's default (non-`.strict()`) object parsing silently strips
    any extra key a client sends for either field, so a `PATCH` containing
    `requirement` succeeds (200) and changes nothing about it — covered by
    a test that asserts the original value survives. This was a deliberate
    reading of "read-only after creation": a 422 would have implied the
    field is forbidden to *mention*, which is stricter than what "read-only"
    means for every other already-set field in this app (e.g. a user's
    `email` is likewise never accepted by `updateUserSchema`, with the same
    silent-strip behaviour, not a special error).
  - **Clearing both contact methods on `PATCH` is a clean 422, not a
    database 500.** The `leads_has_email_or_phone` CHECK (D14/D15) would
    otherwise fire as Prisma's `P2039`, which `error-handler.ts` deliberately
    leaves unmapped (a CHECK violation reaching the handler is meant to
    signal validation that should have been caught earlier — see its own
    comment). `updateLead` computes what the lead's normalised email/phone
    would become *after* applying the PATCH (untouched fields keep the
    existing row's normalised value) and throws a regular `ApiError(422,
    'VALIDATION_FAILED', ...)` itself before the write, if both would end up
    empty. Covered by a test that clears email while phone remains (200),
    then clears phone too (422).
  - **`companyId`/`ownerId`-style "detach via null" pattern from D34 is
    reused for `ownerId` here too** (Lead has no company-link field, so
    only `ownerId` needed it): `.nullable().optional()` in the shared
    schema, `owner: input.ownerId ? { connect } : { disconnect: true }` in
    the service.
  - **`GET /api/v1/leads/:id/status-history`** (new, not explicitly asked
    for in the 2.3 brief, added anyway): a thin read endpoint over the rows
    `updateLeadStatus` already writes. Day 4's planned "timeline" endpoint
    (merging activities + status + stage + conversion history) supersedes
    this eventually, but there's no reason the lead detail UI built in
    2.4–2.6 should have to wait until Day 4 to show status history that
    already exists in the database — cheap to add now, nothing to migrate
    later (Day 4 can fold this data into the richer merged view without
    removing this endpoint).
  - **`GET /api/v1/leads/duplicates`** (the "duplicate check endpoint for
    the create/edit form" the brief asked for): takes raw, not
    pre-normalised, `email`/`phone`/`companyName` query params (normalised
    server-side, same as create/update) plus an optional `excludeId` (so
    the edit form doesn't flag the record against itself). Registered
    before `GET /leads/:id` for the same Express route-ordering reason as
    `GET /users/options` (D33) — `"duplicates"` would otherwise be captured
    as `:id`.
  - **`z.iso.datetime()`** (Zod v4's dedicated ISO-datetime validator, not
    the deprecated `z.string().datetime()`) is used for `nextFollowUpAt`
    and the list's `createdFrom`/`createdTo` — verified empirically
    (`node -e` against the installed `zod@4.6.7`) that its *default* mode
    requires a trailing `Z` (UTC) and rejects both a bare local datetime
    and a `+05:30`-style offset; not widened to `{ offset: true }`, since
    every other timestamp in this app is already UTC
    (`timestamptz` columns, D13's conventions) and a frontend's own
    `Date.toISOString()` already produces exactly this shape.
  - **Same-organisation integrity for `sourceId`/`ownerId`** follows D34's
    `assertOwnerInOrg`/new `assertSourceInOrg` pattern exactly (not shared
    as a generic helper across modules — same reasoning as D34).
  - Tests: full CRUD + archive/restore; email-or-phone requirement on
    create (both directions: phone-only accepted, neither rejected);
    blank-name rejected; cross-org `sourceId` rejected; requirement/
    capturedFields immutability; the clear-both-contacts 422; Staff can
    create/edit/archive (D29); duplicate-warns-but-still-saves; the
    standalone duplicates-check endpoint (including `excludeId`); full
    status-workflow coverage (free movement between open statuses with
    history rows asserted directly against the database, `CONVERTED` as a
    target rejected with an empty history, `CONVERTED` as a starting state
    rejected with 409, an unknown status value rejected, history ordering);
    unknown sort field 422; filters (status/source/owner/priority/date
    range) and search; cross-organisation 404s on every mutating route plus
    list/duplicate-detection leakage. `pnpm typecheck && pnpm lint && pnpm
    test && pnpm build` all pass clean (215 tests: 187 carried over + 28
    new, all `apps/api`; `apps/web` unchanged at 16).
- **D36** — Package 2.3b (small backend fixes, own commit, before Day 2's UI
  packages):
  - **Archive/restore on a record already in that state is now 409, not
    404.** `archiveCompany`/`restoreCompany` (and the Contact and Lead
    equivalents) now fetch the row scoped by organisation only (no
    `archivedAt` filter in the lookup itself), then check its actual state:
    missing or cross-organisation still 404 `NOT_FOUND` (existence is never
    leaked, unchanged); found but already in the requested state is 409
    `ALREADY_ARCHIVED` (archiving an archived record) or `NOT_ARCHIVED`
    (restoring an active one) — a real, named conflict with a clear
    message, not folded into "not found." The one pre-existing test that
    asserted 404 for a double-archive (`tests/companies/crud.test.ts`) was
    updated to 409; equivalent tests were added for Contacts and Leads, and
    a new "missing id still 404, not 409" test guards the boundary between
    the two codes.
  - **Answered (read-only, no schema change): can `activities` hold a
    `NOTE` type for Day 4?** Yes — re-confirmed from `SCHEMA-SUMMARY.md`'s
    enum table and `schema.prisma`: `activity_type` already includes
    `NOTE` alongside `TASK`/`CALL`/`MEETING`, and the
    `activities_done_has_completed_at` CHECK
    (`status <> 'DONE' OR completed_at IS NOT NULL`) already matches the
    roadmap's own Day 4 plan ("notes are created as DONE" — a note would be
    inserted with `status: 'DONE'` and `completedAt` set at creation,
    satisfying the CHECK immediately). This is the same finding D30 already
    recorded before package 2.1; re-verified now because this package's
    brief asked for it again directly. Still nothing to build — Activities
    is a Day 4 module.
  - **Contact's `lifecycleStatus` stays free text and will not appear in
    the Day 2 UI.** Checked the PRD directly (13.1's Contact row names
    "lifecycle status" as a field but, like the roadmap, never enumerates
    its values anywhere in the document) — per the user's explicit rule
    ("if the PRD lists values, make it a fixed set; otherwise leave it and
    do NOT show it in the UI"), it is left as-is in the schema/API
    (already free text, defaulting `'ACTIVE'`, D34) and package 2.5's
    Contact list/form/detail screens will not surface it. Revisit if a
    later phase defines real values.
  - **New approved dependency, `apps/web` only**: `jsdom@31.0.1`,
    `@testing-library/react@16.3.3`, `@testing-library/dom@10.4.2` (a true
    peer requirement of `@testing-library/react`, pinned explicitly rather
    than left to resolve transitively) — all exact-pinned devDependencies,
    for package 2.4's component tests. `@testing-library/user-event` and
    `@testing-library/jest-dom` were deliberately **not** added — neither
    is strictly required for `@testing-library/react` to function (tests
    use `fireEvent`, already re-exported by `@testing-library/react`
    itself, and plain assertions instead of jest-dom's convenience
    matchers), and the approval was scoped to "jsdom and
    @testing-library/react (and its required companions)" specifically.
    `apps/web/vitest.config.mts` sets `test.environment: "jsdom"`
    globally (not per-file) — the two existing pure-logic test files
    (`format.test.ts`, `api-client.test.ts`) pay a small, measured jsdom
    setup cost (`apps/web` test duration rose from under 1s to ~9s, almost
    entirely "environment" time) but need no code change, and a single
    global config is simpler than per-file environment overrides for a
    test suite this size.
  - `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all pass clean
    (219 `apps/api` tests: 215 carried over + 4 new; `apps/web` unchanged
    at 16, now running under jsdom).
- **D37** — Package 2.4 (shared UI building blocks):
  - **`DataTable`** (`apps/web/components/ui/data-table.tsx`): wraps the
    existing `Table`/`TableHeader`/`TableRow`/`TableHead`/`TableBody`/
    `TableCell` (already restyled to the design system in package 1.6),
    rather than reimplementing table markup — server-side paging/sorting
    only (the caller owns the actual query; this renders what it's given
    and reports clicks via `onSortChange`/`onPageChange`), a `filterBar`
    slot, a loading skeleton (one `Skeleton` row per visible row, capped at
    8), an empty state (title + description + one action, per the Table
    README), and an error state with a Retry button. A sortable column
    header is a real `<button>` inside the `<th>` (keyboard-focusable,
    `aria-sort` on the cell) with a chevron icon showing direction, not a
    `<div onClick>`. Row-opens-record is **not** handled by `DataTable`
    itself — per the Table README ("first column is the record name... and
    opens the record"), the first column's own `render` returns a real
    Next.js `<Link>`, which is natively keyboard-accessible, rather than
    adding row-level click/keydown handling for the same behaviour.
  - **`RecordLayout`** (`apps/web/components/ui/record-layout.tsx`): header
    (title, status badge, actions) + a key-fields strip (label/value pairs
    in a bordered `surface` panel) + `Tabs` (reusing the existing, already
    design-system-restyled `Tabs` from package 1.6) — the "consistent
    tabs/sections" the PRD's §13.2 "Record detail experience" asks for
    across Leads/Companies/Contacts/Deals. Built but not yet wired into a
    real page — record detail pages are 2.5/2.6's job; only `DataTable`
    needed real-page proof per this package's brief.
  - **Pickers**: `OwnerSelect` (`components/pickers/owner-select.tsx`)
    wraps the existing `Select` over `GET /users/options` (2.1), with an
    explicit "Unassigned" option mapped to `undefined` — deliberately kept
    to *form* use (a record's own owner field, including clearing it), not
    reused for the Companies list page's owner *filter* (where "no filter"
    and "owner = nobody" are different concepts the same widget shouldn't
    conflate); the list page's filter is a plain inline `Select` instead.
    `CompanySelect` (`components/pickers/company-select.tsx`) is a small
    hand-built async combobox (debounced 300ms into `GET /companies?q=`) —
    no Combobox/Command primitive is installed (`radix-ui` ships `Select`,
    not a command palette), and adding `cmdk` for one picker wasn't judged
    worth a new dependency. Built with `role="combobox"`/`listbox`/`option`
    and arrow-key/Enter/Escape navigation. Not yet wired into a real page
    (the Lead "link to existing company" use case is part of 2.6).
  - **React Compiler ESLint gotcha, found via `pnpm lint`**: `CompanySelect`
    originally used two `useEffect`s to sync local state from a changed
    prop (`value`) and to reset `highlightedIndex` when the debounced query
    changed — both trip `react-hooks/set-state-in-effect`
    ("calling setState() directly within an effect" risks a cascading
    render). Rewritten using React's own documented alternative
    ("adjusting state during rendering" — comparing a tracked previous
    value against the current one and calling `setState` directly in the
    render body, guarded by a condition, with no `useEffect` at all).
    Functionally identical; one fewer render per prop/query change.
  - **`useListUrlState`** (`apps/web/hooks/use-list-url-state.ts`): the one
    generic piece of "filters live in the URL" — parses `page`/`pageSize`
    off `useSearchParams()` and a `setParams(updates)` that merges into the
    query string via `router.replace` (no history entry per keystroke) and
    resets `page` to 1 whenever anything *other than* `page` itself
    changes. Each page still reads its own specific filter values directly
    off the returned `searchParams` — Leads has five filters, Companies has
    one; shapes differ too much to generalise further than page/pageSize.
  - **Proof page: Companies list** (`app/(protected)/companies/`,
    `components/companies/companies-page-client.tsx`) — the one real page
    `DataTable` is wired into per this package's brief. Search (name/email/
    phone, reusing `SearchInput` unchanged), an owner filter (plain
    `Select`, not `OwnerSelect` — see above), an Active/Archived toggle,
    sortable Name/Created columns (the only two fields
    `COMPANY_SORT_FIELDS`, D33/2.2, actually allows — the table's other
    columns are deliberately not marked sortable, since clicking them would
    404/422 against the API). Links to `/companies/new` and
    `/companies/:id` are present but those routes don't exist yet
    (package 2.5) — a deliberate, temporary 404 until then, not an
    oversight. A new "Companies" sidebar entry and top-bar title were
    added; `pageTitle()` in `app-shell.tsx` now also prefix-matches
    (`/companies/:id` → "Companies"), not just the flat exact-route lookup
    from package 1.6 (still noted as a from-the-route-tree improvement to
    make eventually, per that package's own comment).
  - **`ConfirmActionDialog` moved** from `components/users/` to
    `components/ui/confirm-action-dialog.tsx` — it was already fully
    generic (any confirm-then-call-the-API action), just mis-filed under
    the one module that happened to use it first; Companies/Contacts/
    Leads archive-restore (2.5/2.6) reuse it unchanged from its new home.
  - **Component tests** (`apps/web/tests/components/`): `DataTable` (renders
    rows/columns, empty state, error state + retry, loading skeleton,
    sortable-header click, Previous/Next disabled state and page-change
    callback), `SearchInput` (Enter, magnifier click, clear button
    appearing only with text and re-searching empty, whitespace trimming),
    and `OwnerSelect` (the one picker — fetches the right endpoint, renders
    an accessible combobox trigger, and the options query is cached/shared
    rather than refetched on every prop change). **`CompanySelect` was not
    separately unit-tested** — the brief asked for one picker, and
    `OwnerSelect` was chosen as the more reliable one to test in jsdom
    (`CompanySelect`'s debounced async dropdown adds timer-mocking
    fragility a second component test wasn't worth taking on for this
    package); it will be exercised through the Lead form in package 2.6
    instead.
  - **A real `afterEach(cleanup)` was missing for `apps/web`'s component
    tests, found immediately on first run**: `@testing-library/react`'s
    automatic cleanup only self-registers when it detects vitest's
    `globals: true` (not used anywhere in this repo — `apps/api`'s own
    `tests/setup.ts` imports hooks explicitly too, same convention); without
    it, every `render()` within one test file piled up in the jsdom
    document instead of unmounting, so a later test's `getByRole` matched
    more than one element. Fixed with `apps/web/tests/setup.ts`
    (`afterEach(() => cleanup())`) wired into `vitest.config.mts`'s new
    `setupFiles`, mirroring `apps/api`'s existing setup-file pattern rather
    than inventing a new one.
  - **No `@testing-library/jest-dom` or `@testing-library/user-event`
    added** — neither is a true `@testing-library/react` peer requirement
    (tests use `fireEvent`, already re-exported by `@testing-library/react`
    itself, and plain `expect(...).toBe(...)`/`.toBeTruthy()` assertions
    instead of jest-dom's convenience matchers like `toBeInTheDocument`),
    and the approval in this session was scoped to "jsdom and
    @testing-library/react (and its required companions)" specifically —
    see also D36.
  - `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all pass clean
    (249 tests: 219 `apps/api` unchanged + 30 `apps/web`, 14 new).
- **D38** — Package 2.5 (Companies and Contacts UI):
  - **Real PRD/schema conflict found before building the Contact form,
    stopped and asked per instruction**: §13.1 lists "alternate phone
    (optional)" and "preferred communication method (optional)" as Contact
    fields; the actual `contacts` table (Day 1, already-approved schema)
    has neither column. Resolved: drop both, no schema change — the
    Contact form/detail only surfaces fields the schema actually has
    (first/last name, email, phone, job title, department, company, owner,
    location, notes; `lifecycleStatus` stays hidden too, per D36).
  - **Companies use full pages for create/edit** (`/companies/new`,
    `/companies/[id]/edit`); **Contacts use a Dialog**
    (`ContactFormDialog`) for both. Deliberately different: Company has
    ~15 fields including a multi-line address, better served by a page's
    two-column grid (Field README: "group related fields in a two-column
    grid on desktop") than a scrollable modal; Contact has fewer fields and
    is launched from two different contexts (standalone from `/contacts`,
    and "Add contact" on a Company's own Contacts tab) — a dialog needs no
    navigation away from either.
  - **Both forms validate against the *create* schema in edit mode too**
    (not the separate `update*Schema`), submitting the full field set as
    `PATCH`. `updateCompanySchema`/`updateContactSchema` make every field
    optional (so a single-field `PATCH` elsewhere, e.g. the list's inline
    archive, stays valid) — but a *form* always redisplays and resubmits
    every field, and `createCompanySchema`'s only extra requirement
    (`name` non-blank) is correct for editing too. This sidesteps a real
    `react-hook-form`/Zod generic-typing conflict entirely (see below) by
    using one schema, not two nearly-identical ones.
  - **`z.coerce.number()` (`annualRevenue`) breaks a plain
    `useForm<CreateCompanyInput>`, found via `pnpm typecheck`**: Zod v4's
    `ZodCoercedNumber<T = unknown>` defaults its *input* type parameter to
    `unknown` (verified by reading the installed `zod@4.6.7`'s own
    `coerce.d.ts`) — so the schema's pre-validation shape (`z.input`) and
    post-validation shape (`z.output`, `= CreateCompanyInput`) genuinely
    differ for that one field, and `zodResolver`'s inferred `Resolver` type
    stopped structurally matching `Control`/`UseFormReturn<
    CreateCompanyInput>` everywhere a `FormField` used it. First attempt
    (react-hook-form's own documented fix, the 3-generic
    `useForm<TFieldValues, TContext, TTransformedValues>` signature) technically
    worked but left `field.value` typed `unknown` for that one field,
    pushing the problem into every place it was read. Settled on a
    simpler fix: a form-local `companyFormSchema =
    createCompanySchema.extend({ annualRevenue: z.number()...optional()
    })` — swaps just that one field for a non-coercing validator (the
    form's own `Input` `onChange` already converts to a real number via
    `valueAsNumber`, so the field never holds a raw string to coerce from
    anyway), keeping every other field's validator identical to the shared
    schema and the whole form on one ordinary generic.
  - **Duplicate hint on company-name blur has no dedicated backend
    endpoint to call** (unlike Leads' `GET /leads/duplicates`, D35) — adding
    one wasn't judged worth it for a single blur-triggered hint. Reuses the
    ordinary `GET /companies?q=` list endpoint instead: an approximate,
    live, warn-only hint (D29); the authoritative normalised-exact match
    still runs server-side on save regardless, via the existing `{ data,
    duplicates }` response (D34). Not built for Contact fields — only
    Company name was asked for.
  - **Archive/restore reuses `ConfirmActionDialog`** (moved to
    `components/ui/` in D37) from three places per resource: the list row's
    Actions column, and the detail page's header actions — same
    confirm-then-call-the-API shape everywhere, success toasts via
    `sonner`.
  - **New `Textarea`** (`components/ui/textarea.tsx`): no shadcn-generated
    one existed yet; built to the same Field treatment as `Input` (the
    Field README explicitly lists textareas among the components sharing
    "the same height, border, radius and states"). Used for Company's
    `description` and Contact's `notes`.
  - **`stripEmptyOptionalFields`** (`lib/form-utils.ts`): react-hook-form
    initialises every text field to `""`, not `undefined`, so a submit
    always sends a key for every optional field even when left blank. Sent
    as-is, a create endpoint's `?? null` fallback (D34) only catches
    `null`/`undefined`, not `""`, so a blank optional field would be stored
    as a literal empty string instead of `null` — found by reasoning
    through the create path before it shipped, not by a failing test.
    Strips blank keys from the form payload before every Company/Contact
    submit, so "left blank" means the same thing through the UI as it
    already does when calling the API directly.
  - **`CompanySelect` inside `ContactFormDialog`** needs the linked
    company's *name* to display when editing a contact that already has
    one (the form only stores the `companyId`) — fetched via the existing
    `useCompany` hook, gated so `CompanySelect` only mounts once the name
    has actually resolved (a brief "Loading…" disabled input otherwise),
    rather than mounting it early with an empty name: `CompanySelect`'s own
    render-time-sync logic (D37) only re-syncs its input text when the
    *id* changes, not the *name*, so mounting it early with a blank name
    would have left the field stuck blank even after the real name loaded.
  - Staff has the same standing as Admin on every Companies/Contacts
    screen built this package (D29) — no admin-only gating was added,
    unlike the Users module.
  - `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all pass clean
    (249 tests, unchanged — this package was UI wiring over already-tested
    2.2 endpoints; no new automated tests were added, per the brief, which
    asked for manual verification via `MANUAL-TEST-DAY2.md` at the end of
    2.6 instead). New routes confirmed in the build output: `/companies`,
    `/companies/new`, `/companies/[id]`, `/companies/[id]/edit`,
    `/contacts`, `/contacts/[id]`.
- **D39** — Package 2.6 (Leads UI):
  - **`leadCreatableFields` exported from `packages/shared/src/leads.ts`**
    (was a module-private `const`). Needed so `apps/web`'s form-local
    schema override for `estimatedBudget` (the same `z.coerce.number()` /
    `useForm` generic clash as Company's `annualRevenue`, D38) could
    rebuild an object schema from the individual field validators. Unlike
    `createCompanySchema` (a plain `ZodObject`, fixable with `.extend()`),
    `createLeadSchema` is wrapped in `.refine()` for the name+email-or-phone
    rule, and `ZodEffects` has no `.extend()` — re-exporting the
    pre-refine field map was simpler than duplicating ~13 field
    definitions in `apps/web`.
  - **Create and edit use two different form-local schemas, not one
    shared one** (unlike Company/Contact, D38, which validate edits
    against the create schema and PATCH the full field set). Leads'
    `requirement` ("original enquiry") is create-only and read-only after
    that — the roadmap and PRD both treat it as the lead's original
    verbatim enquiry, never edited later — so the edit form has no
    `requirement` field at all, and its schema (`editLeadFormSchema`) omits
    it entirely rather than sending back whatever the create form last
    held. Both schemas `.refine()` the same `emailOrPhoneRefine` check
    against `leadBaseFormFields` (`leadCreatableFields` plus the
    `estimatedBudget` override above).
  - **Duplicate warning reuses the real `GET /leads/duplicates` endpoint**
    (D35) — a genuine contrast with Company's blur hint (D38), which has
    no dedicated endpoint and approximates with `GET /companies?q=`.
    Leads already had a purpose-built, normalised exact-match endpoint
    from the 2.3 API package, so the UI calls it directly on
    email/phone/company-name blur; the warning banner lists each match
    with its reason (email/phone/company name) and a link to the existing
    lead, and never blocks the save — consistent with D29.
  - **Status-change buttons on the lead detail page** render
    `OPEN_LEAD_STATUSES.filter((status) => status !== lead.status)` and
    the whole "Change status" section is omitted once
    `lead.status === "CONVERTED"` — Converted is a Day 3 (lead-conversion)
    feature with no button offered here at all (D29), not merely
    disabled. Every change writes a `LeadStatusHistory` row server-side
    (pre-existing, 2.3) and the detail page's History tab lists them
    newest-first, satisfying the session's "qualifying a lead writes a
    visible history entry" acceptance item.
  - **Original-enquiry panel** renders `lead.requirement` and
    `lead.capturedFields` (an `Object.entries` loop over whatever JSON the
    lead was captured with) as plain read-only text — no PRD field list
    exists for `capturedFields`' shape, so it is displayed generically
    rather than mapped to named labels.
  - **`lib/datetime-local.ts`** (`toDatetimeLocalValue`/
    `fromDatetimeLocalValue`): the lead form's "Next follow-up" field is a
    native `<input type="datetime-local">`, which reads/writes a bare
    local string (`"2026-11-20T14:30"`) with no timezone, while the API
    stores/returns full ISO instants. Small pair of converters isolates
    that mismatch at the form boundary rather than scattering
    `Date`-parsing through the component.
  - **Zod `.refine()` second-argument typing fix**: `{ message, path:
    ["email"] } as const` produced a `readonly ["email"]`, which Zod's
    refine-options type rejects (it wants a mutable `PropertyKey[]`).
    Fixed by dropping `as const` and casting the whole options object to
    `{ message: string; path: string[] }` instead.
  - Sidebar gained a **Leads** entry (`components/app-shell.tsx`), placed
    first — above Companies and Contacts — since leads are the top of the
    funnel; `Target` icon, `"/leads": "Leads"` added to `PAGE_TITLES`.
  - `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all pass clean
    (249 tests, unchanged — same reasoning as D38: this package was UI
    wiring over the already-tested 2.3 Leads API, with manual coverage in
    `MANUAL-TEST-DAY2.md` instead of new automated tests). New routes
    confirmed in the build output: `/leads`, `/leads/new`, `/leads/[id]`,
    `/leads/[id]/edit`.

**D40–D44 were approved on 2026-11-20, after the user's own manual browser
pass through `docs/MANUAL-TEST-DAY2.md` (all five named acceptance items
passed — see `docs/DAY-2-SUMMARY.md`), as package 2.7's scope. They are
recorded here as decisions, but nothing against them is built yet — do not
treat their presence in this file as evidence the behaviour exists.**

- **D40** — Required fields, HubSpot-style minimal (approved, not yet
  built): Company needs only a name. Contact needs a first name plus an
  email or a phone. Lead needs a first name plus an email or a phone, plus
  a source (which should be preselected to a "Manual" source rather than
  forcing an explicit choice — implies a seeded/default lead source named
  "Manual" needs to exist, or the UI needs to treat the first/only source
  as that default; confirm which when building 2.7). Lead priority
  defaults to Medium. Every other field on all three forms becomes
  genuinely optional. Forms mark required fields with `*` and drop the
  `(optional)` suffix entirely (current forms suffix every optional field
  instead — flip the convention). The Company form additionally gets a
  "More details" collapsed section so the core fields (name, plus whatever
  else is judged core) are the only ones shown by default.
- **D41** — Phone rules (approved, not yet built): a country-code select
  (default `+91`) paired with a plain number field, not one free-text
  field. `+91` requires exactly 10 digits starting with 6–9; any other
  country code requires 7–15 digits. Stored as canonical E.164 in the
  existing `phone` column and the existing normalised column (no schema
  change — `normalize.ts`'s `normalizePhone` is the place this logic
  belongs, reused by Company/Contact/Lead alike). Duplicate detection must
  match across formats (i.e. match on the normalised E.164 form, not the
  raw display string — already true architecturally today, just needs the
  new parsing to feed into it correctly). Displayed back to the user
  formatted, not as a raw E.164 string. This strict validation is for
  **manual CRM data entry only** — the not-yet-built website-intake path
  (Day 3+/later) must use a lenient parse and must never reject an
  enquiry over a phone format; do not share one validator between the two
  paths without a mode flag.
- **D42** — New-record forms must always open empty (approved, not yet
  built; root cause not yet confirmed). The user's browser testing on
  2026-11-20 found old field values persisting into a freshly-opened
  create form. The likely cause is Next.js 16's Cache Components feature
  retaining client component state across a client-side navigation to a
  route that looks unchanged (e.g. `/leads/new` visited twice in a row, or
  reached after visiting `/leads/[id]/edit`) — but this is a probable
  diagnosis, not yet verified against the actual code; confirm before
  fixing (likely candidates: a stale `key` on the form's route segment, or
  a `defaultValues` that isn't being reset on mount).
- **D43** — Contacts require an email or a phone (approved, not yet
  built): the same rule Leads already enforce (D29) is added to Contacts,
  which currently accept neither. `createContactSchema`/the contact form's
  `.refine()` need the same shape as the lead form's
  `emailOrPhoneRefine` (2.6, D39).
- **D44** — Two small Leads UI fixes (approved, not yet built): (1) each
  row on a lead's History tab should show who made that status change
  (the actor), not just the from/to statuses and a timestamp — needs
  checking whether `LeadStatusHistory` already records a `changedByUserId`
  or equivalent (it should, given every other audited table in this
  schema records an actor) and surfacing it in
  `useLeadStatusHistory`/the History tab's render; (2) the lead form's
  "provide an email or a phone number" hint should only be visible while
  that rule is actually unmet, not pinned under the Email field
  permanently regardless of whether one has since been filled in.

**D45 — Package 2.7, built 2026-11-20 (items 1–4; item 5 is this
documentation pass).** Closes out D40–D44.

- **Item 1 (D42) — root cause confirmed, not assumed.** `next.config.ts`
  has `cacheComponents: true`, and `/leads/new`/`/companies/new` build as
  fully static routes (confirmed in `pnpm build`'s own route list, `---`). Next's
  own bundled docs (`node_modules/next/dist/docs/01-app/02-guides/
  migrating-to-cache-components.md` → "UI state preservation", and
  `preserving-ui-state.md` → "Forms, inputs, and state") say directly: with
  Cache Components, Next.js hides a navigated-away-from page using React's
  `Activity` ("hidden" mode) instead of unmounting it, so `useState`/
  react-hook-form state survives a revisit — but effect cleanup still fires
  on hide, exactly like a real unmount. Fixed with exactly the pattern those
  docs recommend: a `useLayoutEffect` whose **cleanup** (not its setup)
  unconditionally resets the form to blank defaults, scoped to create mode
  only (`LeadForm`'s `mode === "create"`, `CompanyForm`'s `!company`).
  `ContactFormDialog` (a dialog, not a page) gets the same treatment plus
  force-closing the dialog itself on hide, since Activity can also preserve
  `open: true` with a stale draft, making the dialog reappear already-open
  on a revisit. `leadToFormValues`/`companyToFormValues`/`contactToFormValues`
  were exported (previously module-private) so tests can assert the reset
  target is genuinely blank. True Activity hide/show (same instance, no
  real unmount) cannot be simulated in this environment — this React build
  does not export `Activity` publicly yet, and there is no browser-
  automation tool here — so the new tests use `unmount()` as the nearest
  available proxy for the identical cleanup callback Activity invokes, not
  a full reproduction; flagged as such rather than overclaimed.
- **Item 2 (D41) — phone architecture.** `packages/shared/src/phone.ts`:
  a fixed, closed `COUNTRY_CALLING_CODES` list (default `+91`; a dozen
  common codes — a judgment call, not a complete E.164 list, same spirit
  as D10's seeded pipeline stages); `isValidPhoneNumber` (`+91` = exactly
  10 digits starting 6–9, every other code = 7–15 digits, no further
  shape rule); `phoneFieldSchema` (strict, for the three manual-entry
  create/update schemas — `""` still valid, it's how every optional field
  here already represents "not provided"); `parsePhoneLenient` (reserved,
  unused — for the not-yet-built website intake path, deliberately a
  *separate* function from the strict validator, not a shared one gated by
  a mode flag, so the intake path can never accidentally inherit the
  strict rule). The wire contract is unchanged: `phone` is still a single
  string field end to end — the frontend's new `PhoneInput`
  (`components/ui/phone-input.tsx`) composes a country-code `Select` and a
  plain number `Input` into one canonical E.164 string before it ever
  reaches a schema; `normalizePhone` (lenient, pre-existing, D33) needed no
  change, since a clean E.164 string already normalises correctly. A real
  bug was found and fixed while testing `PhoneInput`: its first draft
  updated its own "last seen value" tracker inside `emit` (the same moment
  it called `onChange`), which made a same-render echo of its own just-
  emitted value indistinguishable from a genuine external prop change —
  stomping the just-typed digit back to blank on every keystroke whenever
  the parent doesn't echo the prop back synchronously (true of this
  project's own react-hook-form usage, not just the unit test that caught
  it). Fixed by only ever updating that tracker from the external `value`
  prop, never from `emit` — matching `CompanySelect`'s actual working
  mechanism (D37) exactly, not just its surface shape. Two pre-existing API
  tests (`tests/leads/crud.test.ts`) that posted a bare, non-E.164 phone
  string directly were updated to send valid E.164, since that's what a
  real client — the frontend — now always sends.
- **Item 3 (D40 + D43).** Company already required only `name` (no schema
  change); the real work was labelling (`*` on every required field,
  "(optional)" dropped everywhere — optional is now the unmarked default)
  and a new `Collapsible` (`components/ui/collapsible.tsx` — not yet in
  `docs/design-system/`, built from its tokens/motion rules per the
  README's own "build it from these tokens, then send it back" closing
  note) holding Company's non-core fields under "More details": collapsed
  on create, and on edit only opens automatically when the company already
  has a value in one of those fields (a judgment call on exactly which
  fields count as "core" vs. "more details" — name/industry/website/email/
  phone/owner stayed visible; legal name/employee size/annual revenue/
  address/description moved under the fold). Lead's Source field now
  preselects the lead source named **"Manual"** (confirmed against
  `apps/api/prisma/seed-lib.ts` — the seed always creates one by that exact
  name, settling the question `NEXT-SESSION-START.md` flagged, without
  needing to ask) via a `useEffect` matched by name, not list position (the
  seed's first/default-sorted source is actually "Website"); guarded so it
  only applies in create mode and only while nothing has been chosen yet,
  so it never overrides an explicit pick and correctly re-applies after a
  D42 reset-to-blank. For D43, `packages/shared/src/contacts.ts` was
  restructured the same way `leads.ts` already was for D39 — an exported
  `contactCreatableFields` map plus a refined `createContactSchema`
  (`ZodEffects` has no `.partial()`, so `updateContactSchema` is built from
  the same field map directly; deliberately **not** given Lead's extra "at
  least one field" requirement, since that was never a rule here and D43
  doesn't ask for one). `contacts.service.ts`'s `updateContact` gained the
  same post-patch email-or-phone guard `leads.service.ts` already has
  (D35) — Contact has no database CHECK for this, so it's a clean
  application-level 422, not a mapped Prisma error. Found, while adding
  this, that **seven** pre-existing test call sites created a contact via
  the API with neither email nor phone (six in `tests/contacts/crud.test.ts`,
  one in `tests/contacts/isolation.test.ts` — a raw `supertest` POST the
  first grep pass missed because it didn't go through the `authed()`
  helper) — each given a plausible email so the test keeps exercising what
  it actually tests, not tripping the new rule incidentally.
- **Item 4 (D44).** `leadStatusHistoryResponseSchema` gained
  `changedByName`, populated by joining `changedBy: { select: { name:
  true } }` in `listLeadStatusHistory` — `LeadStatusHistory.changedById`
  was already `NOT NULL` with a real FK (confirmed before touching
  anything, not assumed), and users are never hard-deleted (only
  deactivated, D25), so no nullable was needed. The lead detail page's
  History tab now reads "by `<name>` · `<date>`, `<time>`". The lead form's
  permanently-visible hint became conditional on `form.watch("email")`/
  `form.watch("phone")` both being blank — the same pattern Contact's
  brand-new equivalent hint was built with correctly from the start in
  item 3 (first-time-right vs. retrofit are different situations, even
  though both end up with the same conditional-hint code shape).
- **Testing summary across the whole package**: 244 `apps/api` tests (25
  new: phone validation and E.164-rejection across all three resources,
  Contact's email-or-phone create/update cases, the status-history actor
  assertion) + 53 `apps/web` tests (23 new: the D42 reset-target and
  cleanup-doesn't-throw tests per form/dialog, `PhoneInput`'s own
  composition behaviour, the "More details" open/closed-by-default cases,
  the Source-preselect cases, the hint-visibility case) = 297 total, all
  passing, verified after every one of the four commits, not just at the
  end.

**Catch-up note (added 2026-11-20, before package 3.3 started):** D46 and D47
below record packages 3.1 and 3.2, which were already built and committed
(`3f08a38`, `f2c59e0`) before this file was updated for them — a genuine gap
between the commits and this log, not a sign either package is unbuilt. Both
entries were written from the actual shipped code (`lead-conversion.service.ts`,
`deals.service.ts`, `pipeline.service.ts` and their routes/schemas/tests), not
reconstructed from memory, and cross-checked against each commit's own message.

- **D46** — Package 3.1 (lead conversion transaction), built and committed
  2026-11-20 (`3f08a38`), the hardest item on the roadmap and built first, per
  the brief. `lead-conversion.service.ts`'s `convertLead` is one
  `$transaction` following the brief's five steps:
  1. `SELECT ... FOR UPDATE` locks the lead row first (`tx.$queryRaw`, the
     same raw-SQL row-lock pattern as the last-Admin rule, D25), so two
     concurrent conversion attempts on the same lead serialise rather than
     race. Refuses with 409 if the lead is already `archivedAt`, already
     `CONVERTED`, or not currently `QUALIFIED`.
  2. **Company** — links `input.companyId` if given (404 if it doesn't exist
     in this organisation), or creates one from the lead's own
     `companyName`/`website`/`industry`. **Judgment call**: if creating and
     the lead has no `companyName` at all, the API refuses with 422
     (`VALIDATION_FAILED`, path `companyId`, "This lead has no company name —
     link an existing company instead") rather than inventing a placeholder
     name — nothing in the brief says what a nameless auto-created company
     should be called, and forcing the caller to pick an existing company
     felt safer than guessing one.
  3. **Contact** — links `input.contactId` if given and fills **only** the
     fields that were empty (`lastName`, `email`+`emailNormalized`,
     `phone`+`phoneNormalized`, `jobTitle`); an existing contact's
     `companyId` is never touched, even when it's empty and a *different*
     company was just linked on this same conversion (proven by a dedicated
     test, `conversion.test.ts`'s "both existing" case, not just asserted in
     a comment). Otherwise creates a new contact under the resolved company.
  4. **Deal** (only when `input.createDeal` is true) — resolves the
     organisation's default pipeline and its first `OPEN`-type stage
     (`getDefaultPipeline`/`getFirstOpenStage`, built here and reused by 3.2),
     copies that stage's probability onto the deal, creates the deal, a
     `DealContact` row (`isPrimary: true`), and the first
     `DealStageHistory` row (`fromStageId: null`). `deal.ownerId`, if given,
     is checked against the organisation before use — the same cross-org FK
     gap D34 already closed for Company/Contact/Lead's owner fields, closed
     here too rather than left open for Deal's first appearance.
  5. Sets the lead to `CONVERTED` with `convertedAt`, writes one
     `LeadStatusHistory` row and one `LeadConversion` row, repoints any of
     the lead's existing activities onto the new contact/company/deal (none
     can exist yet — Activities is a Day 4 module — but the code is written
     to be correct once they do, per the brief), and writes the
     `lead.converted` audit event — all inside the same transaction.
  - `GET /api/v1/leads/:id/conversion-matches` (`leads:read`) is a plain,
    non-blocking read: existing companies by normalised name, existing
    contacts by normalised email or phone, organisation-scoped, archived
    rows excluded — offered as "link to this instead" suggestions in the
    conversion dialog, never a gate.
  - `POST /api/v1/leads/:id/convert` (`leads:write`) is the only route that
    actually performs a conversion; both routes go through `defineRoute`
    like every other route, so the registry audit covers them automatically.
  - `tests/helpers/tenant.ts`'s `createTestTenant()` was extended to also
    create a real `Pipeline` with the same six stages the production seed
    uses (Qualification 10% … Lost 0%, matching D10's seeded set) — every
    Day 3 test needs a pipeline to convert into, and it should look like real
    seeded data, not an arbitrary one-off fixture. Purely additive (new
    fields on the returned tenant object); no existing test needed to change.
  - **Tests** (`apps/api/tests/leads/conversion.test.ts`, 12 new, all
    green): new company + new contact + a deal, with every created row
    checked directly against the database, not just the response shape;
    existing company + new contact, no deal; both existing (the fill-empty-
    only / company-never-overwritten case); non-`QUALIFIED` lead rejected
    (409); already-`CONVERTED` lead rejected (409); archived lead rejected
    (409); **`"a forced mid-transaction failure leaves nothing behind, and
    the original lead and its history are intact"`** — a cross-organisation
    `contactId` fails step 3 right after step 2's company already ran,
    proving the whole transaction rolls back (no orphan company, no
    `LeadConversion` row, the lead still `QUALIFIED` with exactly its
    original one-row status history); **`"two concurrent conversion requests
    on the same lead produce exactly one conversion"`** — `Promise.all` of
    two simultaneous converts resolves to exactly one 200 and one 409, and
    exactly one `LeadConversion` row exists afterward; Staff can convert
    (D29's equal standing); a lead in another organisation 404s; a
    cross-organisation `companyId`/`contactId` is rejected (404), never
    silently linked; the matches endpoint's name/email/phone matching and
    archived-exclusion.
  - `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all pass clean
    (256 `apps/api` tests: 244 carried over + 12 new; `apps/web` unchanged at
    53; 309 total).
- **D47** — Package 3.2 (Deals API, stage moves, close/reopen, pipeline
  summary), built and committed 2026-11-20 (`f2c59e0`), on top of 3.1's
  pipeline helpers.
  - **`dealCreatableFields`** (`packages/shared/src/deals.ts`) deliberately
    excludes `stageId` from the shared field map used by both create and
    update — `stageId` is a create-only convenience (pick a starting stage
    other than the pipeline's default first-open one); every stage change
    *after* creation goes only through the dedicated `POST /deals/:id/stage`
    action, never a plain `PATCH`, the same "this field is create-only, not
    reachable from update" pattern Lead's `requirement` already uses (D35).
  - **`getDefaultPipeline`/`getFirstOpenStage` factored into
    `apps/api/src/lib/pipeline.ts`**, out of 3.1's
    `lead-conversion.service.ts` and reused unchanged by
    `deals.service.ts` — "reuse shared helpers instead of duplicating them"
    (CLAUDE.md), not two copies of the same pipeline-lookup logic. One
    pipeline per organisation in the MVP, per the roadmap ("support one
    configurable pipeline initially"); `getDefaultPipeline` prefers the row
    marked `isDefault` and falls back to any pipeline for the org if that
    flag is ever missing.
  - **Create**: `companyId` is required and checked in-organisation
    (404 if not); `ownerId` defaults to the calling user if omitted;
    `stageId` defaults to the pipeline's first `OPEN` stage, or a
    caller-chosen stage (422 if that stage isn't `OPEN` — a deal can't be
    created directly into Won/Lost); `probability` defaults from the
    resolved stage but is freely editable at creation. Writes the deal's
    first `DealStageHistory` row (`fromStageId: null`) in the same
    transaction as the create, exactly like a lead-conversion-created deal
    does (3.1).
  - **Stage move** (`POST /deals/:id/stage`): refuses a non-`OPEN` target
    stage with 422 ("use close to mark it Won or Lost") and refuses
    outright on a deal that isn't currently `OPEN` with 409 ("a closed deal
    is read-only — reopen it first," `assertDealIsOpen`). **Copies the new
    stage's probability onto the deal on every move**, per the roadmap's own
    D7 decision ("probability is copied from the stage on every stage
    change and can be edited per deal") — this overwrites a probability the
    user had manually edited on the deal; that's the roadmap's documented
    behaviour, not a bug to guard against.
  - **Close** (`POST /deals/:id/close`): `WON` or `LOST`; `LOST` requires a
    `lostReason` from the shared `LOSS_REASONS` enum (`lossReasonSchema`,
    D15) — validated by the schema's own `.refine()`, a 422 before the
    service even runs. Moves the deal into whichever `PipelineStage` has
    `type` matching the close outcome (lowest `position`, in case more than
    one existed — none do today, but the query doesn't assume uniqueness),
    sets `probability` to 100 (Won) or 0 (Lost), sets `closedAt`, and writes
    the stage-history row and a `deal.won`/`deal.lost` audit event, all in
    one transaction. If an organisation somehow has no matching WON/LOST
    stage configured, this is a 500 (`INTERNAL`) — a seed-data integrity
    problem, not something a caller's input could trigger under normal use.
  - **Reopen** (`POST /deals/:id/reopen`, judgment call): only valid on a
    deal that isn't currently `OPEN` (409 "this deal is already open"
    otherwise); returns the deal to the pipeline's **first `OPEN` stage**
    (not wherever it was before closing — nothing is recorded about that),
    with that stage's probability, clearing `closedAt`/`lostReason`/
    `lostNote` and writing a fresh stage-history row. The brief says reopen
    must exist but doesn't say which stage it should land on; "back to the
    start of the pipeline" was simpler and more predictable than trying to
    recall or infer wherever the deal was before it closed.
  - **Closed-deal read-only boundary, and its one deliberate exception
    (judgment call)**: `PATCH /deals/:id`, `POST /deals/:id/stage`, and
    `PUT /deals/:id/contacts` all refuse with 409 on a non-`OPEN` deal
    ("a closed deal is read-only except for reopen" — `assertDealIsOpen`,
    one shared check used by all three). **Archive and restore are
    deliberately NOT gated by this check** — `archiveDeal`/`restoreDeal`
    only look at `archivedAt`, never at `status`, so a Won or Lost deal can
    still be archived or restored exactly like an open one. The roadmap's
    "a closed deal is read-only except for reopen" is read here as "the
    deal's pipeline/commercial fields are frozen," not "nothing can ever
    touch this row again" — archiving is a records-management action (D3,
    "staff may archive and restore business records," already applies
    uniformly to every resource in this app), not a pipeline mutation, so
    excluding it from the closed-deal lock was judged the more consistent
    reading, not an oversight.
  - **`PUT /deals/:id/contacts`** fully replaces the deal's contact set
    (delete-then-recreate inside the transaction, not a diff/patch) and
    marks exactly one contact primary — `primaryContactId` if given and
    present in `contactIds`, otherwise the first id in the list. Every
    `contactId` is checked to exist in the organisation before any write
    (404 if not, all-or-nothing).
  - **`pipeline.service.ts`**: `GET /pipeline/stages` returns the org's
    pipeline stages ordered by `position`. `GET /pipeline/summary` is
    computed **entirely in Postgres** — `COALESCE`/`SUM`/the weighted-value
    multiplication (`value * probability / 100`) all run as SQL over
    `NUMERIC` columns, never recomputed in JavaScript over floats, per the
    brief's own instruction that pipeline totals must reconcile exactly with
    a hand-written SQL check. Returns a per-stage breakdown (count, total
    value, weighted value) across **every** stage including Won/Lost — so a
    Kanban board can show a running total on every column, not just the open
    ones — plus a separate `open` aggregate scoped to `status: 'OPEN'`,
    non-archived deals only.
  - **Found empirically, not assumed**: `Prisma.Decimal` stringifies an
    empty stage's `COALESCE`'d zero as `"0"`, not `"0.00"` — the pipeline
    summary test's own expectations were written to match this directly,
    confirmed by running it, rather than guessed from how Decimal values
    look elsewhere in this app (e.g. `deal.value.toString()` on a real,
    non-zero row does carry the full `14,2` precision).
  - Routes: `GET`/`POST /deals`, `GET`/`PATCH /deals/:id`, `POST
    /deals/:id/{stage,close,reopen,archive,restore}`, `PUT
    /deals/:id/contacts` (all `deals:read`/`deals:write` or
    `records:archive` — the same permission Companies/Contacts/Leads
    archive/restore already use); `GET /pipeline/{stages,summary}`
    (`deals:read`) — all via `defineRoute`, registered in `app.ts`, so the
    route-registry audit covers them automatically like every other route in
    this app.
  - **Tests** (`apps/api`, 19 new, all green): `crud.test.ts` — create
    defaults (stage/probability/owner), a missing `companyId` 422, full
    CRUD plus archive/restore, double-archive 409, the contacts `PUT`
    replacing the set and marking a primary, Staff permissions (D29's equal
    standing extends to Deals), cross-organisation 404 on read and on a
    cross-org `companyId` at create. `stage-and-close.test.ts` — a stage
    move writes history and copies the new stage's probability (overwriting
    a manual edit, confirming the D7 behaviour above is real, not just
    documented); moving to a Won/Lost stage via `/stage` is refused (422);
    closing Lost without a reason is refused (422); closing Won/Lost sets
    probability/`closedAt`/the matching stage with history; a closed deal
    refuses `PATCH`/`/stage`/`/close` again (409) but reopen succeeds and
    restores write access; reopening an already-open deal is refused (409).
    `pipeline.test.ts` — `GET /pipeline/stages` returns all six seeded
    stages in order; `GET /pipeline/summary` is cross-checked against a
    hand-written SQL query built *independently* in the test (a differently-
    shaped query, not a call into the service's own function) across open,
    closed, and archived deals spread across different stages.
  - `pnpm typecheck && pnpm lint && pnpm test && pnpm build` all pass clean
    (275 `apps/api` tests: 256 carried over + 19 new; `apps/web` unchanged at
    53; 328 total).
- **On the five judgment calls named when D46/D47 were approved**: two of
  the five ("a closed, fixed country-code list for phone entry" and "Company
  splits core fields from a collapsed 'More details' section") are **not**
  new to 3.1/3.2 — they're package 2.7's D41 and D40/D45 respectively,
  already fully recorded there. They're noted here only because they were
  named again in the same approval message as the three genuinely new 3.1/
  3.2 calls (company-name-required-to-create, D46; reopen-to-first-open-
  stage and archive/restore-allowed-on-closed-deals, both D47) — not because
  anything about them changed or needed re-deciding.
- **D48** — Package 3.3 (Deals list, forms, detail, close dialogs), built
  2026-11-20. Three backend additions found necessary while building the
  UI, each flagged against the 3.3 brief's pre-approved allowance before
  being built (the fourth — a lead conversion summary on `GET /leads/:id`
  — was deliberately deferred to 3.5, where it's actually consumed, not
  built speculatively now):
  - **`contactId` filter on `GET /deals`** (`packages/shared/src/deals.ts`'s
    `listDealsQuerySchema`): filters via the `DealContact` join table
    (`dealContacts: { some: { contactId } }`) — a deal has no direct
    `contactId` column, unlike `companyId`. Not used by 3.3 itself; added
    now because 3.5's Contact "Deals" tab will need it and the one-line
    schema/service change was trivial alongside the rest of this package.
  - **`GET /deals/:id/stage-history`** (`dealStageHistoryResponseSchema`,
    `listDealStageHistory` in `deals.service.ts`): the Stage history tab's
    data source, same shape and reasoning as Lead's status-history (D35) —
    newest first, with the actor's name joined at query time
    (`changedBy.name`), ids for `fromStageId`/`toStageId` rather than
    names (the frontend already holds the pipeline's stage list from `GET
    /pipeline/stages` and maps ids to names itself, so the history
    endpoint doesn't need to duplicate that join).
  - **A real gap found while building the Contacts tab, stopped and asked
    per instruction** (not covered by the three pre-approved additions):
    the brief asks the Contacts tab to *list* a deal's contacts, but the
    only existing route, `PUT /deals/:id/contacts`, only ever returns the
    state *after* a write — there was no way to read a deal's current
    contacts on first page load. Asked; approved option: extend
    `dealResponseSchema` itself with a read-only `contacts:
    { contactId, contactName, isPrimary }[]` summary (mirrors the
    lead-conversion-summary allowance's own shape), populated by a `Prisma
    include` (`dealContactsInclude`, joining `DealContact.contact.{firstName,
    lastName}`) added to every query that builds a `DealResponse` — create,
    get, update, move-stage, close, reopen, archive, restore, and the list
    endpoint all return the same, always-accurate `contacts` array; a
    freshly created deal correctly returns `contacts: []`, not an absent
    field. `apps/web`'s `DealContactsTab` reads this field directly off the
    `deal` object it already has — no second round trip, no `useQueries`
    fan-out over individual contact ids (the alternative considered and
    rejected when the gap was first found).
  - **`DealForm`** (`apps/web/components/deals/deal-form.tsx`): one shared
    create/edit form, same "validate against the create schema even when
    editing" convention as Company/Contact (D38) — `updateDealSchema` has
    no `stageId` key at all (D47: stage changes only ever go through `POST
    /deals/:id/stage`), so the Stage `Select` is rendered **only in create
    mode**; submitting it anyway in edit mode would be harmless (an unknown
    key is silently stripped, same as Lead's read-only fields, D35), but
    hiding it is more honest about what editing can actually change.
    `value`/`probability` needed the same `z.coerce.number()` →
    non-coercing-override fix as Company's `annualRevenue` (D38) and Lead's
    `estimatedBudget` (D39) — the third time this exact Zod v4 gotcha has
    been hit, not a new discovery. Create mode defaults Stage to the
    pipeline's first `OPEN` stage once stages load and copies its
    probability onto the Probability field (same "preselect a sensible
    default, never override an explicit pick" pattern as Lead's Source,
    D40/D45) — changing Stage before submit re-copies the new stage's
    probability the same way `moveDealStage` does probability as an
    auto-filled *suggestion* once, which the user may then freely edit,
    matching exactly what the API itself does on a real stage move (D47).
  - **`ContactSelect`** (`apps/web/components/pickers/contact-select.tsx`):
    a new async combobox picker, the same hand-built pattern as
    `CompanySelect` (D37) — no second Combobox/Command primitive added for
    one picker. Takes an optional `companyId` to narrow the search (used
    by the Contacts tab, scoped to the deal's own company) but does not
    require the match to belong to that company — a deal's contacts are
    not schema-restricted to its own company's contacts either, so the
    picker doesn't invent a restriction the API doesn't enforce.
  - **`DealContactsTab`**: add/remove/make-primary all go through one
    `replaceContacts(contactIds, primaryContactId)` helper that always
    calls the one real mutation, `PUT /deals/:id/contacts` (full replace,
    D47) — there is no partial add/remove endpoint, so the tab computes
    the next full list client-side (current contacts plus or minus one,
    or the same list with a different `primaryContactId`) before every
    call. Hidden entirely behind the same `status !== 'OPEN'` closed-deal
    check the rest of the detail page actions use (D47) — contact changes
    on a closed deal are blocked in the UI exactly as they already are at
    the API.
  - **`apiPut`** added to `apps/web/lib/api-client.ts` — the first `PUT`
    route this app's frontend has needed; same shape as the existing
    `apiPost`/`apiPatch`.
  - **Detail page actions, closed-deal gating**: Edit, Move stage (a
    `DropdownMenu` listing the pipeline's other `OPEN` stages — not a
    persistent `Select`, since this is a one-shot action, not a stored
    selection), Close as Won (`ConfirmActionDialog`, a plain confirm), and
    Close as Lost (`CloseLostDialog`, new — a reason from `LOSS_REASONS` is
    required before its submit button enables) are all hidden once
    `deal.status !== 'OPEN'`; Reopen appears only then. **Archive/Restore
    are shown regardless of status** — the UI mirrors D47's own backend
    choice exactly, not an independent frontend decision.
  - **Weighted value is computed client-side**
    (`Number(deal.value) * deal.probability / 100`) for the key-facts strip
    display only — the authoritative weighted-value arithmetic for the
    *pipeline* (summed across many deals) still happens entirely in
    Postgres (`pipeline.service.ts`, D47); this is a single-deal display
    convenience, not a second source of truth for anything aggregated.
  - **Testing**: component tests avoid simulating a Radix `Select`
    dropdown's open/pick interaction — consistent with every existing test
    in this repo (`lead-form.test.tsx`'s Source-preselect test only ever
    asserts the trigger's *displayed* text, never opens it) — so "stage
    change pre-fills probability" is tested via the create-mode *default*
    autofill (the same code path `onValueChange` would also run), not a
    simulated manual pick; "Lost dialog cannot submit without a reason" is
    tested by opening the dialog (Radix `Dialog`, not `Select` — no
    established avoidance pattern for that one) and asserting the footer
    button's `disabled` property directly (no `@testing-library/jest-dom`
    in this repo, D37, so no `toBeDisabled()` matcher). 10 new `apps/web`
    tests (`deal-form.test.tsx`, `close-lost-dialog.test.tsx`,
    `deal-detail-page-client.test.tsx`); 4 new `apps/api` tests (the
    `contacts` summary round-trip, the `contactId` filter, and the
    stage-history endpoint's ordering/actor/cross-org cases — the latter
    across its own 3-test file). `pnpm typecheck && pnpm lint && pnpm test
    && pnpm build` all pass clean (279 `apps/api` + 63 `apps/web` = 342
    tests).
- **D49** — Package 3.4 (pipeline board, `@dnd-kit/core`), built
  2026-11-20. New dependency, approved in advance: `@dnd-kit/core@6.3.1`
  (current npm "latest" at the time) in `apps/web` only — confirmed before
  installing (and again on a clean `pnpm install` afterward) that it adds
  no peer-dependency warning against this repo's `react@19.3.1`
  (`@dnd-kit/core`'s own peer range is `react: '>=16.8.0'`). Its own
  internal dependencies (`@dnd-kit/accessibility`, `@dnd-kit/utilities`,
  `tslib`) came along as transitive installs of `@dnd-kit/core` itself, not
  separately chosen — `@dnd-kit/sortable` was deliberately **not** added
  (the approval was `@dnd-kit/core` only); its default keyboard
  coordinate-getter, built into `@dnd-kit/core` itself, is what the
  `KeyboardSensor` uses here, not `/sortable`'s sortable-list-aware one —
  correct for a Kanban board, where collision detection (not list-order
  logic) decides the drop target anyway.
  - **Board/List toggle**: `/deals?view=board` vs. the default
    (`list`/unset) — kept in the URL via the same `useListUrlState`
    mechanism every other filter already uses, so a shared or bookmarked
    link reproduces the chosen view. Switching to Board hides the 3.3 list
    and its filter bar entirely rather than showing both at once.
  - **Columns = the pipeline's `OPEN`-type stages only, in position
    order**, per the brief — Won/Lost never get a column; their
    organisation-wide totals (not per-deal cards) surface in a small
    "Open pipeline" summary bar above the board instead, sourced from
    `GET /pipeline/summary`'s own `open` aggregate (the same endpoint 3.2
    already computes entirely in Postgres SQL, D47 — no new client-side
    aggregation invented here).
  - **Every column runs its own fixed-shape query**
    (`{ stageId, archived: false, pageSize: MAX_PAGE_SIZE, sort:
    "createdAt:asc" }`, no search/sort choice exposed) deliberately kept
    simple and literal so its TanStack Query cache key is predictable and
    referenceable by exact shape from the move-mutation's optimistic
    update — not reusing 3.3's list-page query params (which vary with
    user-chosen filters/sort and would make the cache key a moving
    target). If a column's `meta.total` exceeds what fit in one page (the
    list helper's `MAX_PAGE_SIZE`, 100, D33), a "Showing N of M — open List
    view" note links to the 3.3 list prefiltered to that stage — no new
    endpoint added for this, exactly as the brief specified.
  - **One shared move-mutation** (`useMoveDealMutation`), used by both the
    drag handler and every card's own "Move to…" dropdown — the always-
    present fallback the brief calls for, independent of whether drag
    itself works in the viewer's browser or input method. Follows
    TanStack Query's own documented optimistic-update recipe: cancel the
    two affected columns' in-flight queries, snapshot both, patch both
    caches immediately (move the card, adjust each `meta.total`), call
    `POST /deals/:id/stage` for real, roll back both snapshots on error
    (with a toast), and broadly invalidate `deals` and `pipeline` on
    settle either way — so every other view (the 3.3 list, the deal
    detail page, the pipeline summary) reconciles with the server
    regardless of how precise the optimistic patch was, not just the
    board itself.
  - **Drag mechanics**: `PointerSensor` with an 8px `activationConstraint`
    (the standard dnd-kit mitigation so a plain click on the card's own
    name link, or its dropdown trigger, still registers as a click rather
    than being swallowed by drag-start) plus `KeyboardSensor` with its
    built-in default coordinate getter; `closestCenter` for collision
    detection (built into `@dnd-kit/core`, not a separate import). The
    dragged deal's own data travels on the draggable itself
    (`useDraggable({ id, data: { deal } })`), read back via
    `event.active.data.current?.deal` in the drag-end handler — not
    re-derived from id by searching every column's cache.
  - **Verification limits, stated plainly, per the brief's own time-box
    clause**: the dropdown fallback — the one explicitly required test —
    is proven in `apps/web/tests/components/pipeline-board.test.tsx`
    against a small stateful fake backend (the mocked deal genuinely
    changes stage, or genuinely doesn't on a forced failure, so the same
    assertions hold whether checked against the immediate optimistic
    state or the post-invalidation refetched state): a successful move
    calls `POST /deals/:id/stage` and the card ends up in the target
    column; a failed move rolls back to the original column. Opening the
    dropdown itself needed keyboard activation (`Enter` while focused),
    not a plain `fireEvent.click` — Radix's menu trigger opens on
    `pointerdown` in a real browser, which jsdom's `PointerEvent` support
    doesn't reliably simulate; every Radix trigger also supports keyboard
    activation, so this is a faithful alternative, not a workaround that
    tests something different. **The actual pointer/touch drag gesture
    itself was not, and could not be, interactively verified** — this
    environment has no browser-automation tool (true of every UI feature
    built in this project so far, not new to this package) and the
    project's own dev server, already running on ports 3000/4000 under
    the user's own session, was correctly left untouched rather than
    started a second time to poke at manually. The implementation follows
    `@dnd-kit/core`'s standard, documented usage exactly (the same shape
    as its own official examples), typechecks, lints clean, and builds —
    but "clean and reliable" drag, specifically, is for the user to
    confirm in a real browser per the brief's own time-box clause, the
    same way every other interactive behaviour in this project has always
    needed a human to click through it at least once.
- **D50** — Package 3.5 (Convert dialog and related tabs), built
  2026-11-20. Two backend additions, each matching the brief's
  pre-approved allowance (the lead conversion summary was explicitly named
  as allowed back in 3.3's brief; the `companyName` override was
  explicitly called out in 3.5's own brief as "add it if the convert API
  doesn't already accept one" — it didn't):
  - **`companyName` on `convertLeadSchema`** (`packages/shared/src/
    lead-conversion.ts`): only ever read when `companyId` is absent (i.e.
    creating a new company), and overrides the lead's own `companyName` in
    `lead-conversion.service.ts`'s `convertLead` (`(input.companyName ??
    lead.companyName)?.trim()`). This is what lets the Convert dialog's
    "create new company" field stay editable and required even when the
    lead itself has no company name, rather than the lead dead-ending in
    the service's existing 422 ("link an existing company instead," D46) —
    the 422 itself is unchanged and still fires when *neither* the lead
    nor the request body has a name. Three new tests
    (`tests/leads/conversion.test.ts`): the override creates the company
    with the typed name; the 422 still fires with neither source present;
    and `GET /leads/:id` now returns the conversion summary described
    next.
  - **`conversion` on `leadResponseSchema`** (`packages/shared/src/
    leads.ts`): `{ companyId, contactId, dealId } | null`, for the
    Converted panel's links and conversion date. Deliberately **only
    populated by `GET /leads/:id`** (`leads.service.ts`'s `getLead`, one
    extra `leadConversion.findUnique({ where: { leadId } })` — cheap,
    since a non-converted lead simply has no row), never by `GET /leads`'s
    list rows — no list view needs it, and the list endpoint already
    returns many rows per call, so `toLeadResponse` keeps a default
    parameter (`conversion: LeadConversionSummary = null`) rather than
    forcing every call site to pass one. **Found and fixed one real bug
    while wiring this in**: `listLeads`'s `rows.map(toLeadResponse)`
    passed array `map`'s `(value, index, array)` signature straight into
    `toLeadResponse`'s now-two-parameter signature, silently handing the
    row's numeric *index* to the `conversion` parameter — caught by
    `pnpm typecheck` immediately (a real type error, not just a lint
    nit), fixed by wrapping the call in an explicit arrow function
    (`rows.map((lead) => toLeadResponse(lead))`) — the same class of bug
    `useLeadStatusHistory`/other bare-function-reference map calls in this
    codebase have so far avoided only by accident of having a
    single-parameter signature.
  - **`LeadDetailPageClient`'s Convert action**: a real, clickable
    `ConvertLeadDialog` trigger only when `lead.status === 'QUALIFIED'`
    and not archived; a plain disabled `Button` (title "Qualify the lead
    first") for every other open status; hidden entirely once archived or
    `CONVERTED` — matching the service's own real constraints (D46)
    exactly, not an independent frontend guess. A new "Converted" panel at
    the top of the Overview tab (shown once `status === 'CONVERTED'` and
    `lead.conversion` is present) replaces the "Change status" section
    there, with links to the company/contact/deal and the conversion date;
    the History tab is untouched and still shows every status row,
    including the final `-> CONVERTED` one.
  - **`ConvertLeadDialog`** (`apps/web/components/leads/
    convert-lead-dialog.tsx`): three sections (Company, Contact, Deal),
    each a `ModeToggle` (Link existing / Create new) — not a Radix
    `RadioGroup` (not installed; a two-button toggle, same pattern as the
    3.4 Board/List toggle, needed no new primitive). Defaults are derived
    from `GET /leads/:id/conversion-matches` once per dialog-open session:
    a real match pre-selects "Link existing"; no match defaults to
    "Create new" with the company name prefilled from the lead (editable,
    and empty when the lead has none — this is exactly the gap
    `companyName` above closes). The deal section's Stage is shown as
    plain text (the pipeline's first open stage, from `GET
    /pipeline/stages`) — never editable, matching `convertLeadSchema`'s
    `deal` object, which has no `stageId` field at all.
  - **A genuine race condition found and fixed by this package's own
    tests, not a hypothetical**: the first draft initialised all of the
    dialog's defaults in a `useEffect` keyed on `matchesQuery.data`
    arriving. Because the matches lookup is a real network round trip,
    the effect could — and in the "create-new company requires a name"
    test, reliably did — fire *after* the user had already started typing,
    silently overwriting their input back to blank the instant the
    (by-then-stale) "no match found" default applied. Fixed by keeping the
    three sections entirely unrendered while `matchesQuery.isLoading` is
    true (a "Looking for existing matches…" message shows instead), so
    the user has no field to type into before the one-time initialisation
    has already run and committed. The initialisation itself was also
    moved out of a `useEffect` entirely, onto React's own "adjust state
    during render" pattern (`CompanySelect`/`ContactSelect`'s existing
    convention, D37) — not to fix the race (the loading-gate above does
    that), but because the effect's several direct `setState` calls
    tripped this repo's `react-hooks/set-state-in-effect` lint rule; `
    LeadForm`'s/`DealForm`'s equivalent default-prefill logic avoids this
    rule only because it calls react-hook-form's `setValue` instead of a
    plain `useState` setter, which the rule doesn't track.
  - **No double-submit**: `handleSubmit` checks `if (pending) return;`
    before anything else, and the submit button is also `disabled`
    once `pending` is true — belt-and-suspenders, proven by a test that
    fires two synchronous clicks and asserts exactly one `POST` reached
    the server.
  - **On a 409** (the lead was converted, archived, or moved off
    `QUALIFIED` by someone else since the dialog opened, D46): the banner
    shows the server's own message verbatim, and the lead's detail-view
    query (`[LEADS_QUERY_KEY_ROOT, "detail", lead.id]`) is invalidated so
    the page behind the dialog reflects the lead's real current state —
    the dialog itself is left open rather than auto-closed, since closing
    it would discard the error message before the user could read it.
  - **`DealsTab`** (`apps/web/components/deals/deals-tab.tsx`): shared by
    Company's and Contact's detail pages, reusing `GET /deals`'s
    `companyId`/`contactId` filters (`contactId` was 3.3's own forward-
    looking addition for exactly this, D48) — a bounded, unpaginated list
    (`pageSize: 50`), same spirit as `CompanyContactsTab` (2.5, D38), not
    the full `DataTable` (a handful of deals per record doesn't need its
    own search/sort/paging; the real `/deals` list already covers that
    case). Only Company's tab gets an "Add deal" link
    (`/deals/new?companyId=...`), per the brief — Contact's is read-only.
  - **`DealForm` gained `defaultCompanyId`** (create mode only): prefills
    Company from the `?companyId=` query param `CreateDealPageClient`
    reads via `useSearchParams()` — still editable, just a sensible
    starting point, the same "default, never force" spirit as every other
    prefill in this app. Needed a real `<Suspense>` boundary added to
    `/deals/new/page.tsx` (D26's requirement for any `useSearchParams()`
    caller), which the page didn't need before this package.
  - **Testing**: 3 new `apps/api` tests (the `companyName` override, the
    still-422-without-either-name case, and the `GET /leads/:id`
    conversion-summary round-trip, folded into
    `tests/leads/conversion.test.ts`); 9 new `apps/web` tests across two
    new files (`convert-lead-dialog.test.tsx` — the race-condition fix
    itself, create-new-company-requires-a-name, deal-fields-hidden-when-
    unchecked, double-click-sends-one-request; `lead-detail-page-client.
    test.tsx` — Convert enabled only when `QUALIFIED`, disabled for every
    other open status, hidden once `CONVERTED` or archived, and the
    Converted panel's three links). `pnpm typecheck && pnpm lint && pnpm
    test && pnpm build` all pass clean (282 `apps/api`: 279 carried over +
    3 new; 74 `apps/web`: 65 carried over + 9 new; 356 total).
- **Environment note, not a code decision**: partway through verifying
  this package, Docker Desktop's own engine API started returning a
  blanket 500 Internal Server Error on every command (`docker ps`,
  `docker exec`), independent of anything in this repo — confirmed by two
  separate overlapping `apps/api` test runs left stacked against the same
  `crm_test` database (an avoidable mistake: a background test run was
  re-launched without first confirming the earlier one had actually
  exited), which combined with an already-restarting Docker Desktop
  process (five separate `Docker Desktop.exe` instances observed at once)
  to wedge the engine badly enough that even a plain restart didn't clear
  it — the user resolved it with a full machine reboot. No code, config,
  or container was touched to work around it; verification simply waited
  until the owner's own Docker Desktop was healthy again, then re-ran
  cleanly. Recorded here only so a future session doesn't mistake "the
  background test runner can be re-invoked without checking if the first
  one finished" as safe — on this machine, with this test suite's ~50
  isolated worker processes per run, it visibly is not.

## D51 - Day 4 package 4.0: optional source and decimal text input (2026-11-21)

- Manual lead Source is optional. If `sourceId` is omitted, the API resolves the exact source name `Manual` within the request organisation; an explicit source remains validated against that organisation. The lead form therefore leaves Source blank and has no required marker. No schema change is needed because `leads.source_id` remains non-nullable and receives the resolved source.
- Numeric editing uses text-backed controls so deletion of leading zeroes works, clearing stays empty, and money values remain decimal strings through request validation. The API constructs Prisma Decimal values from those strings; probability remains an integer. This applies to deal value, estimated budget, annual revenue, and probability. Employee size was already a text field that preserves its entered representation and continues to allow ranges such as `51-200`.
- Reconciliation compares the roadmap's independent SQL against authenticated `GET /pipeline/summary`; count, total value and weighted value matched exactly (formatting may omit trailing zeroes). See `docs/reconciliation.md`.
- No dependency, migration, permission change, UI restyling, or website integration.

## D52 — Day 4 package 4.1: activities, timelines and time bounds (2026-11-21)

- Implemented the Activities API and record timelines on the existing activity schema. No migration or index was created; the verified link indexes and partial `(organization_id, assignee_id, due_at)` index already exist.
- Every activity requires an organisation-owned record link; deal-linked activities also link to the deal's company. Notes are created DONE with `completedAt`; completing/cancelling non-open rows returns 409. Assignee defaults to the current user.
- Staff and Admin both use the existing `activities:read` and `activities:write` permissions; the permission table was unchanged.
- Timelines merge activities with lead status and conversion events and deal stage history, newest first; they include a computed next open task/call/meeting.
- `orgDayBounds` and `orgMonthBounds` are the time-boundary helpers, tested around Asia/Kolkata midnight and month change. No dependencies added.
## D53 — Day 4 package 4.2: Today, dashboard and sample seed (2026-11-21)

- `GET /today` uses `activities:read` with scope `mine` by default; `GET /dashboard` uses `dashboard:read` with scope `all` by default. Admin and Staff retain their existing permissions.
- Dashboard metric definitions are the owner's approved roadmap table: selected-range lead cohort metrics, open-deal pipeline as an unfiltered snapshot, won/lost and revenue by `closedAt`, win rate among closed deals, overdue task/call/meeting count before the organisation's local day start, and six local-month won-revenue buckets. Every metric excludes archived records; scopes use lead/deal owner and activity assignee.
- Money aggregations stay in PostgreSQL NUMERIC. Existing pipeline summary logic accepts an optional owner filter and is reused for the dashboard pipeline breakdown. `orgDayBounds`/`orgMonthBounds` remain the sole boundary helpers.
- Independent test SQL covers every KPI, source/status breakdowns, pipeline stages, monthly revenue and recent activity for all/mine, one-day and empty ranges, empty organisations, and cross-organisation isolation.
- Added `pnpm db:seed:sample`: local fictional sample records are found-or-created, dates are relative to now, three tasks are overdue, repeat execution preserves counts, and the script refuses `NODE_ENV=production`. No new dependency, schema migration or permission change. Day 4 UI is intentionally outside this prompt.
- Follow-up link correction (`a42b506`): recently updated deals link to `/deals` without a status filter so Won and Lost deals remain reachable; NEW-lead links retain the owner filter for `scope=mine`.

## D54 — Day 4 package 4.2b: close backend gaps (2026-11-21)

- Added computed `nextActivity` to `GET /leads/:id` and `GET /deals/:id`: the earliest open task/call/meeting, including overdue items, with `type`, `subject`, `dueAt` and organisation-local `isOverdue`; done, cancelled and notes do not qualify. Each detail request performs one scoped activity lookup; list responses omit the summary.
- Added shared-Zod `dueFrom`, `dueTo` and `overdue=true` activity-list filters. Due bounds are inclusive and validated in order. Overdue means an open task/call/meeting with `dueAt` before `orgDayBounds(now, timezone).start`; `now` is injectable at the service boundary. Existing assignee, status, type and linked-record filters remain; `dueAt` was already sortable.
- Fixed monthly won-revenue bucket anchoring to use the organisation's local year/month at month transitions.
- Expanded tests for fixed-clock overdue membership through the endpoint, lead/deal next activity, contact/company/deal timelines and mixed history ordering, Staff access to Today/dashboard, cross-organisation Today records, empty dashboard auxiliary SQL comparisons, and the dashboard month transition.
- Extended the idempotent sample seed with a due-today task, a meeting today and meetings in the next 7 days, a NEW lead owned by the demo Admin, and an open closing-soon deal with no open activity. It continues to use found-or-create only and refuses production. No schema/migration, dependency or permission change.
- Final root verification: 294 API + 75 web tests (369 total), across 55 API and 16 web test files; typecheck, lint and build passed. Lint retains three existing React Hook Form warnings.

## D55 — Day 4 package 4.3: Activity composer and record timelines (2026-11-21)

- Reuse one `ActivityComposer` and one `RecordTimeline` on Lead, Contact, Company and Deal details. The composer defaults to Task and the current user, links to the current record, uses Task/Call due date-time and Meeting start/end date-time fields, and keeps priority, assignee and description available. Notes have no due-date control; the existing API stores them as DONE. The type picker is an accessible tablist with arrow/Home/End keyboard navigation.
- Each Timeline tab fetches pages of ten from the existing timeline endpoint and offers Load more. Open activities can be completed or cancelled; completing or creating an activity invalidates the timeline and the affected detail query so `nextActivity` refreshes. Lead and Deal key-facts strips show the existing API `nextActivity`, including the dot-and-word Overdue badge.
- **Completion actor and time:** the Activity row stores `completedAt` but not the completing user. The existing `activity.completed` AuditEvent stores the actor. The timeline service now performs one organisation-scoped lookup for the page's activities' completion audit events and includes `status`, `completedAt` and `completedByName` as optional timeline-entry fields. This is a read-only response enrichment; no schema, route, permission or dependency changed. The API test proves the completing user's name and timestamp appear.
- **Design/test choices:** keep the existing Lead History and Deal Stage history tabs as dedicated views while adding the merged Timeline tab; this preserves existing page behavior and keeps the combined chronology distinct. New tests: `apps/api/tests/activities/activities.test.ts` (completed actor/time in timeline) and `apps/web/tests/components/activity-composer.test.tsx` (4 cases: selected type/record link, Note with no due date, completion refresh and actor/time display, overdue label). Root counts are 295 API + 79 web = 374 (55 API and 17 web test files).
- Sequential verification passed: `pnpm typecheck`; `pnpm lint` (three existing React Hook Form warnings); `pnpm --filter api test` (295); `pnpm --filter web test` (79); `pnpm build`. No browser was started, so actual theme rendering, focus order and browser console remain for the manual Day 4 check.

## D56 — Day 4 package 4.4: My Tasks and Today workspace UI, resumed from a half-built handoff (2026-11-23)

- **Starting state, audited before trusting it.** A prior tool's session had left package 4.4 uncommitted and half-built: an `apps/web/app/(protected)/tasks/` page and `components/tasks/tasks-page-client.tsx` (untracked), plus uncommitted edits to `activities.service.ts` (a `priority` list filter), `workspace.service.ts` (Today items' `href` changed from a filtered-list link to a direct per-record link, with new `recordType`/`recordId` fields), `activity-composer.tsx` (a new `onCreated` callback), `app-shell.tsx` (Today/My Tasks nav entries — linking to a `/today` route that did not exist), and the matching `packages/shared` schema changes. `docs/PROJECT-STATE.md` and `docs/decisions.md` were checked and were **not** actually edited for 4.4 despite the handoff prompt's claim — `git status` showed them untouched, so no doc correction was needed on that point.
- **Kept, after verifying against the brief**: the `priority` filter and the Today href/`recordType`/`recordId` change. The latter is exactly what this package's own brief requires ("a link to open each record") — the previous filtered-list hrefs (e.g. `/activities?type=TASK&status=OPEN`) could not satisfy that, since this app has no activity-detail page. The existing `tests/workspace/workspace.test.ts` assertions still expected the old hrefs and would have failed outright; they are corrected here, with `recordType`/`recordId` assertions added, rather than left broken or reverted.
- **Not kept as found**: `tasks-page-client.tsx` was rewritten rather than finished in place. It did not reuse `DataTable`, used raw enum text in `Badge`s instead of the existing `priorityLabel`/`priorityBadgeVariant` helpers, hand-rolled the Open/Overdue/Done switch instead of the shared `Tabs` primitive already used for every other in-app tab, and imported a `formatDateTime` from `lib/format.ts` that does not exist there (only `formatDate`/`formatTime`) — this alone would have failed `pnpm typecheck`. The rewrite reuses `DataTable`, `Tabs`/`TabsList`/`TabsTrigger`, and `priorityLabel`/`priorityBadgeVariant`, and adds a new `apps/web/lib/activity-presentation.ts` (`activityTypeLabel`, `activityStatusLabel`/`activityStatusBadgeVariant`) mirroring the existing `lead-presentation.ts`/`deal-presentation.ts` pattern — no prior file in this repo already provided activity type/status labels, so this is new, not a duplicate.
- **`/today` did not exist at all** — only the sidebar links to it did. Built from the brief: one card per `GET /today` section (Overdue, Tasks due today, Meetings this week, New leads, Deals closing soon, Deals with no next activity, Recently updated deals), a Mine (default)/All scope toggle kept in the URL via the existing `useListUrlState` hook, a Complete action on the two task sections only (per the brief's wording — not on meetings), and an "Add follow-up" quick action on every row that names a record. The new `AddFollowUpDialog` (`components/activities/add-follow-up-dialog.tsx`) is a controlled `Dialog` reusing the existing `ActivityComposer` unchanged apart from its new `onCreated` prop, which it uses to close itself on success — this is what the prior session's otherwise-orphaned `onCreated` addition to `ActivityComposer` was for, and the only piece of that file's diff this package actually needed.
- **A real cross-closure TypeScript narrowing issue, caught by `pnpm typecheck` before it shipped**: `today.data` guarded by `today.data &&` in JSX does not stay narrowed inside a `.map()` callback's separate function scope. Fixed by extracting a `TodaySections` component that receives the already-narrowed `data` as a typed prop, rather than threading a non-null assertion through the closure.
- **A jsdom-only test finding, not a product bug**: Radix's `Tabs.Trigger` activates on `mousedown`/`focus`, not `click` (confirmed by reading `@radix-ui/react-tabs`'s own source) — `fireEvent.click` in a test silently did nothing. Tests use `fireEvent.mouseDown`, the same class of jsdom/Radix pointer-event gap already recorded for the pipeline board's dropdown in D49. Because jsdom's `mousedown` also triggers `focus`, and Radix's trigger calls `onValueChange` from both handlers, the test asserts on the *last* navigation call, not an exact call count.
- **Docker Desktop needed a manual restart** before the API test suite could reach `crm_test` (same as the documented §4 startup note — it was not already running at session start); no code or configuration was touched to work around it.
- **Testing**: 1 new `apps/api` test (`GET /activities?priority=`), plus corrected/extended assertions in `tests/workspace/workspace.test.ts`; 8 new `apps/web` component tests (`tasks-page-client.test.tsx` ×5, `today-page-client.test.tsx` ×3). `pnpm typecheck && pnpm lint && pnpm --filter api test && pnpm --filter web test && pnpm build` all pass clean (296 `apps/api`, 87 `apps/web`, 383 total). Lint retains the same three pre-existing React Hook Form warnings. No schema, migration, permission, or dependency change. Browser/theme/focus/keyboard checks remain unverified — no browser was launched.

## D57 — Day 4 package 4.5: dashboard on Home (2026-11-23)

- **Loaded the `dataviz` skill before writing any chart code**, per its own trigger condition (any chart, in any library). Its method — pick the form, assign colour by job, validate, mark specs, hover layer, accessibility pass — was followed, but the colour-validation step was satisfied by reusing this project's own already-published, already-contrast-checked design tokens (`--data-1`..`--data-6`, `--success`/`--warning`/`--danger`/`--info`/`--accent`, documented and contrast-checked in `docs/design-system/README.md` §2) rather than running the skill's palette validator against a newly invented palette — there is no new palette here, only tokens this repository already ships and has already vetted.
- **Four single-series bar charts**, each a `DashboardBarChart` (new, `components/dashboard/dashboard-bar-chart.tsx`): leads by source (plain `--data-1`), leads by status (coloured per bar by `leadStatusChartColor`, a new helper in `lead-presentation.ts` reusing the exact same tone mapping `leadStatusBadgeVariant` already uses for the Leads list's status badges — status colour reused for literal status data, not repainted onto an unrelated series), pipeline by stage (`--data-6`, `OPEN`-type stages only, matching the Kanban board's own Won/Lost exclusion, D49), and monthly won revenue (`--success`, since it is specifically *won* revenue). One axis each; no dual-axis chart. Colours are passed as literal `var(--token)` strings straight into Recharts' `fill` props — confirmed this resolves correctly as a CSS custom property on an SVG presentation attribute in a browser, and (being the same string in both themes' stylesheets) repaints automatically on the light/dark toggle with no JS theme-detection logic needed.
- **Accessibility**: each chart is a `<figure aria-label>` with the actual `ResponsiveContainer`/`BarChart` marked `aria-hidden` (it is decorative/duplicate) and a `sr-only` `<table>` carrying the same label/value rows for screen readers — this is also what made the chart content testable in jsdom, where Recharts' `ResponsiveContainer` renders at zero width/height (no `ResizeObserver` in jsdom; confirmed by reading `recharts`' own source — it checks `typeof ResizeObserver === 'undefined'` and simply skips observing rather than throwing, but the chart itself still has no real layout to assert against). Tests query the hidden table's text, not the SVG.
- **KPI cards**: a new `StatCard` (`components/ui/stat-card.tsx`) built from `docs/design-system/components/StatCard/README.md` + `bundle.css` (`.gs-card`/`.gs-stat-label`/`.gs-stat-value`), no delta line (the dashboard API has no prior-period comparison to show one against). The brief names nine KPI cards; the StatCard README caps a dashboard at six — logged as a direct conflict resolved in the brief's favour (the PRD/roadmap's literal, explicit field list is the source of truth over a general design-system guideline, per `CLAUDE.md`), not silently decided either way.
- **Date range**: "This month" (default) omits `from`/`to` entirely, relying on the existing server-side organisation-month default (D53); "Last 30 days" computes an explicit `from`/`to`; "Custom range" exposes two date inputs, the same pattern as Leads' `createdFrom`/`createdTo` (D38) — plain browser-local dates, not organisation-timezone-converted, matching that existing convention rather than inventing a stricter one just for this screen.
- **A real `react-hooks/purity` compiler error, caught by `pnpm lint` before it shipped**: computing the 30-day window called `Date.now()` directly in the render body, which the installed React Compiler ESLint plugin (`validateNoImpureFunctionsInRender`) flags as an error — confirmed by reading the compiler's own shape table, which marks only `Date.now`/`Math.random`/`performance.now` as impure (a `new Date(someNumber)` constructor call is not flagged). Fixed by reading "now" once via `useState(() => new Date())`'s lazy initializer — React's own documented escape hatch for exactly this case — and deriving the 30-day bounds from that captured value instead of calling `Date.now()` inline.
- A `DashboardResponse` type was added to `packages/shared` (`workspace.ts`/`index.ts`) — the schema already existed from package 4.2 (D53); only the inferred type alias the frontend needs to import was missing, the same gap `TodayResponse` had before this package. `activityRecordHref` (lead/contact/company/deal link resolution) was promoted from a private helper duplicated once already (`tasks-page-client.tsx`, package 4.4) into the shared `activity-presentation.ts`, and `/tasks` was updated to import it instead of keeping its own copy — reuse found and fixed while building the dashboard's own "Recent activity" list, which needed the identical logic.
- **Testing**: 4 new `apps/web` component tests (`dashboard-page-client.test.tsx`) — every KPI value renders from the response; every chart's hidden table and the recent-activity list render correctly for an empty range with zeroed KPIs; the scope toggle defaults to `all` and clicking Mine updates the URL; the Last-30-days range computes a real 30-day `from`/`to` window. No `apps/api` change this package (the dashboard endpoint and its metrics were already built in 4.2/4.2b). `pnpm typecheck && pnpm lint && pnpm --filter api test && pnpm --filter web test && pnpm build` all pass clean — **296 `apps/api` + 91 `apps/web` = 387 total**. Lint retains the same three pre-existing React Hook Form warnings. No schema, migration, permission, or dependency change (`recharts@3.11.0` was already pinned in package 4.3's prep commit, `064a0f7`, and used here for the first time, unchanged). Browser/theme/focus/keyboard checks, and an actual look at the rendered charts, remain unverified — no browser was launched.

## D58 — Package 4C, Part A: how the staging API actually targets the `sales` schema (2026-11-23)

- **The task.** A new Supabase project ("growspark-workspace", Mumbai) will host staging, shared later with two other apps. This app must live only in a schema called `sales`, connecting as a role `sales_app` that can create objects only there (no `CREATEDB`/`CREATEROLE`/`CREATE EXTENSION`, no `CREATE` on `public`). Local dev/test must keep using the default (`public`) schema, unchanged, switched on only by an env var for staging.
- **Local stand-in used for every test below**, since the real Supabase role/pooler/TLS cannot be reached from here: a throwaway database (`crm_staging_sim`) in the existing local Docker Postgres, with a non-superuser role `sales_app_sim` (`rolsuper=f`, `rolcreatedb=f`, `rolcreaterole=f`, `rolbypassrls=f`, confirmed by query) owning only a `sales` schema it created (`CREATE SCHEMA sales AUTHORIZATION sales_app_sim`), with no `CREATE` privilege on `public` (confirmed via `has_schema_privilege`). **Neither this stand-in nor its findings prove anything about the real Supabase project's actual TLS handshake or session-pooler behaviour — only that this app's own SQL and Prisma usage do not require privileges `sales_app` won't have, and that the schema-targeting mechanism below is real and tested, not assumed.**
- **No migration needs a privilege `sales_app` won't have.** Checked every statement in `prisma/migrations/20261118202744_init/migration.sql`: no `CREATE EXTENSION`, no `CREATE DATABASE`, no superuser-only statement. UUIDv7 ids are generated client-side by Prisma (the `id` column is a plain `UUID NOT NULL` with no server-side `DEFAULT`), not by a database function — so there was never a `pgcrypto`/`uuid-ossp` dependency to worry about. `prisma migrate deploy`, run as `sales_app_sim` with `?schema=sales` on the connection string, applied cleanly; all 19 tables and `_prisma_migrations` landed in `sales`, nothing in `public` (confirmed via `information_schema.tables`).
- **The `?schema=` URL param only steers `migrate`, not the runtime Client — tested three ways, all failed before the real fix was found.** With `@prisma/adapter-pg` (this app's driver, not Prisma's classic binary engine): (1) `?schema=sales` in `DATABASE_URL` alone — the Client still queried `public.organizations` and failed; (2) a role-level `ALTER ROLE sales_app_sim IN DATABASE crm_staging_sim SET search_path = sales` — confirmed working for raw `pg.Pool` and plain `psql` (both correctly saw `search_path = sales` and could query unqualified `organizations`), but the Prisma Client *still* failed the same way; (3) regenerating the Prisma Client itself with `DATABASE_URL` pointed at `?schema=sales` — still failed. Prisma's TypeScript query compiler does not consult the connection's `search_path` or the URL at all for schema-qualifying generated SQL; absent other configuration it hardcodes `public`.
- **Confirmed fix: `@prisma/adapter-pg`'s own `schema` constructor option** (`PrismaPgOptions.schema?: string`, "the name of the schema to use in generated queries" — found by reading the adapter's shipped `.d.ts`, not guessed). `new PrismaPg(pool, { schema: 'sales' })`, with the role-level `search_path` reset back to default first (so only this option was doing the work), correctly read, wrote, and deleted rows in `sales.organizations` and never touched `public`. This needed **no change to `schema.prisma`** — not Prisma's `multiSchema` feature, which was tested as a fallback and does work (confirmed: `schemas = ["sales"]` on the datasource plus `@@schema("sales")` on all 26 models/enums produces a client that correctly targets `sales`) but bakes the schema name statically into the generated client, which would have forced a second, parallel-generated client and build step just to keep local dev on `public`. The adapter option needs none of that: `apps/api/src/db/prisma.ts` passes `env.DATABASE_SCHEMA ? { schema: env.DATABASE_SCHEMA } : undefined` — unset (local dev/test) behaves exactly as before, set (staging) retargets the same generated client with no rebuild.
- **Chosen mechanism, in 3 lines**: DATABASE_URL's `?schema=sales` query param steers `prisma migrate deploy` (and where `_prisma_migrations` lands); `DATABASE_SCHEMA=sales`, read by `apps/api/src/db/prisma.ts`, is passed as `@prisma/adapter-pg`'s own `schema` option and steers every runtime query; both are env vars, both no-ops when unset, no `schema.prisma` change. TLS and the real session pooler remain unverified until the real Supabase commands run (Part C stop point).

## D59 — Package 4C, Part B: DATABASE_SCHEMA/URL consistency guard and the local-only database-host guard (2026-11-23)

- **New, independently-testable pure functions** in `apps/api/src/lib/database-config-guards.ts`: `checkDatabaseSchemaConsistency(databaseUrl, databaseSchema)` and `checkLocalDatabaseHost(databaseUrl)`, each returning `null` or a message string — no `process.exit` inside either, so tests call them directly instead of simulating process termination.
- **DATABASE_URL's `?schema=` and DATABASE_SCHEMA must always agree** (direct instruction, 2026-11-23): wired into `envSchema`'s `.superRefine` in `src/env.ts`, so a mismatch fails Zod validation — and therefore `loadEnv()`'s existing process.exit(1) path — with a message naming both values (schema names, never secrets) and `path: ['DATABASE_SCHEMA']`. This is a pure function specifically so the same check can be reused, unchanged, by the Part C staging scripts, which load `.env.staging.local` directly and never import `src/env.ts` at all.
- **Local dev and test must refuse to start against a non-local DATABASE_URL** (direct instruction, 2026-11-23, scoped to local dev/test only after the user caught that an unscoped version would also block the staging scripts and the Render production runtime): wired into the same `.superRefine`, gated on `value.NODE_ENV !== 'production'`. Accepts `localhost`, `127.0.0.1`, `::1`. Never runs for `NODE_ENV=production` (Render genuinely connects to Supabase) and never runs for the staging scripts (they never import `src/env.ts`), so no exemption flag or special-casing was needed in either of those — they are exempt by construction, not by a bypass someone could leave enabled by accident.
- **`env.ts` now exports `parseEnv(raw)`** (the schema's `safeParse`, unwrapped from the process.exit-on-failure wrapper) specifically so tests can assert on validation outcomes, including both guards above, without actually terminating the test process. `loadEnv()` (still the module's only side-effecting call, still building the exported `env` singleton) now calls `parseEnv(process.env)` internally instead of duplicating the `safeParse` call.
- **Everything else Part B asked for already existed before this package and needed no change**, verified by reading the code rather than assumed: the allowed-origin env var (`ALLOWED_ORIGINS`, already used in `middleware/csrf.ts`'s Origin check, already tested in `tests/middleware/csrf.test.ts`); Secure cookies gated on `NODE_ENV === 'production'` (`lib/cookies.ts`, already tested in `tests/auth/login.test.ts`); and env validation that names the failing variable but never prints its value (`loadEnv()`'s existing error-printing loop only ever joins `issue.path` and `issue.message`, never the raw env value — confirmed by reading it, and the new guards' own messages follow the same rule, asserted directly in `database-config-guards.test.ts`: a rejected non-local `DATABASE_URL` names the host but not the credentials in the same connection string).
- **Testing**: 11 new tests in `tests/lib/database-config-guards.test.ts` (both guard functions, agreement/disagreement/unset cases, unparsable-URL cases, and the no-credential-leak assertion) and 8 new tests in `tests/env.test.ts` (the full `parseEnv` wiring: valid minimal config, both guards' failure and success paths, and the production bypass of the local-host guard). `pnpm typecheck` and `pnpm lint` clean on every changed/new file; full `apps/api` suite re-run after the `env.ts`/`db/prisma.ts` change — **296 + 19 new = 315 passing**. No schema, migration, permission, or dependency change.

## D60 — Package 4C, Part B: TRUST_PROXY on Render closes the D21/D23 "revisit at deployment" note (2026-11-23)

- **D21/D23 left one open question**: real per-client-IP rate limiting was deferred pending "the actual network path in front of both apps," once known at deployment. That path is now known: Next.js's `rewrites()` proxy (browser → Next.js on Render → Express API on Render, two separate Render services) — the same mechanism already measured in D21, which forwards neither `X-Forwarded-For` nor `X-Forwarded-Proto`, regardless of which platform runs it. Render's own edge network sits in front of each service and does set real forwarding headers for a request that reaches that service directly, but Next's rewrite still breaks the chain one hop further upstream before Express ever sees it — so a browser request's real IP still never reaches Express through this path on Render, exactly as it doesn't locally.
- **Conclusion: `TRUST_PROXY` stays `false` on Render too — no code change, closed by documentation.** Grepped the whole of `apps/api/src` for anything that reads `req.secure`/`req.protocol`/`X-Forwarded-*` directly: nothing does (the only hits are D21's own code comments). Nothing in this codebase would behave differently with `TRUST_PROXY` set to a hop count on Render, and setting one would trust a header this specific deployment topology gives no genuine reason to trust. Real per-browser-IP limiting still needs a different network path (a reverse proxy in front of both apps that Next is also configured to forward through) and is still deferred, not abandoned — unchanged from D23.
- Documented in `docs/STAGING.md` (Part D) as the value to set (`TRUST_PROXY=false`) and why, rather than leaving a future reader to wonder if it was simply forgotten.

## D61 — Package 4C, Part A completion: connection pool size and TLS CA support (2026-11-23)

- **`DATABASE_POOL_MAX`**, new optional env var, default 10 (`pg.Pool`'s own built-in default — local dev's behaviour is unchanged whether this var exists or not). `apps/api/src/db/prisma.ts` passes it straight through as `new Pool({ ..., max: env.DATABASE_POOL_MAX })`. Staging sets it to 5, per the original brief ("Keep the connection pool small and configurable... because the free tier has few connections").
- **`DATABASE_SSL_CA`** (new, optional) and **`DATABASE_SSL_REJECT_UNAUTHORIZED`** (new, optional, "true"/"false" string only — explicitly not `z.coerce.boolean()`, which coerces via JS's `Boolean(value)` and would make the literal string `"false"` parse as `true`, exactly backwards for a flag whose whole purpose is to default to off). Implemented in a new, independently-testable pure function, `resolveDatabaseSsl()` in `apps/api/src/lib/database-ssl.ts`: unset in local dev (returns `undefined` — no TLS config passed to `pg` at all, same as before this package); `DATABASE_SSL_CA` in staging — a file path or pasted PEM content (detected by whether the value starts with `-----BEGIN`) — verifies Supabase's certificate chain properly; `DATABASE_SSL_REJECT_UNAUTHORIZED=false` is a deliberately insecure escape hatch, off by default, only for if certificate verification cannot be made to work some other way. **Not used today** — nobody has set it, and doing so for real should get its own decisions.md entry at that time explaining why verification couldn't be made to work, not just point back to this one.
- **A CA file that cannot be read fails loudly with a clear message naming the path**, not a bare Node `ENOENT` deep inside a TLS handshake — wrapped in `src/lib/database-ssl.ts` with the original error attached as `cause` (satisfies this repo's `preserve-caught-error` lint rule, caught by `pnpm lint` before it shipped).
- **Still cannot be verified against the real Supabase session pooler or its actual certificate chain from here** — `resolveDatabaseSsl()` itself is fully unit-tested (pasted PEM, a real file on disk via a temp directory, a missing file's error message, and the `rejectUnauthorized: false` precedence over a CA value), but TLS behaviour against the genuine remote endpoint is a Part C stop-point item, same as the rest of Part A's "cannot verify until the real commands run" caveat (D58).
- **Testing**: 5 new tests in `tests/lib/database-ssl.test.ts`, 4 new tests in `tests/env.test.ts` (`DATABASE_POOL_MAX` default and override, `DATABASE_SSL_REJECT_UNAUTHORIZED` "false"-string parsing and its rejection of anything else). `pnpm typecheck` and `pnpm lint` clean. Full `apps/api` suite re-run after the `db/prisma.ts` change (adds `max`/`ssl` to the `Pool` constructor) — 315 + 9 new = 324 passing. No schema, migration, permission, or dependency change.

## D62 — Package 4C, Part C: staging scripts (`staging:migrate`, `staging:create-admin`, `staging:seed-sample`) (2026-11-23)

- **`apps/api/prisma/seed-lib.ts` split in two**, since the local-dev seed had the baseline organisation (org, lead sources, pipeline, stages) and the two demo users (`admin@growspark.test`/`staff@growspark.test`) mixed in one `runSeed()` — exactly the mixing the brief asked to check for. `seedBaselineOrganization()` is the part every environment needs, with no demo accounts attached; `seedDemoUsers(organizationId)` is the two hard-coded local-only accounts. `runSeed()` (still what `pnpm db:seed` calls) now just calls both in sequence — behaviourally identical to before, confirmed by the existing `tests/schema/seed.test.ts` idempotency test passing unchanged. The staging bootstrap script calls `seedBaselineOrganization()` directly and never `seedDemoUsers`/`runSeed` — staging structurally cannot get the two demo accounts, not merely by convention.
- **New `src/lib/bootstrap-admin.ts`** (`createFirstAdmin`) creates an Admin user outside the normal authenticated request path, for exactly the case the existing `users.service.ts`'s `createUser` can't handle: there is no existing user yet to be the audit row's actor. The new user is recorded as its own audit actor (`actorId: user.id` on its own `user.created` row) — the only sensible choice for the very first account in a brand-new organisation, and consistent with this app's existing rule that an audit row's actor is never null. Input is validated through the same `createUserSchema` the real Users API uses (role fixed to `ADMIN`), so password/email/name rules never drift between the two paths. A duplicate email surfaces as a friendly message, not a raw Prisma `P2002`.
- **New `scripts/lib/load-staging-env.ts`** (`loadStagingEnv`/`checkStagingEnv`) is what every staging script calls first, before any dynamic import of `src/env.js`/`src/db/prisma.js` (same "dynamic import after an env override" pattern `tests/setup.ts` already established, for the same reason: those modules read `process.env` the instant they're imported). It: refuses with a clear message naming the path if `apps/api/.env.staging.local` doesn't exist yet (pointing at the `.example` file to copy); refuses unless that file sets `NODE_ENV=production` (which is also what exempts `env.ts`'s local-only database host guard — D59 — for a script that's supposed to be targeting Supabase); and re-runs the exact same `DATABASE_URL`/`DATABASE_SCHEMA` agreement check `env.ts` itself will run moments later once imported, so a mismatch is caught with a message naming this file specifically, before anything has connected to a database at all. Prints only the database host and schema name on success, matching `db-reset.ts`'s existing convention of announcing a script's target before it does anything. Split into a process.exit-free `checkStagingEnv(path)` core and a thin `loadStagingEnv()` CLI wrapper — the same split `env.ts`'s `parseEnv`/`loadEnv` already uses — specifically so this could be unit-tested against a fake local file (never a real one, never actually run) rather than only exercised by a human running the real command.
- **`pnpm staging:migrate`** (`scripts/staging-migrate.ts`): `loadStagingEnv()` then `execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], { stdio: 'inherit' })` — the exact same child-process pattern `scripts/db-reset.ts` already uses for `prisma migrate reset`. The staging `DATABASE_URL`/`DATABASE_SCHEMA` already loaded into `process.env` by `loadStagingEnv()` are inherited by the child process; `prisma.config.ts`'s own `.env`-file load (`apps/api/.env`, the local dev file) only fills in variables that aren't already set (D22/D23's documented `process.loadEnvFile` behaviour), so it cannot override them.
- **`pnpm staging:create-admin`** (`scripts/staging-create-admin.ts`): prompts for name, email, and a password via a masked prompt (`scripts/lib/prompt.ts` — Node has no built-in hidden-input readline mode, so this reads raw keypresses and echoes `*`, the standard pattern for this; refuses immediately if stdin isn't a real TTY rather than hanging or reading garbage). **Never reads a password from `process.argv`** — there is no code path in this script that looks at command-line arguments for it at all. Validates with the same `createUserSchema` fields as the real API, re-prompting on failure. Calls `seedBaselineOrganization()` (creating "Grow Spark Consulting", Asia/Kolkata, INR, lead sources, Sales Pipeline and stages if they don't already exist) then `createFirstAdmin()`.
- **`pnpm staging:seed-sample`** (`scripts/staging-seed-sample.ts`): refuses immediately unless `--confirm` is in `process.argv` (checked before `loadStagingEnv()` even runs, so a missing flag never gets as far as touching any config). Then runs the *exact same* `scripts/db-seed-sample.ts` local dev already uses, unchanged, as a child process (`execFileSync('pnpm', ['exec', 'tsx', 'scripts/db-seed-sample.ts'], ...)`) — it inherits the staging environment `loadStagingEnv()` already loaded into `process.env`, so there was no need to fork or parameterise that script at all.
- **This tool never ran any staging script** (direct instruction) — `staging:migrate`/`staging:create-admin`/`staging:seed-sample` were not executed, not even against the local stand-in. What *was* tested, against a fake local file or the local Docker Postgres only, never a real Supabase value: `checkStagingEnv()` (a temp directory holding a fake `.env.staging.local`-shaped file, exercising the missing-file, wrong-`NODE_ENV`, schema-mismatch and success paths — the success case's `DATABASE_URL` points at the same local `sales_app_sim`/`crm_staging_sim` stand-in built for D58, never anything real) and `createFirstAdmin()` (against `createTestTenant()`'s local test database).
- **A real test-isolation finding while writing `checkStagingEnv`'s tests**: vitest sets `NODE_ENV=test` and `tests/setup.ts` overrides `DATABASE_URL` to `TEST_DATABASE_URL` before any test file loads, and — per the same `process.loadEnvFile` behaviour recorded in D22/D23 — a fake staging file's own `NODE_ENV=production`/`DATABASE_URL=...` lines were silently ignored by the check under test, because those variables were already set. Two tests failed for a reason unrelated to the code being right or wrong. Fixed by explicitly `delete`-ing `NODE_ENV`/`DATABASE_URL`/`DATABASE_SCHEMA` in `beforeEach` (restored in `afterEach`) to simulate the clean process a real `tsx scripts/staging-migrate.ts` invocation actually starts from — not a workaround, a correction to a test that was passing one case for the wrong reason (vitest's own `NODE_ENV=test` happened to already make `!== 'production'` true) and failing another it should have passed.
- **Testing**: 4 new tests in `tests/lib/bootstrap-admin.test.ts` (real argon2 hash not plaintext, the self-referential audit actor, the shared schema's password-length validation, the friendly duplicate-email message) and 4 new tests in `tests/lib/load-staging-env.test.ts` (missing file, wrong `NODE_ENV`, schema mismatch, and the success path's host-and-schema-only output). `pnpm typecheck` (both `tsconfig.json` and `tsconfig.check.json`, which is what actually covers `scripts/`) and `pnpm lint` clean. Full repo `pnpm typecheck && pnpm lint && pnpm build` clean; full `apps/api` suite — 324 + 8 new = **332 passing**. No schema, migration, permission, or dependency change.

## D63 — Package 4C, Part C fix: `pnpm staging:migrate` failed on Windows before reaching Supabase (2026-11-23)

- **The bug, found by the user actually running it**: `scripts/staging-migrate.ts` called `execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], ...)` — the exact pattern already used by the pre-existing `scripts/db-reset.ts` and `scripts/db-verify-fresh.ts` (copied from there without re-checking it on this exact Node version). It failed with `spawnSync pnpm ENOENT`, never reaching the database. Root cause: on Windows, `pnpm` resolves to `pnpm.cmd`, a batch-file shim, and Node 22 refuses to spawn a `.cmd` file without an explicit shell — a deliberate hardening against [CVE-2024-27980](https://github.com/advisories/GHSA-qxp5-gwg8-xv66) (shell metacharacters in an argument could otherwise be interpreted by the shell that resolving a `.cmd` requires). `db-reset.ts`/`db-verify-fresh.ts` carry the exact same latent bug — **not fixed here, out of this package's scope, flagged to the user instead of silently worked around**.
- **Fix: run the real Prisma CLI file directly via `node`, no shell, no `pnpm`/`npx` in between.** New `scripts/lib/run-cli.ts` (`runPrismaCli`) resolves the installed `prisma` package's own declared `bin.prisma` entry (`require('prisma/package.json').bin.prisma`, currently `build/index.js` — the literal file `pnpm exec prisma` itself ultimately runs, just with one layer of shim resolution removed) and spawns it with `execFileSync(process.execPath, [entryPath, ...args], { stdio: 'inherit', cwd })`. `process.execPath` is the real `node`/`node.exe` binary, never a shell-dependent shim, so there is nothing to resolve through a shell and nothing to inject into.
- **`staging-seed-sample.ts` had the identical bug** (`execFileSync('pnpm', ['exec', 'tsx', 'scripts/db-seed-sample.ts'], ...)`) and is fixed differently, more simply: it no longer spawns a child process at all. `scripts/db-seed-sample.ts` doesn't load its own env file (it relies entirely on ambient `process.env`, unlike `seed.ts`/`db-reset.ts`), so `staging-seed-sample.ts` now just `await import('./db-seed-sample.js')`s it directly — the same "dynamic import after an env override" pattern `tests/setup.ts` already established, and the exact same script local dev's `pnpm db:seed:sample` already runs, unchanged, just reached without a subprocess.
- **`staging-create-admin.ts` never spawned a process at all** (pure in-process `readline`/Prisma calls) — nothing to fix there.
- **Testing**: 1 new test, `tests/lib/run-cli.test.ts`, mocking `node:child_process` to assert the spawned command is literally `process.execPath` (never a string containing `pnpm` or `prisma.cmd`), that the resolved entry path matches `prisma/.../build/index.js`, that the CLI's own args follow it unchanged, and that no `shell` option is ever passed. Full repo `pnpm typecheck && pnpm lint && pnpm build` clean; full `apps/api` suite — 332 + 1 new = **333 passing** (one flaky failure on an earlier run of the same unchanged suite did not reproduce on an immediate re-run — treated as transient, not a regression from this fix). This tool did not run `pnpm staging:migrate`/`staging:create-admin`/`staging:seed-sample` itself, per instruction.

## D64 — Package 4C: `APP_ENV`, and the sample seed's refusal was blocking staging for the wrong reason (2026-11-23)

- **The bug, found by the user actually running `pnpm staging:seed-sample -- --confirm`**: it failed with "The sample CRM seed refuses to run in production." `scripts/db-seed-sample.ts`'s guard refused whenever `NODE_ENV === 'production'` — which staging legitimately sets (D59, so the local-only database host guard is exempted). `NODE_ENV` alone cannot tell staging apart from the real Render production deployment; it was never designed to.
- **New `APP_ENV` env var** (`local` | `staging` | `production`, optional, **no default** — `src/env.ts`). Deliberately orthogonal to `NODE_ENV`: nothing else in this app (cookies, `TRUST_PROXY`, the local-host guard) reads it or changes behaviour based on it — this is purely the "which of these two `NODE_ENV=production` deployments is this" signal the seed guard needed, not a second copy of `NODE_ENV`. No default was the deliberate, safety-relevant choice: if it defaulted to `'local'`, a real production environment that simply forgot to set it would read as `'local'` and the sample seed would run there *unconditionally* — exactly backwards from what the guard is for. "Missing" has to stay its own, refused case.
- **New `src/lib/sample-seed-guard.ts`** (`checkSampleSeedAllowed`) is the actual refusal logic, extracted into a pure function specifically so it could be tested without running the real script: `local` → always allowed, preserving `pnpm db:seed:sample`'s existing behaviour exactly; `staging` → allowed only with `--confirm` **and** `DATABASE_SCHEMA` literally equal to `"sales"` (a second, independent check beyond the flag — catches a staging-flagged config that got pointed at the wrong schema by accident, even if `DATABASE_URL`/`DATABASE_SCHEMA` otherwise agree with each other per D59's guard); `production`, unset, or anything unrecognised → always refused, with a message naming the actual value seen.
- **Local dev needs one new line to keep working**: since the old guard's `NODE_ENV === 'production'` check is gone and nothing defaults `APP_ENV`, `pnpm db:seed:sample` would refuse locally too without `APP_ENV=local` in `apps/api/.env`. Added to `apps/api/.env.example` (which this tool can edit) — **the user needs to add `APP_ENV=local` to their own real `apps/api/.env`**, which this tool cannot and did not touch. `apps/api/.env.staging.local.example` gets `APP_ENV=staging` the same way, for the user's own `.env.staging.local`.
- **Verified, not assumed: the stray `"--"` from `pnpm staging:seed-sample -- --confirm` does not break the `--confirm` check.** Checked empirically with a throwaway, unrelated scratch script (`console.log(process.argv)`, removed immediately after) run via `pnpm <script> -- --confirm` in this exact installed pnpm version (11.10.0): `process.argv` comes through as `[...,'--','--confirm']` — the `"--"` is forwarded literally, not stripped, but `Array.prototype.includes('--confirm')` finds it regardless of what else is in the array. No code change was needed for this part; the existing check in both `db-seed-sample.ts` and `staging-seed-sample.ts`'s outer fast-fail was already correct. Locked in with a one-line test (`tests/lib/sample-seed-guard.test.ts`) rather than left to be rediscovered by hand again later.
- **Testing**: 8 new tests in `tests/lib/sample-seed-guard.test.ts` (every `APP_ENV`/confirm/schema combination, plus the `"--"`-survives-`.includes()` guarantee) and 5 new tests in `tests/env.test.ts` (`APP_ENV` unset stays `undefined`, each of the three valid values, and rejection of an invalid one). `pnpm typecheck`, `pnpm lint` and the full `apps/api` suite all green (see the session log for the exact total once recorded). This tool did not run `pnpm staging:seed-sample` itself, per instruction.

## D65 — Package 4C milestone: `staging:migrate` and `staging:create-admin` ran successfully against the real Supabase project (2026-11-23)

- **Confirmed by the user, not by this tool** (which has never touched the real `apps/api/.env.staging.local` or run a staging script): `pnpm staging:migrate` applied the init migration into the `sales` schema on the real Supabase project, and `pnpm staging:create-admin` created the organisation and the first Admin there. This is the first real-world validation of D58's schema-targeting mechanism (the adapter-pg `schema` option) and D62's bootstrap flow against an actual remote Postgres — everything before this was verified only against the local `sales_app_sim`/`crm_staging_sim` stand-in.
- **What remains unverified**: the real `sales_app` role's exact grant boundaries beyond what was exercised (migrate + one admin insert); behaviour of the Supabase project once it's shared with the other two apps it's meant to host eventually; everything in P1/P2's eventual feature set against this live schema.
- See D66 for what this confirms about TLS specifically.

## D66 — TLS against the real Supabase session pooler: verification is ON, but via a version-specific aliasing that will change (2026-11-23)

- **The question**: `pnpm staging:migrate`/`staging:create-admin` succeeded with neither `DATABASE_SSL_CA` nor `DATABASE_SSL_REJECT_UNAUTHORIZED` set — i.e. `resolveDatabaseSsl()` (D61) returned `undefined`, passing no explicit `ssl` object to `pg.Pool` at all. Is certificate verification actually happening?
- **Verified empirically** (constructing a `pg.Client` with a connection string carrying `?sslmode=require` and no explicit `ssl` option, and inspecting `connectionParameters.ssl` without connecting to anything): **yes, verification is on.** `pg`/`pg-connection-string@8.23.1` (the version this repo pins) parses `sslmode` straight out of the connection string itself, independent of whatever is passed as the `ssl` option (an explicit `ssl: undefined` makes no difference). Supabase's own connection string includes `sslmode=require`, and this installed version's `pg-connection-string` currently treats `require` as an **alias for `verify-full`** — full certificate chain and hostname verification, using Node's default trusted CA bundle, which already includes whatever public CA signs Supabase's certificate. Confirmed by `pg-connection-string`'s own runtime warning (printed on first use of a `require`/`prefer`/`verify-ca` mode): *"these modes will adopt standard libpq semantics [...] in the next major version."*
- **The catch: this is a version-specific courtesy, not a guarantee, and it is explicitly scheduled to go away.** A future `pg-connection-string`/`pg` major version will make `sslmode=require` mean only "encrypt, don't verify identity" — the weaker, standard libpq meaning. If that major version is ever installed (a routine `pnpm update`, not a deliberate security decision), this exact configuration would silently stop verifying Supabase's certificate, with no error, no test failure, and no code change to flag it — only the dependency version would have moved.
- **Safest fix, proposed to the user**: change `DATABASE_URL` in `apps/api/.env.staging.local` (the user's own file; this tool did not and cannot edit it) from `&sslmode=require` to `&sslmode=verify-full` explicitly. Functionally identical today (since `require` already means `verify-full` in the installed version) and immune to the future change, because it names the strict mode directly rather than relying on `require`'s current, temporary aliasing. `pg-connection-string`'s own deprecation warning recommends exactly this. No code change needed in this repo either way — this is a one-line edit to the user's own connection string.
- `DATABASE_SSL_CA`/`DATABASE_SSL_REJECT_UNAUTHORIZED` (D61) remain unused and should stay that way; nothing here required them.

## D67 — Package 4C, Part D: `render.yaml` and `docs/STAGING.md` (2026-11-23)

- **`render.yaml`** (repo root): a Render Blueprint, two `web` services matching the architecture in D1 — `growspark-crm-api` (Express) and `growspark-crm-web` (Next.js). Both `region: singapore` — the closest Render region to the Supabase project's own Mumbai region, minimising API↔database latency; Render has no Mumbai region itself. `buildCommand` for each mirrors this repo's own root `pnpm build` exactly (`pnpm --filter @growspark/shared build && pnpm --filter api exec prisma generate && pnpm --filter api build`, scoped per service), via `corepack enable && corepack prepare pnpm@11.10.0 --activate` first since Render's build environment doesn't have the pinned pnpm version active by default. Every `envVars` entry uses `sync: false` — the blueprint names variables, never values; applying it in Render's dashboard prompts for each one, which is what "env var NAMES only" in the brief meant in practice, not just in the file's own content.
- **`startCommand` for the API is `node apps/api/dist/index.js`, not `pnpm --filter api start`.** Checked rather than assumed: `apps/api/package.json`'s own `start` script runs `node --env-file=.env dist/index.js`, and `node --env-file` was confirmed (empirically, `node --env-file=.env-does-not-exist -e "..."`) to exit non-zero when the file doesn't exist — which it never will on Render, where env vars are injected directly into `process.env` with no `.env` file involved at all. `src/env.ts` already reads `process.env` directly with no file-loading step of its own, so the compiled output runs correctly without that flag; using the package.json `start` script as-is would have crashed the API service on every boot.
- **`PORT` is deliberately not in the API service's `envVars` list.** Render assigns and injects its own `PORT` for every web service and expects the app to bind to it; `src/env.ts`'s `PORT` schema already reads `process.env.PORT` (defaulting to 4000 only when unset, i.e. only in local dev). Listing it in the blueprint would have prompted the user to set a value that should be left to Render.
- **`healthCheckPath`**: `/health` for the API (already a public route, D1/Day 1); `/login` for the web app — confirmed via `pnpm build`'s own route output (`○ /login`, a statically prerendered page) that it needs no authentication and returns 200 unconditionally, unlike `/` which redirects an unauthenticated visitor.
- **`API_INTERNAL_URL` only needs to be correct at runtime, not at build time** — checked by reading `apps/web/next.config.ts`: `apiInternalUrl` is read from `process.env` at module load, and Next's `rewrites()` is server behaviour evaluated when `next start` boots, not baked into the static `next build` output. So the web service's build doesn't need the API's URL at all, and doesn't need `DATABASE_URL`/Prisma generated either (web never imports Prisma) — its `buildCommand` was kept deliberately smaller than the API's rather than copying the root `pnpm build` script's full chain unnecessarily.
- **`docs/STAGING.md`**: the full walkthrough — what runs where, every `apps/api/.env.staging.local` variable and where its value comes from (including the `APP_ENV=staging` line D64 needs, called out as something to add to an already-existing file), the TLS finding from D66 in plain terms with the recommended `sslmode=verify-full` edit, the three staging scripts in order, beginner-level Render Blueprint clicking steps, the full env-var-to-enter table for both Render services (naming which values come from the user's own `.env.staging.local` and which come from a Render-assigned URL instead), how a redeploy works and that it never runs migrations automatically, Supabase's free-tier pausing and Render's free-tier cold starts (both documented as expected, not bugs), and why there is deliberately no `staging:reset` command (CLAUDE.md's "ask before anything destructive," mirrored by Prisma's own CLI refusing `migrate reset` without fresh consent).
- Not pushed — this tool never pushes (CLAUDE.md, standing rule); the user pushes when ready, and Render's GitHub connection then redeploys automatically on every future push to `main`.

## D68 — The real TLS bug: `sslmode` in `DATABASE_URL` silently discards `DATABASE_SSL_CA` entirely; one connection factory, consolidated (2026-11-23)

- **The report**: `pnpm staging:seed-sample -- --confirm` failed with `self-signed certificate in certificate chain` at the first real query, even with `DATABASE_SSL_CA` pointed at a freshly-downloaded Supabase CA cert and `DATABASE_URL` using `sslmode=verify-full`. `pnpm staging:migrate` still worked. **Permission note**: the user explicitly authorised this tool to *read* (never edit) real env files for this investigation; `.claude/settings.json`'s `Read(apps/api/.env.staging.local)` deny rule was removed accordingly (the matching `Edit(...)` deny stays — this tool still never writes it), and `apps/api/.env.staging.local` was read directly to diagnose this.
- **Root cause, found by reading `pg-connection-string`'s actual source (v2.14.1, `parseIntoClientConfig`)**: the mere *presence* of `sslmode` (or `sslcert`/`sslkey`/`sslrootcert`/`sslnegotiation`) anywhere in the connection string makes it reset `config.ssl` to `{}` and rebuild it **from the URL alone** — completely discarding whatever `ssl` object was passed separately to `new Pool(...)`/`new Client(...)`. Reproduced directly (constructing a `pg.Client` with both `sslmode=verify-full` in the string and an explicit `ssl: { ca }`, and inspecting `connectionParameters.ssl`): the explicit `ca` vanished, leaving plain `{}`. With no `sslmode` in the URL at all, the exact same explicit `ssl` object was preserved untouched. Confirmed this is not specific to `verify-full` — `sslmode=require` triggers identical discarding.
- **This corrects D66's conclusion, which was incomplete.** D66 established that `sslmode=require`/`verify-full` alone (with *no* `DATABASE_SSL_CA` set) happens to resolve to `{}` → Node's default trusted CA bundle, and treated that as "verification is on and safe." What D66 never checked is *whether Node's default bundle actually trusts Supabase's certificate* — it doesn't. A read-only raw TLS handshake to the real pooler host (`tls.connect()` after the Postgres `SSLRequest` preamble, no Postgres authentication at all) shows its certificate chain is signed by Supabase's own private root (`Supabase Root 2021 CA` → `Supabase Intermediate 2021 CA` → `*.pooler.supabase.com`), not a public CA. `authorized` came back `false` with exactly `SELF_SIGNED_CERT_IN_CHAIN` against Node's default bundle. Whether `staging:create-admin` happened to succeed earlier under a different `DATABASE_URL`/`sslmode` combination than what's in the file now is not fully reconciled — what matters going forward is fixed, not guessed at.
- **The fix: strip the `sslmode`-family params from the connection string whenever we also supply our own explicit `ssl` option, so `pg-connection-string` has nothing left to override it with.** New `stripPgConnectionStringSslParams()` in `src/lib/database-ssl.ts`, used only when `resolveDatabaseSsl()` returns something other than `undefined` — local dev (no `DATABASE_SSL_CA`/`DATABASE_SSL_REJECT_UNAUTHORIZED` set) is completely unaffected, still relies on whatever `sslmode` its own `DATABASE_URL` does or doesn't have. Verified end to end (constructing a real `pg.Client` with the stripped string plus the explicit `ca`): `connectionParameters.ssl` now correctly keeps `{ rejectUnauthorized: true, ca: <the real cert> }`. The downloaded Supabase CA cert itself was already the right one — the bug was entirely that it was never actually being applied.
- **Found and fixed a second, pre-existing connection factory while answering "does every code path share one":** `src/db/pool.ts` built its own separate `pg.Pool` for `/health/db`'s raw `SELECT 1`, with **neither** `DATABASE_POOL_MAX` **nor** any SSL config applied at all — it would have hit the identical TLS failure if ever exercised against staging/production. New `buildDatabasePoolConfig()` (also in `database-ssl.ts`) is now the single place a `Pool` config is built; `src/db/prisma.ts` exports its `pool`, `src/routes/health.ts` now imports that instead of building its own, and `src/db/pool.ts` is deleted. `db-seed-sample.ts`/`staging-create-admin.ts`/the new `staging-check-db.ts` were already correct on this point — they all import the one `prisma`/`pool` singleton from `src/db/prisma.ts`; there was never a *second* Prisma-side factory, only the health-check one.
- **New `pnpm staging:check-db`** (`scripts/staging-check-db.ts`): loads the staging env the same way every other staging script does, then runs `SELECT 1` through the exact shared `pool` and `prisma.organization.count()` through the exact shared `prisma` — proving the real connection factory works, not a separately-built diagnostic path that might behave differently. Prints only the database host, the schema, and `OK`/the failure message — never credentials (the failure message is whatever `pg`'s own TLS/connection error says, which never embeds the connection string).
- **With `DATABASE_SSL_CA` set, verification stays fully on.** `resolveDatabaseSsl()` returns `{ rejectUnauthorized: true, ca }` whenever `DATABASE_SSL_CA` is set and `DATABASE_SSL_REJECT_UNAUTHORIZED` is not explicitly `false` — there is no code path where supplying a CA quietly weakens verification. `DATABASE_SSL_REJECT_UNAUTHORIZED=false` is a separate, independent, off-by-default escape hatch (D61); nothing about this fix changes its behaviour or makes it any more or less likely to be on.
- **On Render specifically, `DATABASE_SSL_CA` must be the certificate's own PEM text pasted directly into the env var, not a file path** — Render's containers have no `D:` drive or any filesystem path the user controls to point at. `resolveDatabaseSsl()` already supports this (it checks for the `-----BEGIN` header to decide text-vs-path, so no code change was needed), but `render.yaml` and `docs/STAGING.md` both now say so explicitly (a new "The CA certificate on Render" section, plus a comment directly on the `DATABASE_SSL_CA` blueprint entry) — the Render env-var table previously and wrongly said to leave `DATABASE_SSL_CA` blank there, copied over from before this fix existed; corrected.
- **Testing**: 9 new tests in `tests/lib/database-ssl.test.ts` — `stripPgConnectionStringSslParams` (removes every param in the trigger set regardless of value, no-ops when there's nothing to strip, leaves an unparsable string alone) and `buildDatabasePoolConfig` (local dev passes `DATABASE_URL` through unchanged; the exact bug scenario — `sslmode` present plus an explicit CA — now correctly strips `sslmode` and keeps the CA; the insecure escape hatch is stripped the same way; `sslmode` is left alone when no explicit SSL config applies at all). `tests/health-db.test.ts` (pre-existing, unchanged) still passes against the consolidated `pool`, proving the consolidation didn't change `/health/db`'s behaviour. Full repo `pnpm typecheck && pnpm lint && pnpm build` clean; full `apps/api` suite — **347 + 12 new = 359 passing**. This tool did not run `pnpm staging:seed-sample`/`staging:check-db`/any staging script itself — the fix was verified with `pg.Client`'s own local, non-networked config resolution and a read-only, unauthenticated raw-TLS handshake to the real pooler hostname (no Postgres login attempted).

## D69 — Change of plan: web app moves to Vercel, API stays on Render as a manual Web Service, not a Blueprint (2026-11-23)

- **The decision**: `apps/web` is now hosted on **Vercel**; `apps/api` stays on **Render**, but as one manually-created Web Service rather than applying `render.yaml` as a Blueprint. D67's two-service-Blueprint plan is superseded for the web half only — the API's own settings (region, build/start commands, health check, env vars) are unchanged in substance, just created by hand instead of via **Apply**.
- **`render.yaml` is now documentation only, not applied.** Rewritten to describe just the API service, with a header comment explaining it's a reference for diffing the manual Web Service's settings against, not something to click "Apply" on. The web service block was removed entirely rather than left stale.
- **Checked the whole codebase for anything that assumed the two services lived together on Render (same account, same private network, same platform)** — found nothing needing a code fix. The reason: D21/D23 (package 1.3b, Day 1) had already established that the Next.js proxy in front of the API forwards neither `X-Forwarded-For` nor `X-Forwarded-Proto`, so `TRUST_PROXY` was already `false` on the assumption that nothing in front of the API could be trusted — a conclusion that holds identically whether that Next.js process runs on Render or on Vercel. Specifically checked and found platform-agnostic already: the Origin check (`csrf.ts`, driven purely by the `ALLOWED_ORIGINS` env var), `trust proxy` (`app.ts`/`env.ts`), the `Secure`-cookie flag (`cookies.ts`, driven by `NODE_ENV`, with no `Domain` attribute set — which is exactly what makes the cross-platform split work, since the browser scopes the cookie to whichever origin it sees the response coming from, regardless of where that response was actually generated), and the login rate limiter (`rate-limit.ts`, already a global flood ceiling rather than a per-IP limiter, per D21/D23). Confirmed no `cors` package exists anywhere in `apps/api` — there was never a CORS allow-list assuming same-origin-with-Render, because the browser was never meant to talk to the API's own origin directly in the first place, on Render or anywhere else.
- **The two platforms' URLs are mutually dependent inputs** (the API's `ALLOWED_ORIGINS` needs the Vercel URL; Vercel's `API_INTERNAL_URL` needs the Render URL), so first-time setup is necessarily a two-pass bootstrap: create the Render service first (with a placeholder `ALLOWED_ORIGINS`, since nothing should be writing to the API yet), create the Vercel project second (now the Render URL is known), then go back and fix the Render service's `ALLOWED_ORIGINS` to the real Vercel URL. Documented as "Order of operations" in `docs/STAGING.md`, with no code implication beyond both values already being plain env vars.
- **Vercel-side settings for this pnpm monorepo**: Root Directory `apps/web`, with "Include files outside the Root Directory" **on** (required — without it, the build never sees the repo-root `pnpm-workspace.yaml`/lockfile/`packages/shared`, since Vercel otherwise only uploads the Root Directory's own subtree). Install Command and Build Command both `cd ../..` first, since Root Directory makes that the commands' working directory but the `pnpm --filter` commands only resolve from the monorepo root; Build Command builds `@growspark/shared` before `web` for the same reason D9/D12 already required locally (the web app imports shared's compiled `dist`, not its TypeScript source) — skipping that ordering would reproduce D12's stale/missing-`dist` failure mode on Vercel instead of locally. Output Directory is left at its Next.js-preset default (`apps/web/.next`) — the `cd ../..` only affects where the *shell* starts; `pnpm --filter web build` still runs the actual `next build` with `apps/web` as its own internal cwd, so `.next` lands in the expected place regardless. Node.js Version set to 22.x in Project Settings, matching the repo's pinned `engines.node`. No `NODE_ENV` variable is added on Vercel — it sets this itself for Production builds, and the brief's own research confirmed manually adding it is unnecessary and risks diverging from Vercel's own build pipeline.
- **Confirmed (reasoned through from Next.js's documented external-rewrite behavior, not yet from a live login) that the `/api/*` rewrite still preserves cookies and the Origin check across the platform split**: Next.js's `rewrites()` to a fully-qualified external destination is a proxy, not a redirect — the browser's request and response both stay on the Vercel origin throughout. The browser's same-origin `fetch()` to `/api/...` still sends `Origin: https://<vercel-app>`, which Next's rewrite forwards to the API unmodified (not something the rewrite mechanism touches), so `ALLOWED_ORIGINS` on the API must hold the Vercel URL, not any Render address. The API's `Set-Cookie` response (no `Domain` attribute) is relayed back by the proxy unmodified, and the browser scopes it to the Vercel origin it actually talked to — the same reasoning that already made the cookie design platform-agnostic, now exercised across two different hosting platforms instead of two services on one platform. Flagged under `docs/STAGING.md`'s "What's still unverified" until confirmed by an actual sign-in against the live pair.
- **Nothing pushed, nothing deployed by this tool** — `render.yaml` and `docs/STAGING.md` are updated locally; the actual Render service and Vercel project still need to be created by hand in their respective dashboards, per CLAUDE.md's standing rule that this tool never pushes and the project owner does the actual deploy clicking.

## D70 — First real Render deploy attempt failed at the build step; fixed the Build Command and Node version, and pre-emptively corrected the same risk in the Vercel instructions (2026-11-24)

- **The report**: the user created the `growspark-crm-api` Render Web Service by hand per D69/`docs/STAGING.md` and the build failed immediately, with two findings in the log (a screenshot, not run by this tool): (1) `Requesting Node.js version >=22.12 ... Using Node.js version 26.13.1 via /opt/render/project/src/package.json`; (2) the Build Command's first real step, `corepack enable && corepack prepare pnpm@11.10.0 --activate && ...`, threw `Internal Error: EROFS: read-only file system, unlink '/usr/bin/pnpm'` with a stack trace through `corepack`'s own `EnableCommand.generatePosixLink` → `Build failed`.
- **Root cause 1 (Node version)**: the root `package.json`'s `engines.node` is `">=22.12"` — a lower bound only, no upper bound. Render's own current docs (`render.com/docs/node-version`, searched directly, not assumed) list `engines.node` as Render's lowest-precedence Node-version fallback, used only when nothing more specific is set — and explicitly warn "always include an upper bound in your version range," naming exactly this failure mode (an open-ended range resolving to an unexpectedly new major over time). **Fix**: added a `NODE_VERSION=22.20.0` environment variable to the Render service — per the same docs, `NODE_VERSION` is Render's **highest**-precedence Node-version source (above a `.node-version` file, above `.nvmrc`, above `engines.node`), so it pins the build to the exact version already used locally (`docs/PROJECT-STATE.md` §4) without touching `engines.node` itself or needing any repository change. `render.yaml` (documentation only, D69) updated to match, as a non-secret inline `value:` (not `sync: false`, unlike every other entry) since this is a fixed, non-secret, deployment-environment-specific constant, not something that varies per environment the way the rest of the table does.
- **Root cause 2 (the EROFS failure) — confirmed empirically by the error itself, then confirmed against Corepack's own docs, not guessed**: Render's current Node build image ships a pre-installed `pnpm` binary at `/usr/bin/pnpm` that the build user cannot write to. `corepack enable` (and the shim-installing half of `corepack prepare <pm>@<version> --activate`) works by creating/replacing shims for each package manager name in the directory next to wherever Corepack itself is installed — on this image, that resolves to `/usr/bin`, which is read-only to the build user. Read `nodejs/corepack`'s own README (GitHub) directly to find the fix rather than copying a community workaround verbatim: its "Utility Commands" section documents `corepack <binary name>[@<version>] [... args]` as a one-shot form — "this meta-command runs the specified package manager in the local folder" — that requires no prior `enable` step at all, downloads/caches the pinned version under `$COREPACK_HOME` (`$HOME/.cache/node/corepack` by default, not a system directory), and still checks the project's `packageManager` field for consistency ("you won't be able to run `corepack yarn install` on a project where the `packageManager` field references `pnpm`"). **Fix**: the Render Build Command now calls `corepack pnpm@11.10.0 <args>` for every step (`install --frozen-lockfile`, then each `pnpm --filter` build step) instead of `enable`ing/`prepare`ing first — functionally identical pinned-version behaviour, with nothing left that tries to write to `/usr/bin`. `render.yaml` updated to match (documentation only, still not applied as a Blueprint, D69).
- **Pre-emptively checked whether the Vercel instructions (also written this session, D69) had the identical latent bug** — they did: the Vercel Install Command override also read `corepack enable && corepack prepare pnpm@11.10.0 --activate && cd ../.. && pnpm install --frozen-lockfile`. Rather than assume Vercel's build image has the same read-only-system-path behaviour as Render's (plausible, but not confirmed either way — Vercel's docs don't mention it), checked Vercel's own current docs (`vercel.com/docs/deployments/configure-a-build#corepack`, `vercel.com/docs/package-managers`) for the documented way to pin a Corepack-managed package manager version there, and found the manual `corepack enable`/`corepack prepare` pair was wrong on Vercel for a different reason than on Render: **Corepack support on Vercel is opt-in**, via a project environment variable — "You can enable Corepack by adding an environment variable with name `ENABLE_EXPERIMENTAL_COREPACK` and value `1` to your Project" — and once set, Vercel's own install step (which runs *before* the project's configured Install Command) already honours the root `package.json`'s `"packageManager"` field itself, with no `corepack enable`/`prepare` needed in the Install Command at all. Without that env var, Vercel instead infers the package manager version from the lock file, and its documented lockfile-version → pnpm-version mapping does not list pnpm 11 — a silent version mismatch risk, not just redundant commands. **Fix**: the Vercel Install Command override is now just `cd ../.. && pnpm install --frozen-lockfile` (no Corepack commands at all), and a new required `ENABLE_EXPERIMENTAL_COREPACK=1` Vercel project environment variable was added alongside `API_INTERNAL_URL`.
- **Both fixes are Render/Vercel dashboard-only changes — neither needs a repository change or a push.** `NODE_VERSION`/the corrected Build Command are entered directly on the existing Render service (Settings → Build & Deploy, or Environment); `ENABLE_EXPERIMENTAL_COREPACK`/the corrected Install Command are entered when the Vercel project is first created (it hasn't been yet). `render.yaml` and `docs/STAGING.md` were updated so the next read of either already reflects the fix, but the running Render service itself still needs these edited by hand in its dashboard and redeployed — not done by this tool (no dashboard access).
- **Not independently re-verified against a live Render build by this tool** — the original failure was read from a screenshot, and the fix (Corepack's one-shot invocation form, Render's `NODE_VERSION` precedence, Vercel's Corepack opt-in) is confirmed against each platform's own current documentation, not from watching a corrected deploy succeed. Flagged for the user to confirm on the next real deploy attempt.

## D71 — Day 5 part (a) kickoff: plan approved, schema migration applied, mid-build design refinements recorded before a checkpoint stop (2026-11-24)

Day 5a (website intake, API keys, Enquiries inbox) started this session. The
user approved a plan (auto-create a Lead on intake, Enquiries visible to
both roles same as Leads, document API keys as intake-only rather than add
an unused scope column, keep the shared 100KB body limit rather than a
separate 64KB one for intake) and then, mid-build, sent eight binding
refinements. This entry records the approved design as it now stands,
**before most of it is actually built** — see `docs/DAY-5A-SUMMARY.md` for
exactly what code exists versus what is still only designed here.

- **Schema change — applied to `crm_dev` only, not yet to `crm_test` or
  staging.** Migration `20261123194049_add_submission_spam_and_archive`:
  adds `website_submissions.archived_at` (nullable timestamptz, same
  archive/restore pattern every other business record already has) and a
  `SPAM` value to the `submission_status` enum (alongside the existing
  `RECEIVED`/`LEAD_CREATED`/`REJECTED`). No other schema change — `ApiKey`
  already had every column this day's work needs (built Day 1), including
  on reflection no `scope` column, per the user's own "document only, don't
  add it" choice, since intake is the only purpose keys serve today.
  `apps/api/prisma/SCHEMA-SUMMARY.md` updated to match. **This migration has
  not been applied to `crm_test`** (confirmed by a failing pre-existing
  schema test, `tests/schema/website-submissions.test.ts`, once the shared
  package's two new unused files were added and the full suite re-run) —
  this tool does not read real `.env` files and does not run `prisma
  migrate reset`/`migrate deploy` against a database other than `crm_dev`
  without being asked each time (CLAUDE.md, and the Prisma AI-agent consent
  gate, D15); applying it to `crm_test` is the user's to do, documented as
  the first item in `docs/DAY-5A-HANDOVER-PROMPT.md`. **It must also be
  applied to staging eventually, by the user running `pnpm staging:migrate`
  themselves — not run against staging by this tool, per explicit
  instruction.** Exact migration name for that command:
  `20261123194049_add_submission_spam_and_archive`.
- **`scoped()` (`apps/api/src/lib/scoped.ts`) and the three duplicate
  finders (`apps/api/src/lib/duplicates.ts`) now take `{ orgId: string }`
  instead of the full `RequestContext`.** A deliberate, backward-compatible
  widening (every real `RequestContext` already has `orgId`, so no existing
  call site changes) — the intake code path has no human user at all (an
  API key, not a session), so it has no `userId`/`role` to put in a
  `RequestContext` and would otherwise need a fabricated fake one just to
  reuse this already-built duplicate-warning logic. Confirmed via
  `pnpm typecheck` (clean) that this change alone touches nothing else.
- **Enquiry → Lead flow (approved plan, not yet built)**: the intake
  endpoint creates a `Lead` immediately on a successful submission —
  exactly like the original Day-5 roadmap already specified — rather than
  leaving enquiries as a separate not-yet-a-lead state awaiting manual
  conversion. "Mark as spam" on an already-processed enquiry will also
  archive the `Lead` it created, in one transaction.
- **Honeypot handling — refined mid-build by direct instruction, overriding
  this entry's own first draft**: a tripped honeypot (`hp` field,
  non-empty) stores the submission with status **`SPAM`** (not `REJECTED`
  — `REJECTED` is reserved for a submission that fails real validation,
  e.g. no email or phone after mapping) and creates no `Lead`. The HTTP
  response is **identical in shape** to a real success (`201`, same
  envelope, `leadId: null`, `duplicate: false`) — the sender is never told
  it was caught. Noted honestly: a sufficiently determined prober could in
  principle notice that honeypot-triggered responses always carry a null
  `leadId` while a real, non-honeypot success practically never does
  (mapping requires an email or phone before a 201 is possible at all) —
  accepted as standard honeypot practice (fail invisibly, not
  undetectably-perfectly), not worth more engineering against.
- **API key format and verification (design finalised, implementation
  pending)**: a key is a long random value with a recognisable literal
  prefix (`gsk_live_` + 32 random bytes, base64url) — the prefix is
  cosmetic/recognisable only, not a lookup mechanism. Only a SHA-256 hash is
  ever stored (`keyHash`, already `@unique` on `ApiKey`), the same pattern
  `apps/api/src/lib/session.ts` already uses for session tokens. Lookup is
  `findUnique({ where: { keyHash } })` (exact, indexed), **plus** a
  `crypto.timingSafeEqual` comparison of the computed hash against the
  found row's stored hash before trusting it, per explicit instruction.
  Honestly scoped in the code comment: this is defense-in-depth layered on
  top of an already-exact indexed DB match, not a claim that it closes a
  timing side-channel the database index lookup itself might still have.
  `revokedAt` is checked on every single request (no caching) and rotation
  is revoke-old-plus-create-new in one transaction, so a revoked or rotated
  key stops working on its very next use, immediately.
- **Origin-check exemption — redesigned mid-build to be conditioned on
  success, not on path alone**: the first draft would have exempted the
  `/api/v1/intake/*` path from the Origin check unconditionally, before
  authentication ran. Corrected per direct instruction ("only when a valid
  API key is present... a request with a session cookie but no key must
  still be rejected"). The real design: a new middleware,
  `attachApiKeyContext`, is mounted globally but scoped to the intake path
  only (`app.use('/api/v1/intake', attachApiKeyContext)`), **before**
  `enforceOriginAndContentType` in `app.ts`'s middleware order. On a
  missing/invalid/revoked key it immediately rejects with `401` — the
  request never reaches the Origin check at all in that case, so a bad or
  absent key can never be masked by, or benefit from, a `403 Origin not
  allowed` instead. Only on success does it attach `req.apiKeyCtx`;
  `enforceOriginAndContentType` then exempts the Origin check (Content-Type
  is still required) if, and only if, `req.apiKeyCtx` is already set —
  which by construction can only be true on this one path, after
  authentication already succeeded. A session cookie with no
  `Authorization` header hitting this route is rejected at the
  `attachApiKeyContext` step with `401`, before CSRF logic is even reached
  — satisfying "must still be rejected" directly. A dedicated test for this
  (cookie-but-no-key → 401; no-Origin-but-valid-key → succeeds;
  valid-key-but-wrong-Content-Type → still `415`) is pending, tracked in
  `docs/DAY-5A-HANDOVER-PROMPT.md`.
- **Idempotency must win over body validation, not lose to it — a real
  design change from the first draft.** A repeat `Idempotency-Key` must
  return the original result and ignore the new body entirely, **even if
  the new body would otherwise fail validation** (direct instruction, with
  a test required: same key, different — and in the test, invalid — body,
  must still return the original result). This means the intake route
  cannot use `defineRoute`'s normal declarative `validate: { body: ... }`
  option, which runs unconditionally before any handler code: the
  (organizationId, externalId) lookup must run first, inside the service
  function, against the raw body, and only *after* finding no existing row
  does the service call `websiteEnquiryIntakeSchema.parse()` itself. This
  is a deliberate, documented exception to the "every route validates
  declaratively" convention, not an oversight — flagged inline in the
  route file once written. A genuinely malformed JSON body (not just a
  body that fails the Zod shape) is still caught earlier, by
  `express.json()` itself, before any of this runs — idempotency cannot
  rescue a body Express itself couldn't parse at all, which is an honest,
  unavoidable boundary, not a gap in this design.
- **Per-IP rate limiting on intake: implemented, but honestly caveated, not
  relied on as the real protection.** `TRUST_PROXY` stays `false`, per
  direct instruction not to change it without asking, and per D60's own
  finding that nothing in this deployment's network path gives Express a
  genuine client IP to trust. D60 only examined the *browser* path (through
  Next's rewrite); intake is called server-to-server directly against the
  API's own URL, which does skip that particular hop — but on Render, the
  platform's own edge/load balancer almost certainly still sits in front of
  the Express service for a direct hit too, so `req.ip` there likely shows
  Render's edge address, not the real calling website's address, collapsing
  the per-IP bucket into one shared counter in practice — the same failure
  mode D21 already found and abandoned for login, for a materially similar
  reason. **The per-key limiter is the real protection**; the per-IP
  limiter is kept as a cheap second layer that is honestly expected to do
  little to nothing once this runs on Render, not claimed otherwise.
  Documented in `docs/intake-contract.md` once written, not just here.
- **Logging and audit minimisation (direct instruction)**: `pino`'s
  existing redact list (`apps/api/src/logger.ts`) already covers
  `req.headers.authorization` (the API key) and never logs a request body
  at all (`request-log.ts` logs method/route/status/duration/userId only)
  — the `Idempotency-Key` header gets an explicit redact-path entry added
  too, defense-in-depth, consistent with the file's existing "in case a
  future change does" reasoning for headers nothing currently logs
  directly. Audit rows written for intake-created records carry only
  `submissionId` and the key's `keyPrefix` in `metadata` — never the raw
  key, the `Idempotency-Key` value, or any enquiry field (name/email/phone/
  payload). `actorId` is `null` on these rows (no human acted); the
  attribution is the API key, recorded by prefix only.
- **Rejected and spam submissions are kept, not deleted — explicitly a note
  for later, not a task for this session.** Every `WebsiteSubmission` row,
  whatever its status, stays in the table indefinitely (archiving only
  hides it from a default list view, per the column added above). No
  retention/deletion policy exists for any status, spam included. Whether
  one is needed is an open question for later — the PRD itself defers
  backup/retention/privacy policy to Day 7 documentation, not engineering,
  and this entry does not change that. Recorded here only as an explicit
  note, per direct instruction not to build anything for it now.
- **Nothing has been run against staging, and nothing will be by this
  tool.** The user runs `pnpm staging:migrate` themselves, against
  migration `20261123194049_add_submission_spam_and_archive`.
- **Checkpoint stop**: per the user's own instruction, build work paused
  here — mid-plan, with the schema change applied and two new unused
  shared-package files on disk (`packages/shared/src/api-keys.ts`,
  `packages/shared/src/intake.ts`, neither yet exported from `index.ts` or
  imported anywhere) — to run the full check suite and bring the docs up to
  date before continuing. `pnpm typecheck` and `pnpm lint` are clean (0
  errors; 3 pre-existing warnings in files untouched this session). `pnpm
  test`: `apps/web` 91/91 pass; `apps/api` 358/359 pass, the one failure
  being the pre-existing `website-submissions.test.ts` schema test hitting
  `crm_test`, which does not yet have this session's migration applied —
  not a code defect, and not something this tool can fix itself per the
  constraint above. Full remaining work list in
  `docs/DAY-5A-HANDOVER-PROMPT.md`.

## D72 — Day 5a resumed and completed: API keys, website intake, and the Enquiries backend built per D71 (2026-11-24)

The user confirmed `crm_test` had the migration applied (`pnpm db:verify-fresh`,
run by the user themselves after this tool found and fixed an unrelated
Windows bug in that script — see the paragraph below), then asked this
session to build the entire remaining D71 plan in order, reporting only at
named checkpoints rather than after every package. This entry covers items
2–12 of `docs/DAY-5A-HANDOVER-PROMPT.md`: everything backend. D73 covers the
frontend (item 13).

- **Pre-existing bug fixed first, at the user's own request, before any of
  D71's plan**: `pnpm db:verify-fresh` failed with `spawnSync pnpm ENOENT` —
  the exact Windows `.cmd`-shim/CVE-2024-27980 problem D63 already diagnosed
  and fixed for `staging-migrate.ts`, but explicitly left unfixed in
  `db-verify-fresh.ts`/`db-reset.ts` at the time ("not fixed here, out of
  this package's scope"). Both now use the same `runPrismaCli()` helper
  (`scripts/lib/run-cli.ts`) D63 already built and tested — `db-reset.ts` is
  a direct swap (it never needed a custom `env`), `db-verify-fresh.ts` sets
  `process.env.DATABASE_URL` to `TEST_DATABASE_URL` before calling it, since
  `runPrismaCli` has no `env` parameter and `execFileSync` inherits
  `process.env` by default. No new test added — the only thing that changed
  is which already-tested helper does the spawning (`tests/lib/run-cli.test.ts`
  already covers `runPrismaCli` itself), and neither script had, or per the
  `staging-migrate.ts` precedent needs, its own dedicated test.
- **`lib/api-key.ts`**: `generateApiKey()` (`gsk_live_` + 32 random bytes,
  base64url — `API_KEY_PREFIX` is a named export, cosmetic only, never used
  for lookup), `hashApiKey()` (SHA-256, identical pattern to
  `session.ts`'s `hashSessionToken`), `verifyApiKeyHash()`
  (`crypto.timingSafeEqual`, length-checked first since that function throws
  on mismatched buffer lengths). `keyPrefix` stored for display is the first
  15 characters of the generated key (`gsk_live_` plus 6 random chars) — a
  judgment call not specified in D71: enough to tell keys apart in the list
  screen, nowhere near enough to reconstruct the real key.
- **`middleware/api-key-auth.ts`** (`attachApiKeyContext`) and a new
  `ApiKeyContext` type in `lib/context.ts` (mirrors `RequestContext` but for
  the no-human-user intake path): parses `Authorization: Bearer <key>`,
  hashes it, `findUnique({ where: { keyHash } })`, checks `revokedAt` fresh
  on every request (no caching), then the `timingSafeEqual` comparison
  before trusting the match. On any failure: `401`, immediately, before
  anything else runs. On success: updates `lastUsedAt` and attaches
  `req.apiKeyCtx = { organizationId, apiKeyId, keyPrefix }`.
- **`middleware/csrf.ts`**: the Origin-check exemption, exactly as D71
  specified — conditioned on `req.apiKeyCtx` already being set, never on the
  request path. The Content-Type check is never exempted. Mounted in
  `app.ts` as `app.use('/api/v1/intake', attachApiKeyContext)`, **before**
  `enforceOriginAndContentType` and before `express.json()` (neither of
  those needs the parsed body, so the ordering has no other side effect).
- **`lib/route-registry.ts`**: `'apiKey'` added to the `RouteAuth` union;
  `defineRoute` skips both `attachSessionContext` and `requirePermission`
  for it (auth already happened in the global middleware above by the time
  an `'apiKey'` route's own chain runs). `route-registry.test.ts` updated
  per D71's instructions: the existing "declares public/authenticated/a real
  permission" test now also allows `'apiKey'`, plus a new test asserting the
  apiKey-auth allow-list is exactly `['POST /api/v1/intake/website-enquiries']`.
- **`lib/rate-limit.ts`**: `intakeKeyRateLimiter` (60/minute per
  `req.apiKeyCtx.apiKeyId` — every request counts, not just failed ones,
  unlike the login limiters: this bounds request *volume*, not brute-forcing)
  and `intakeIpRateLimiter` (120/minute per `req.ip`), both documented
  inline with D71's honest caveat about the per-IP one on Render given
  `TRUST_PROXY=false` (D60, untouched).
- **`logger.ts`**: added `'req.headers["idempotency-key"]'` to the existing
  redact list, defense-in-depth consistent with the file's own "in case a
  future change does" reasoning. Confirmed (did not re-add)
  `req.headers.authorization` was already redacted, and that
  `request-log.ts` only ever logs method/route/status/duration/userId —
  never a header or body directly.
- **`modules/api-keys/`** (Admin only, `PERMISSIONS.SETTINGS_MANAGE`):
  `createApiKey`, `listApiKeys` (never returns a hash or the raw key —
  `keyPrefix` only), `revokeApiKey` (409 `ALREADY_REVOKED` on a second
  call, same convention as every other archive-style 409), `rotateApiKey`
  (revoke-old-plus-create-new in one transaction, new key keeps the old
  key's name). `POST`/rotate return the raw key exactly once, in
  `apiKeyCreatedResponseSchema`'s distinct shape — never the same shape
  `GET` returns.
- **`modules/intake/`** — three files, per D71's own breakdown:
  - `intake-mapping.ts` (`mapIntakeFields`): the lenient field mapper. A
    short alias list per target field (e.g. email only ever tries `email`;
    phone tries `phone`/`phone_number`/`phoneNumber`/`mobile`), everything
    else copied into `capturedFields` unchanged. `formType` → `sourceDetail`
    via a lookup table for the roadmap's four named form types, falling
    back to `Website / <formType>` for anything else — not a rejection, so
    a form type the website adds later still produces a reasonable label
    instead of failing.
  - `intake.service.ts` (`processWebsiteIntake`): the `(organizationId,
    externalId)` lookup runs first, against the raw body, exactly as D71
    specifies — `websiteEnquiryIntakeSchema.parse()` is never called until
    that lookup finds nothing. **A judgment call beyond D71's literal text**:
    a replay of a previously-`REJECTED` submission re-throws the *same*
    stored error as the same `422`, rather than being treated as a
    not-applicable case — read as a natural extension of "a repeat
    Idempotency-Key must return the original result," applied to every
    outcome the original call could have had, not only a success. Flagged
    here in case a narrower reading was intended. Honeypot hits store
    `SPAM` via a dedicated path that never calls the Lead-creation
    transaction at all. A genuine mapping failure (no email or phone)
    stores `REJECTED` with the Zod/mapping error message. On success: one
    `$transaction` creates the Lead (source "Website", looked up by name
    exactly like `leads.service.ts`'s existing "Manual" lookup) and the
    `WebsiteSubmission` row already as `LEAD_CREATED` with `leadId` set (one
    insert, not create-then-update) and writes the audit row; outside that
    transaction, `findDuplicateLeads({ orgId }, ...)` (no full
    `RequestContext` needed, per the groundwork already laid before this
    session) supplies `possibleDuplicateLeadIds`. **Audit rows for intake
    deliberately bypass the shared `writeAudit()` helper** — that helper
    hard-codes `actorId` to a `RequestContext`'s `userId`, which does not
    exist on this no-human-user path; a small local `writeIntakeAudit()` in
    `intake.service.ts` writes `actorId: null` and
    `metadata: { submissionId, apiKeyPrefix }` directly, for every outcome
    (success, honeypot, and rejection — "intake rejections" is explicitly
    one of the architecture doc's own audited actions, not just successes).
  - `intake.routes.ts`: the one route in this app with no `validate: {
    body }`, with an inline comment explaining why, per D71's instruction
    to flag the deviation in the file itself, not just here.
- **`modules/enquiries/`** (same visibility as Leads — `LEADS_READ` for
  list/detail, `LEADS_WRITE` for mark-spam, `RECORDS_ARCHIVE` for
  archive/restore, identical convention to every other archivable
  resource): list (status/formType/archived/date-range filters, plus `sort`
  — kept for consistency with every other list endpoint even though D71's
  item 10 text didn't name it explicitly, flagged to the user and kept per
  their reply); detail (adds the raw `payload` and a small linked-lead
  summary, list rows never carry `payload`); `mark-spam` (409
  `ALREADY_SPAM` on a second call; archives the linked Lead in the same
  transaction if one exists and isn't already archived — a no-op, not an
  error, if it's already archived); archive/restore (the same
  `ALREADY_ARCHIVED`/`NOT_ARCHIVED` convention every other resource uses).
- **Wired into `app.ts`**: the global `attachApiKeyContext` mount and all
  three new route registrations (`registerApiKeysRoutes`,
  `registerIntakeRoutes`, `registerEnquiriesRoutes`) — built incrementally
  alongside each module for testability, then re-read end to end as a final
  confirmation pass (item 11).
- **Testing, added throughout, not batched to the end**: API-key
  hashing/rotation/revocation including "a revoked/rotated key stops working
  on its very next request" (`tests/middleware/api-key-auth.test.ts`,
  testing `attachApiKeyContext` directly, the same way `csrf.test.ts` tests
  `enforceOriginAndContentType` directly); the CSRF exemption's own unit
  tests; the route-registry allow-list; a full intake suite
  (`tests/intake/`) — happy-path field mapping across all four form types,
  duplicate-email/phone warnings, idempotency (including the required "same
  key, second time with an invalid body, returns the original untouched"
  test, and a replayed-`REJECTED`-stays-`REJECTED` case), honeypot (`SPAM`
  status, no Lead, byte-identical success shape — asserted via an exact key
  set, not just a few fields), validation/rejection (missing
  `Idempotency-Key`, mapping failure, malformed envelope, oversized body),
  the three D71 Origin-exemption scenarios (cookie-no-key → 401,
  no-Origin-valid-key → 201, valid-key-wrong-Content-Type → 415), per-key
  rate limiting (429 on request 61, using requests that fail fast inside the
  handler so the test doesn't need 61 real Lead-creation transactions), and
  cross-organisation isolation; a full enquiries suite covering list
  filters, detail, mark-spam (including the linked-Lead archive and the
  409), archive/restore, Staff-equal-access (these routes aren't
  role-restricted, so this proves Staff isn't *accidentally* blocked,
  mirroring the Admin-only sweep done for api-keys), 404 isolation across
  organisations. `apps/api` test count: 359 (start of this session) → 402
  (after the intake endpoint, item 9's checkpoint) → **409** (after
  enquiries, item 10).
- **Verified (real output, every checkpoint)**: `pnpm typecheck`/`pnpm lint`
  clean across the whole repo at every stage, 0 errors throughout (the same
  3 pre-existing React Compiler warnings in files this work never touched).
  Final full-repo `pnpm test`: **apps/api 409/409, apps/web 91/91.**

## D73 — Day 5a frontend: the API Keys and Enquiries screens (2026-11-24)

- **`/settings/api-keys`** (the first route under `/settings` in this app —
  `apps/web/app/(protected)/settings/api-keys/`), Admin-gated the same way
  `/users` already is: a client-side redirect to `/forbidden` for Staff
  (the real control is the API's own `settings:manage` permission check;
  this is only so Staff don't see a broken page if they land here directly),
  plus a new nav item in `app-shell.tsx` gated on `isAdmin`, placed right
  after Users.
  - **Create and rotate both need a "shown exactly once" raw key reveal,
    not just a toast or a plain confirm** — `CreateApiKeyDialog` is a single
    `Dialog` with two internal steps (the name form, then — on success,
    without closing — the raw key in a read-only, auto-selecting input with
    a copy button and an explicit warning that it won't be shown again).
    `RotateApiKeyDialog` needed its own component, not a reuse of the
    existing `ConfirmActionDialog`, for the same reason: rotating also
    returns a brand-new raw key that needs the identical reveal treatment,
    which a plain confirm-dialog has no way to show.
  - Revoke reuses `ConfirmActionDialog` unchanged (a true one-action-behind-
    one-confirmation case, like every archive/deactivate action already in
    this app).
  - The list table shows `keyPrefix` (never a hash, never the raw key after
    the reveal closes), an Active/Revoked badge, `lastUsedAt`, and
    `createdAt` — no search or filtering, since D71's plan didn't ask for
    any and the roadmap's own API-key feature (Day 5, package 5.1) has no UI
    at all in the original brief, only a CLI script; this session's earlier
    decision to build an Admin-only in-app screen instead (the Day 5a plan
    recorded in D71) is the entire reason one exists.
- **`/enquiries`** (`apps/web/app/(protected)/enquiries/`), visible to both
  roles — a new nav item placed next to Deals, no role gating at all (the
  API itself has none for these routes either; see D72).
  - List: the shared `DataTable` component (the same one Leads/Companies/
    Contacts/Deals already use), URL-synced filters via the existing
    `useListUrlState` hook (status, form type as a free-text filter — there
    is no fixed form-type list to build a `Select` from, since the real
    website's form types are only known from the roadmap's documentation,
    not confirmed against real code — received-date range, archived
    toggle), sortable columns, a direct link to the linked Lead when one
    exists.
  - Detail: the shared `RecordLayout` component (the same key-fields-strip-
    plus-tabs shell Companies/Contacts/Leads/Deals already use) — an
    Overview tab (external id, submission id, any stored error, and the
    linked Lead's own key fields inline) and a Raw Payload tab (the stored
    JSON, pretty-printed in a `<pre>` block — deliberately the simplest
    possible viewer; nothing in D71's plan asked for syntax highlighting or
    a collapsible tree, and adding one would be scope beyond what was
    asked). Mark-spam, archive, and restore are all `ConfirmActionDialog`
    reuses, same pattern as every other archivable resource's detail page.
  - `lib/enquiry-presentation.ts`: a new status-label/badge-variant mapping
    file, mirroring `lib/lead-presentation.ts`'s existing tone logic exactly
    (a successful outcome is "success"/green, a failed one "danger"/red,
    spam "warning"/amber).
- **No new component tests added for either screen** — matching this
  project's own established, deliberate scope choice for Companies/
  Contacts/Leads' list and detail page clients in Day 2 (manual coverage
  instead; see `docs/PROJECT-STATE.md`'s open-items list), not an oversight
  specific to this session.
- **Manual verification is limited, and this is stated plainly rather than
  implied otherwise**: this environment has no browser-automation tool (see
  `docs/NEXT-SESSION-START.md`'s "Open items"), so neither screen has
  actually been clicked through. What *was* checked: both dev servers were
  started, `/enquiries`, `/settings/api-keys`, `/`, and `/login` all
  returned `200` through the Next.js proxy (no server-side crash in the new
  routes), and `GET /api/v1/enquiries`/`GET /api/v1/api-keys` both correctly
  returned `401` unauthenticated through that same proxy, confirming the new
  API routes are reachable end to end — then both servers were shut down
  cleanly by exact PID, with ports 3000/4000 confirmed clear afterward.
  Actually using either screen (dialogs, copy-to-clipboard, filters, the
  payload viewer, both themes) is unverified and needs the user.
- **Docs for this whole feature**: `docs/intake-contract.md` (new — the full
  written contract: headers, body shape, the field-mapping table, response
  table, idempotency and honeypot behaviour) and
  `apps/api/scripts/replay-intake.sh` (new — a small, human-run `curl`
  script walking through a success, a replay-with-an-invalid-body, a
  honeypot hit, and a rejection, against a local API only; per the original
  brief's ask for "a documented curl example and a small test script"
  instead of touching the real website). The script's syntax was checked
  (`bash -n`) and its four scenarios mirror cases the automated intake suite
  already exercises line-for-line; it was not run live against a real
  server and a real key, to avoid creating persistent demo data in the
  shared local `crm_dev` database without asking first — the user can run
  it themselves against their own key.

## D74 — Day 5a audit follow-up: closing two real test-coverage gaps the user found by asking for proof, item by item (2026-11-24)

After D72/D73's report, the user asked for a plain, per-refinement
accounting of D71's eight binding items: DONE-and-proven, or
documented-only. That audit (done by actually grepping the test files, not
from memory) found two genuine gaps — implemented correctly, but never
independently verified by a test — and two items that were already fully
proven. The user then asked for small tests closing the two real gaps, plus
one item (per-IP rate limiting) that needed a new testable seam to prove at
all without 120+ real requests. This entry records what was added; D72/D73
are left as written, as the accurate checkpoint reports they were at the
time, rather than edited retroactively.

- **Gap 1 — the key-hashing/comparison mechanism itself had no dedicated
  unit test**, only end-to-end proof via the real middleware (right key
  works, wrong key doesn't). New `tests/lib/api-key.test.ts`: `generateApiKey`
  (correct literal prefix, a `keyPrefix` that is itself a prefix of the full
  key and longer than the bare literal prefix, a consistent key length, 50
  consecutive calls all distinct); `hashApiKey` (deterministic, different
  keys hash differently, never equals the raw key, a 64-character lowercase
  hex SHA-256 digest); `verifyApiKeyHash` (`true` for a matching pair,
  `false` for a mismatched same-length pair, and — the specific case this
  function exists to guard, per its own doc comment about
  `crypto.timingSafeEqual` throwing on mismatched buffer lengths — `false`
  without throwing for differently-sized input in both directions).
- **Gap 2 — nothing read back a real `auditEvent` row to confirm D71's
  logging/audit-minimisation promise, and the new `Idempotency-Key` redact
  path had no test either** (consistent with the pre-existing
  `authorization` redact line, which also had none — but the user asked for
  it tested here regardless). New `tests/intake/audit.test.ts`: after a
  successful intake, a honeypot hit, and a rejection, reads back the real
  `auditEvent` row for that submission and asserts `actorId` is `null`,
  `metadata` deep-equals exactly `{ submissionId, apiKeyPrefix }` (not just
  "contains" — `toEqual`, so an accidental extra field would fail this too),
  and that the raw key, the `Idempotency-Key` value, and the submitted
  name/email/phone/message appear nowhere in the serialised row, for all
  three outcomes. **`logger.ts` refactored**: the redact path array is now
  a named export, `LOG_REDACT_PATHS`, used by the real `pino()` call instead
  of an inline literal — the single source of truth needed so a test could
  both assert on the exact path list *and* feed that exact config into a
  throwaway `pino` instance writing to a capturable stream, proving the
  `Idempotency-Key` and `Authorization` headers are actually censored (not
  just named in a list somewhere), while an unrelated field passes through
  untouched — new `tests/logger.test.ts`.
- **Per-IP rate limiting — the mechanism itself had no test at all**
  (only the per-key limiter did, via 61 real requests, which is cheap since
  they fail before touching the database). Hitting the real 120/minute
  per-IP ceiling the same way would need 121 real requests per test run;
  instead, `lib/rate-limit.ts`'s per-IP limiter was refactored from a fixed
  singleton into `createIntakeIpRateLimiter(ceiling, windowMs?)`, the exact
  same ceiling-parameterised-factory pattern this file's own
  `createGlobalLoginFloodLimiter` already established for the login flood
  limiter — the production singleton is just that factory called once with
  the real 120 ceiling. New test in `tests/intake/auth-and-rate-limit.test.ts`
  (`describe('intake per-IP rate limiting (isolated, low-ceiling)')`)
  proves the mechanism trips at a low test ceiling (3). **Said as plainly in
  the test's own comment as here**: this proves the rate-limiting *code*
  works as written. It does not and cannot prove that `req.ip` is a genuine,
  distinct value per real-world caller once this runs on Render —
  `TRUST_PROXY` stays `false` (D60, untouched), and nothing in a local test
  process can simulate Render's actual edge/load-balancer network path. That
  remains reasoning only (D60/D71/D72), exactly as already documented, now
  with an explicit note that the new test doesn't change that.
- **The one item that is, honestly, reasoning-only by design and needs no
  test**: the spam/rejected-rows retention note (D71) is a recorded decision
  *not* to build a retention policy — there is no behaviour to assert on.
- **`docs/DAY-5A-SUMMARY.md` gained an explicit "What is tested vs.
  reasoning only" table**, one row per one of D71's eight refinements,
  naming the exact test file (or stating plainly that an item is
  documentation-only) — so a future reader never has to reconstruct this
  from `decisions.md`'s prose.
- **Testing**: 18 new tests (11 in `tests/lib/api-key.test.ts`, 3 in
  `tests/intake/audit.test.ts`, 3 in `tests/logger.test.ts`, 1 in
  `tests/intake/auth-and-rate-limit.test.ts`'s new per-IP describe block).
  `pnpm typecheck`/`pnpm lint` clean across the whole repo (same 3
  pre-existing `apps/web` warnings, 0 errors). Full repo `pnpm test`:
  **apps/api 427/427 (up from 409), apps/web 91/91 — 518 total.** No
  schema, migration, permission, or dependency change.

## D75 — Bug fix, found in manual testing: Rotate on the API Keys screen never showed the new raw key (2026-11-24)

The user found this by actually clicking through the app: creating a key
correctly showed the "shown once" reveal view, but rotating one revoked the
old key and created the new one (both visible in the list, and in the
database) without ever showing the new raw key to copy — silently locking
the integration out of ever seeing it.

- **Root cause**: `RotateApiKeyDialog` is only rendered for a row whose
  `apiKey.revokedAt` is falsy (`ApiKeysPageClient`'s
  `{!apiKey.revokedAt && (<RotateApiKeyDialog .../>...)}`). The original
  `handleRotate` called `queryClient.invalidateQueries(...)` to refresh the
  list **immediately** on a successful rotation, *before* `setNewKey(...)`.
  That refetch resolves almost instantly; the resulting re-render shows the
  just-rotated-out old key's row as revoked, so the `!apiKey.revokedAt`
  guard goes false and React **unmounts** `RotateApiKeyDialog` — destroying
  its `open`/`newKey` state and tearing the open dialog out of the DOM —
  right as, or just after, it should have shown the reveal view.
  `CreateApiKeyDialog` never had this problem: it is rendered
  unconditionally at the top of the page, never gated on any row's data, so
  the same immediate-invalidate-on-success never unmounts it.
- **Fix**: in both dialogs, the list is now invalidated only when the
  dialog actually **closes** (inside `onOpenChange(false)`, and only if a
  key was in fact created/rotated — i.e., `newKey`/`createdKey` is set),
  never the instant the mutation succeeds. The reveal view is shown first,
  on its own, with nothing refetching underneath it; only once the user
  clicks Done (or dismisses the dialog any other way — Radix routes every
  close path through the same `onOpenChange`) does the list refresh and the
  now-revoked old row disappear from the active set. `CreateApiKeyDialog`
  got the identical treatment even though it was never actually broken —
  same reveal-once dialog class, kept symmetric so neither can regress into
  this bug if either component's rendering context ever changes (e.g. if a
  future refactor moved the Create button inside a conditionally-rendered
  wrapper the way Rotate always was).
- **Verified as a real regression, not assumed**: before restoring the fix,
  the new frontend test (below) was run against the reverted, original
  buggy code and failed exactly as reported — the reveal view disappeared
  and the row showed "Revoked" instead. The fix was then restored and the
  same test passed. This is recorded here because it is read-only safety
  practice for a bug-fix session, not boilerplate: a test that cannot be
  shown to fail against the bug it claims to guard is not trustworthy.
- **Testing**:
  - Backend (`tests/api-keys/crud.test.ts`, new test): confirms the rotate
    response carries the raw key exactly once in the whole JSON payload
    (counted via a literal substring search, not just presence), and that
    neither the just-rotated-out old row nor the new row ever carries `key`
    or `keyHash` in a subsequent list fetch — the invariant the whole
    frontend fix depends on holding.
  - Frontend (`tests/components/api-keys-page-client.test.tsx`, new file):
    renders the real `ApiKeysPageClient` (not `RotateApiKeyDialog` in
    isolation — the bug was about the *parent's* conditional rendering, so
    an isolated component test could never have caught it), stubs
    `fetch` to serve a changing list (one active key, then that key revoked
    plus a new one, mirroring what a real refetch would return), clicks
    through Rotate → confirm → asserts the reveal view appears with the
    exact new key value, asserts it is **still** showing after a short
    delay (long enough for a wrongly-immediate refetch to have resolved and
    re-rendered, if the bug were still present), then clicks Done and
    confirms the list *then* refreshes to show the old row as Revoked.
  - `pnpm typecheck`/`pnpm lint` clean across the whole repo (same 3
    pre-existing `apps/web` warnings, 0 errors). Full repo `pnpm test`:
    **apps/api 428/428 (up from 427), apps/web 92/92 (up from 91) — 520
    total.** No schema, migration, permission, or dependency change.
    `docs/MANUAL-TEST-DAY5A.md` needed no edit — its rotate step already
    described the correct (now actually working) behaviour; only the code
    was wrong, not the script.

## D76 — Day 5 part (b) kickoff and CSV export: Leads, Companies, Contacts, Deals (2026-11-24)

Day 5b's approved scope: CSV export, a Docker "full" profile, a README
rewrite, an RBAC sweep, and a P0-vs-PRD freeze list — see
`docs/DAY-5B-SUMMARY.md` for the full plain-language account of the whole
session, including two real incidents found while building the Docker piece
(D77–D80 below). This entry covers CSV export only.

- **Scope confirmed with the user before building**: Leads, Companies,
  Contacts, and Deals get an export; Enquiries does not — the roadmap's own
  P0 text only ever named Leads and Deals, and Enquiries has no export
  requirement anywhere in the PRD or the 5-day plan. The user chose this
  explicitly when asked.
- **`apps/api/src/lib/csv.ts`** (new): `csvCell()` is the one function that
  decides a cell's final text — stringify, then neutralise formula
  injection, then RFC4180-quote, in that order. Formula-injection defence:
  a cell whose first character is `=`, `+`, `-`, `@`, a tab, or a carriage
  return gets a leading single quote, which Excel/Sheets/LibreOffice all
  treat as "force to plain text." RFC4180 quoting: a cell containing a
  comma, a double quote, or a line break is wrapped in double quotes with
  internal quotes doubled. `CSV_EXPORT_ROW_LIMIT = 10_000`, matching the
  5-day roadmap's own stated cap. 21 new tests
  (`tests/lib/csv.test.ts`), including the specific case where both
  defences must apply to the same cell in the right order.
- **Each of the four services** (`leads.service.ts`, `companies.service.ts`,
  `contacts.service.ts`, `deals.service.ts`) had its `listX`'s inline
  `where` object extracted into a private `buildXWhere(ctx, query)`
  function, reused by both the existing `listX` and a new `exportX(ctx,
  query)` — so an export can never drift out of sync with its list
  endpoint's filters, per CLAUDE.md's "reuse shared helpers" rule, and
  because the roadmap's "export respects the current filters" rule is only
  actually true if they share one implementation. `exportX` takes the same
  filters and sort as `listX`, ignores `page`/`pageSize`, and caps at
  `CSV_EXPORT_ROW_LIMIT` via a plain `take`. Each export query includes a
  small join for display names that the JSON list responses don't carry
  (owner name, lead-source name, company name, pipeline-stage name) —
  needed only because a downloaded CSV has no client-side app left to
  resolve an id to a name the way the browser UI already does.
- **New routes**, all gated on the existing, previously-unused
  `PERMISSIONS.REPORTS_EXPORT` (defined in `packages/shared` since Day 1 but
  never attached to a route before now — built, on reflection, for exactly
  this): `GET /api/v1/leads/export`, `/companies/export`, `/contacts/export`,
  `/deals/export`. `REPORTS_EXPORT` is not Admin-only, matching the PRD's
  "Staff: yes" for reports. Each is registered before its resource's `/:id`
  route, same reason `/leads/duplicates` already was (Express matches by
  registration order; `export` would otherwise be captured as an `:id`).
  Response: `text/csv; charset=utf-8`, `Content-Disposition: attachment;
  filename="<resource>-export-<date>.csv"`.
- **Frontend**: a small shared `buildExportHref(path, params)` helper
  (`apps/web/lib/export.ts`, 5 unit tests) builds the export URL from the
  exact same filter values each page already passes to its list query —
  not from `searchParams.toString()` directly, since a few filters (dates,
  `sort`) are normalised before being sent to the list hook and the export
  link must send the same normalised form. A plain `<a href>` "Download
  CSV" button (not a fetch+blob dance) was added to the Leads, Companies,
  Contacts, and Deals list pages, right next to each page's existing
  primary action — same-origin GET through the already-existing `/api/*`
  rewrite proxy, so the browser's native download handling and the
  session cookie both just work with no extra code.
- **Testing**: 19 new backend route tests across 4 new files
  (`tests/{leads,companies,contacts,deals}/export.test.ts`) — Admin and
  Staff can both export; unauthenticated is refused; the same filters the
  list endpoint accepts are respected; a formula-injection attempt in a
  real field is neutralised end to end; cross-organisation isolation holds.
  `pnpm typecheck`/`pnpm lint` clean throughout (0 errors, the same 3
  pre-existing `apps/web` warnings). Full repo test count after this entry:
  **apps/api 449/449 (up from 428), apps/web 97/97 (up from 92) — 546
  total** (before D77's rate-limit/connection-timeout additions, which add
  a further few tests — see D77/D78).

## D77 — Docker "full" profile: Dockerfiles, docker-compose, and two real bugs found by actually running it (2026-11-24)

The roadmap asks for Dockerfiles for both apps and a Compose `full` profile
that runs the whole stack in one command. Built, then verified by actually
building and running it end to end (not just trusting the design) — which
surfaced two genuine, pre-existing bugs unrelated to Docker itself, described
below, both fixed with a test. D78–D80 cover three further incidents found
during that same verification, each significant enough for its own entry.

- **Both Dockerfiles are deliberately single-stage**, not a minimal
  multi-stage/`pnpm deploy` build: the whole monorepo is installed and built
  inside the image, and the final container keeps the full workspace and
  devDependencies on disk. A conscious simplicity-over-image-size tradeoff
  for a local/demo "run the whole stack in one command," not a
  production-minimised image — revisit only if this is ever used for
  something other than a local demo.
- **Everything is copied into the image before `pnpm install`, not split
  into a cached dependency-only layer first** — found necessary by actually
  running the build: the root `package.json`'s own `"prepare"` script
  (`pnpm --filter @growspark/shared build && prisma generate`) runs
  automatically as part of `pnpm install` itself (an npm/pnpm lifecycle
  hook), and needs the real source of `packages/shared` and
  `apps/api/prisma` already present to succeed. The cost: this design has
  very little Docker layer-caching benefit — almost any file changing
  anywhere in the repo invalidates the `COPY . .` layer and forces a full
  `pnpm install` from scratch on the next build. Accepted for a one-build,
  many-runs local demo image; not revisited under this session's time
  budget.
- **`node:22.20.0-bookworm-slim` (Debian), not an Alpine base** — needs
  `apt-get install openssl` explicitly (Prisma's own engine postinstall
  prints a warning naming this exact fix when it can't detect a libssl
  version, which is exactly what happened the first time this was built
  without it) but avoids Alpine/musl's own well-known Prisma engine-binary
  quirks entirely.
- **A placeholder, build-time-only `DATABASE_URL`** (`ENV
  DATABASE_URL=postgresql://build:build@localhost:5432/build_placeholder`)
  is set in both Dockerfiles before `pnpm install`. Needed because the
  `"prepare"` script's `prisma generate` step requires `DATABASE_URL` to
  resolve to *some* syntactically valid connection string — Prisma 7's
  config loader (`prisma.config.ts`) throws `PrismaConfigEnvError`
  otherwise, even though `generate` never actually opens a connection, only
  reads `schema.prisma`. The real runtime value (`crm_docker`, D78) is set
  by `docker-compose.yml`'s `environment:` and always overrides this
  placeholder once the container actually starts. This also applies to
  `apps/web/Dockerfile`, even though that image never touches Prisma
  itself: a root-level `pnpm install` installs every workspace member's
  dependencies, including `apps/api`'s, so the same lifecycle script runs
  there too.
- **Bug found #1 — `express-rate-limit` v8's IPv6 validation, tripped for
  real only once this ran outside `vitest` for the first time.** The
  per-IP intake rate limiter's `keyGenerator` used `req.ip` directly; v8
  validates this at construction time and printed `ERR_ERL_KEY_GEN_IPV6` on
  every container start (non-fatal — the server still started — but a real,
  previously invisible issue: `NODE_ENV=test` makes the logger silent,
  D22, so this had never been seen printed before). The real concern
  isn't cosmetic: an un-normalised IPv6 key lets one caller rotate through
  billions of distinct `req.ip` values from a single `/64` allocation,
  defeating a per-IP limiter entirely. **Fixed**: `ipKeyGenerator(req.ip)`
  (the library's own exported helper, which normalises to a `/56` subnet)
  instead of `req.ip` directly, in
  `apps/api/src/lib/rate-limit.ts`. Verified against the existing
  `tests/intake/auth-and-rate-limit.test.ts` suite, unchanged and still
  green (loopback addresses are unaffected by the fix, per
  `ipKeyGenerator`'s own IPv4-mapped-address handling).
- **Bug found #2 — an unbounded database-connection timeout.** The very
  first time a fresh container's long-running server process made its
  first real database query (`GET /health/db`, via the raw `pg.Pool`
  `db/prisma.ts` exports — the same pool backs every Prisma query in the
  app, not just this one route), it took **over ten minutes** to respond, a
  genuine wall-clock measurement, not a guess (`time curl`, repeated to
  confirm, then instant — 0.12s — on every call after the first). Root
  cause: `pg.Pool`'s own default `connectionTimeoutMillis` is `0` — wait
  forever — so a one-time, apparently transient connection stall (Docker
  Desktop/WSL2 networking, never conclusively identified beyond "DNS
  resolution itself was fast, ruled out by direct testing inside the
  container") turned into an unbounded hang instead of a fast, retryable
  failure. **This is not Docker-specific** — the exact same unbounded wait
  could happen against Supabase in staging under a transient network blip.
  **Fixed**: `buildDatabasePoolConfig`
  (`apps/api/src/lib/database-ssl.ts`) now always sets
  `connectionTimeoutMillis: 10_000` (10 seconds). A stalled connection now
  fails fast and the next request's `pg.Pool` simply tries again, rather
  than every request hanging indefinitely. New test in
  `tests/lib/database-ssl.test.ts` asserts this is always set and is
  `> 0`; the existing exact-equality test for the local-dev case was
  updated to include it.
- **Verified end to end, repeatedly, including after every fix below**:
  real container builds, real `docker compose --profile full up`, curl
  against real endpoints, a real login, real CSV export through the full
  proxy chain. Not just a design read through — see `docs/DAY-5B-SUMMARY.md`
  for the full account of what was actually run and observed.
- **Testing**: 1 new test in `tests/lib/database-config-guards.test.ts`
  (D78 below, for the `postgres` hostname), 1 new assertion group in
  `tests/lib/database-ssl.test.ts`. `pnpm typecheck`/`pnpm lint` clean.

## D78 — Incident: a Docker test run overwrote the real local Admin/Staff passwords in `crm_dev`; fixed with a dedicated `crm_docker` database (2026-11-24)

**What happened, plainly.** While verifying the Docker "full" profile for
the first time, the api container's `DATABASE_URL` pointed at `crm_dev` —
the *same* database and the *same* Postgres container native `pnpm dev`
already uses (same `docker-compose.yml` service, same volume). To prove a
real login worked, `pnpm db:seed` was run inside the container with
throwaway passwords. The seed **upserts** `admin@growspark.test` /
`staff@growspark.test` by email (D15) — so this overwrote the real,
already-set password hashes for both demo accounts in the user's own local
database. The user caught this from the report, confirmed they had
re-run their own `pnpm db:seed` locally to restore their real passwords,
and then set three firm rules for the rest of this session: the Docker
profile must use its own database with no way to ever touch `crm_dev`
again, a cold reviewer must get a working login with no manual step, and
this tool must never run `db:seed` or any other write against `crm_dev`
again without asking first.

- **Fix — a database of its own, not just a different config value that
  could drift back.** `docker/init-db.sh` now also creates `crm_docker`
  (alongside the existing `crm_test`) on any brand-new Postgres volume;
  the user's own already-initialised volume got the same database created
  by hand, once, the same way the init script would have (`CREATE DATABASE
  crm_docker OWNER growspark_dev` — additive only, confirmed `crm_dev`
  unaffected both before and after). `docker-compose.yml`'s `api` service
  now hardcodes `.../postgres:5432/crm_docker` — deliberately **not**
  `${POSTGRES_DB:-crm_dev}` interpolated from the same variable the
  `postgres` service itself uses, specifically so the full profile can
  never be pointed at `crm_dev` again just by an environment default
  changing.
- **`checkLocalDatabaseHost()`
  (`apps/api/src/lib/database-config-guards.ts`) needed widening first**:
  it only accepted `localhost`/`127.0.0.1`/`::1`, and would have refused to
  start against a hostname like `postgres` (the Compose service name the
  api container must use to reach the same Postgres container over the
  Docker network). Added `'postgres'` to its allowed set, with a comment
  explaining it is this repo's own fixed Compose service name, not a real
  remote host — the guard's actual purpose (never silently run against a
  real remote database) is unchanged. New test in
  `tests/lib/database-config-guards.test.ts`.
- **A cold reviewer gets a working login automatically, with fixed,
  documented, non-secret demo credentials** — `admin@growspark.test` /
  `staff@growspark.test`, password `dev-only-admin-password` /
  `dev-only-staff-password` (the same placeholder strings
  `apps/api/.env.example` already uses, reused on purpose so nothing new
  needs to be remembered). `apps/api/Dockerfile`'s `CMD` now runs `pnpm
  exec prisma migrate deploy && pnpm db:seed && node dist/index.js` — the
  seed step is new, and safe specifically because it can now only ever
  target `crm_docker`, a throwaway sandbox database nobody else uses,
  re-seeded idempotently (upsert, D15) on every container start.
  `APP_ENV: local` was also added to the api service's environment, so the
  optional, documented follow-up `docker compose --profile full exec api
  pnpm db:seed:sample` (richer fictional demo data) works without needing
  `--confirm` (`apps/api/src/lib/sample-seed-guard.ts`) — not run
  automatically, since the user asked only for a working login, not for
  richer data, and auto-running it would have been scope beyond what was
  asked.
- **Verified, carefully, after the fact**: a fresh container's first
  connection applies both migrations and seeds exactly 2 users into
  `crm_docker`; `crm_dev` was independently confirmed unchanged (row counts
  and the real admin/staff accounts' roles identical before and after) at
  every stage of this session from this point on, including at the very
  end (D80).
- **Standing rule for every future session, not just this one**: this tool
  must never run `pnpm db:seed`, `db:seed:sample`, or any other write
  against `crm_dev` without asking the user first, regardless of context —
  recorded here because it is a durable constraint, not a one-time
  apology.

## D79 — Incident: real `.env`/`.env.staging.local` files leaked into the built Docker images via a `.dockerignore` pattern that doesn't mean what it looks like it means (2026-11-24)

**What happened.** While investigating why a rebuilt container still
seemed to show `crm_dev`-looking data (itself later found to be a separate
port-collision issue, D80 — this incident was real regardless), a direct
`ls` inside the running api container found `apps/api/.env` **and
`apps/api/.env.staging.local`** — real local database credentials and real
staging/Supabase credentials — both present inside the built image.

- **Root cause**: `.dockerignore`'s `.env`/`.env.*` lines were bare
  patterns, written the same way `.gitignore`'s equivalent lines are. In
  `.gitignore`, a bare pattern with no slash matches at every directory
  depth. **`.dockerignore` does not work the same way** — Docker's ignore
  matcher (moby/patternmatcher) only matches a bare pattern at the context
  root; matching at any depth needs an explicit `**/` prefix. So `.env`
  excluded a root-level `./.env` (which doesn't even exist in this repo —
  env files live inside each app's folder) while doing nothing at all for
  `apps/api/.env`, `apps/api/.env.staging.local`, or `apps/web/.env`. This
  was found by actually inspecting a running container's filesystem, not
  by reading the `.dockerignore` file and assuming the gitignore-style
  pattern worked the same way here — and that distinction matters: reading
  the file and reasoning about it would have reached the same wrong
  conclusion the original author did.
- **Fix**: every pattern in `.dockerignore` now has both the bare and a
  `**/`-prefixed form (and the negations — `!.env.example` /
  `!**/.env.example` — the same way), so a secret file is excluded
  regardless of depth.
- **A second, related fix was needed to make the corrected `.dockerignore`
  actually buildable**: once real `.env` files were genuinely excluded,
  the build broke in a *different* way — `prisma generate` (triggered by
  the `"prepare"` lifecycle script, D77) needs `DATABASE_URL` to resolve to
  *something*, and previously it had been accidentally "working" only
  because the leaked real `.env` supplied one. Fixed with the placeholder
  `ENV DATABASE_URL=...` described in D77 — a second, independent fix, not
  a reversion of this one.
- **Clean-up performed on this machine, this session, with the user's
  explicit instruction**: both existing `growspark-sales-crm-api`/`-web`
  images were deleted (`docker rmi`, after stopping/removing the
  containers using them) and the *entire* Docker BuildKit cache was pruned
  (`docker builder prune -a -f`, confirmed `0B` reclaimable afterward) —
  not just the two image tags, since an overwritten tag's old layers can
  otherwise persist in the build cache or as untagged/dangling image data.
  Verified every unrelated image on the machine (13 Supabase images used by
  the user's own other project, `postgres:17-alpine`, `hello-world`) was
  untouched by checking before and after. Both images were then rebuilt
  clean and directly inspected (`ls -la /app/apps/*/.env*`) to confirm only
  `*.example` files are present.
- **Confirmed nothing was ever pushed anywhere.** Every Docker command run
  this session was `build`/`up`/`exec`/`logs`/`ps`/`rm`/`rmi`/`stop` against
  purely local image names with no registry host prefix — never `docker
  push`, `docker login`, or a `docker tag` naming a remote registry. The
  exposure, for the time it existed, was local-disk-only on this machine.
- **A permanent guard, not just a one-time fix**: `scripts/check-dockerignore.mjs`
  (new) asks the real Docker build to apply the real `.dockerignore`
  against a tiny throwaway `busybox` image, then inspects *that built
  image's actual filesystem* for any `.env`-style file that isn't a
  `.example`, printing and failing on anything it finds. Deliberately does
  **not** re-implement `.dockerignore` pattern matching in a script —
  exactly that kind of reimplementation is what produced this bug in the
  first place; asking Docker's own real build to apply the real file
  cannot repeat the same mistake. Wired up as `pnpm
  docker:check-env-leak`. **Proven to actually catch the original bug**,
  not just shown to pass now: run against a restored copy of the original,
  broken `.dockerignore`, it correctly fails and names all three leaked
  files; restoring the fixed version and re-running passes — the same
  "prove it fails against the bug it claims to guard" discipline D75
  already established for this project.
- **Security lesson, recorded plainly because the user asked for it to
  be**: `.dockerignore` is not `.gitignore` with a different filename, even
  though the syntax looks nearly identical — a bare pattern's matching
  depth is different between the two, and that difference leaked real
  secrets into a build artifact on the very first attempt. Any future
  `.dockerignore` change should either use `check-dockerignore.mjs` to
  verify it, or at minimum use explicit `**/` prefixes rather than trusting
  gitignore intuition.

## D80 — Incident: the Docker profile's host ports collided with native `pnpm dev`, causing Windows to silently serve native-dev traffic instead of the container's; fixed by moving to dedicated ports (2026-11-24)

**What happened.** After D78's fix, a careful, repeated re-test still
seemed to show `crm_dev` data through `http://localhost:3000`/`:4000` no
matter how many times the containers were rebuilt or recreated — directly
inspecting the running container (`docker exec ... node -e "fetch(...)"`,
bypassing the host port entirely) proved the container itself was correctly
isolated and had zero leads in `crm_docker` the whole time. The actual
cause: the user's own native `pnpm dev` (confirmed by inspecting the real
process command lines via `Get-CimInstance Win32_Process`) was *also*
running, bound to `0.0.0.0:3000`/`0.0.0.0:4000`, at the same time Docker had
its own `127.0.0.1:3000`/`127.0.0.1:4000` port mappings active. Windows
allowed both binds to coexist rather than erroring, and routed `curl
http://localhost:...` to the native (`0.0.0.0`-bound) process every time —
silently serving the wrong server instead of failing loudly, which is what
made this so easy to misdiagnose as a data-isolation bug when it never was
one.

- **Fix — different host ports, not a port-sharing convention to remember
  and get right every time.** `docker-compose.yml`'s `api`/`web` services
  now publish on **4100**/**3100** by default (`DOCKER_API_PORT`/
  `DOCKER_WEB_PORT`, both overridable), never 4000/3000 — so the Docker
  profile and native `pnpm dev` can run at the same time with no ambiguity
  at all, by construction, rather than by a documented rule someone has to
  remember. Container-*internal* ports are unchanged (the api process still
  listens on 4000 inside its own container, the web process on 3000 inside
  its own) — only the host-side published ports moved; nothing inside
  either container needed to change for this.
- **`ALLOWED_ORIGINS` updated to match** (`http://localhost:${DOCKER_WEB_PORT:-3100}`)
  — the browser's `Origin` header includes the port, and the CSRF check
  (`enforceOriginAndContentType`) requires an exact match; leaving this at
  `:3000` while the browser actually loads `:3100` would have made every
  write silently 403.
- **A second, independent bug found while re-verifying on the new
  ports**: the web container's rewrite proxy failed with `ECONNREFUSED
  127.0.0.1:4000` (then, after the api container was also recreated,
  `ECONNREFUSED <container-ip>:4000`) even though `docker exec ... printenv
  API_INTERNAL_URL` on the running container correctly showed
  `http://api:4000`, and the two containers could reach each other
  directly (confirmed with a raw `fetch()` from inside the web container).
  **Root cause**: `next.config.ts`'s `rewrites()` reads
  `process.env.API_INTERNAL_URL` once, and Next's *production build*
  (`next build`, run inside the Dockerfile) serialises the resulting
  destination into the build output — setting the correct value as a
  container environment variable *afterward*, at `docker run`/`docker
  compose up` time, has no effect on an already-built `.next`, because
  Docker Compose's `environment:` only ever applies once a container
  starts, never during the earlier `docker build`. The container had
  genuinely been running with the correct runtime env var the whole time;
  it just didn't matter, because the thing that needed the value had
  already run and frozen its answer before that env var could ever exist.
  **Fixed**: `apps/web/Dockerfile` now sets `ENV
  API_INTERNAL_URL=http://api:4000` **before** `RUN pnpm --filter web
  build` — always this exact value for this compose setup (the Compose
  service name and the api container's own internal port, neither of which
  `DOCKER_API_PORT` — the *host*-published port — ever changes).
- **Final verification, after both fixes, on the real new ports**: a real
  login via `http://localhost:3100` against the actual rebuilt containers;
  `GET /api/v1/leads` through the full proxy chain returns an empty array
  (genuinely fresh `crm_docker`, not `crm_dev`'s real data); a CSV export
  request succeeds through the same proxy chain; an unauthenticated request
  still gets a real `401`; `crm_dev`'s row counts and the real
  admin/staff users' roles were re-checked directly and are unchanged.
  Containers were stopped and removed afterward (`docker compose --profile
  full stop/rm`), leaving only the pre-existing, untouched `postgres`
  service running, exactly as it was before any of this session's Docker
  work began.
- **Full regression after all of D76–D80's fixes**: `pnpm
  typecheck`/`pnpm lint` clean across the whole repo (0 errors, the same 3
  pre-existing `apps/web` warnings). **apps/api 470/470, apps/web 97/97 —
  567 total.** (Two failures seen in one intermediate run were reproduced
  as resource contention from running heavy `docker exec`/`psql` commands
  concurrently with the test suite against the same shared Postgres
  container `crm_test` lives in — re-running the suite alone, with Docker
  idle, passed cleanly; not a real regression, not left unresolved.)

## D81 — The audit log Admin page: closing D76–D80's one reported gap (2026-11-24)

The user chose to build this now rather than accept the gap. The backend
route (`GET /audit-events`, filters, pagination, newest-first ordering)
already existed and needed no changes beyond the metadata safeguard below;
this entry covers the new frontend page and that safeguard.

- **Metadata is allowlisted at the response layer, not trusted as
  written.** Every real `writeAudit()`/`writeIntakeAudit()` call site in
  the codebase was read (not sampled) to build the list — every one
  already writes only names, ids, enum values, or arrays of *field names*
  (e.g. `changedFields`), never a password, a raw API key, or a full
  enquiry payload. Rather than trust that this stays true forever,
  `apps/api/src/lib/audit-metadata.ts`'s `sanitizeAuditMetadata()` is an
  **allowlist** (not a denylist) of exactly those known-safe key names,
  applied in `audit.service.ts`'s `toAuditEventResponse` before any
  metadata reaches the API response. An allowlist, deliberately, not a
  denylist: a denylist lets a brand-new field through by default the
  moment a future call site adds one and nobody remembers to list it as
  dangerous; this allowlist hides anything unrecognised by default
  instead, which is the direction a mistake should fail in for an
  Admin-only audit screen. Proven with a real end-to-end test
  (`tests/audit/list.test.ts`): a row is inserted directly with
  deliberately dangerous key names (`rawKey`, `password`, `passwordHash`,
  `token`, `sessionToken`, `secret`) and real-looking values, and the test
  asserts the full JSON response never contains any of those keys or
  values — not just that the known-safe fields are present.
- **Frontend**: `/settings/audit-log` (Admin-only — client-side redirect to
  `/forbidden` for Staff, same pattern as `/users` and
  `/settings/api-keys`; the real control is the API's own `audit:read`
  permission, unchanged), using the same `DataTable`/`useListUrlState`
  pattern every other list page already uses. Columns: When (date + time),
  Actor (resolved to a name via the existing `/users/options`, or
  "System" for the null-actor intake-path rows), Action (a cosmetically
  humanised label — `user.role_changed` → "User role changed" — the raw
  value is still what the Action filter matches against), Record (a link
  to the actual detail page for entity types that have one — lead,
  company, contact, deal, website submission/enquiry — plain text
  otherwise), and Details (the sanitised metadata, rendered as a compact
  `key: value` list). Filters: Action and Entity type (free-text inputs —
  `action`/`entityType` are plain strings in the schema, not a closed
  enum, same reasoning Enquiries' form-type filter already used, D73),
  Actor (a `Select` over `/users/options`), and a From/To date range —
  all four map directly to the existing `GET /audit-events` query
  parameters. **No interactive sort control**: the backend has always
  hardcoded `orderBy: { createdAt: 'desc' }` with no `sort` query
  parameter in its schema at all, and the user's own requirement was
  "sorting by time (newest first)," read as specifying the required
  (and only sensible) order for an audit trail, not as a request for a
  sort-direction toggle — kept as-is rather than adding backend scope that
  wasn't asked for.
- **Nav item**: "Audit Log" (a `history` icon), Admin-only, placed directly
  after API Keys in the sidebar's Admin section, per the user's instruction.
- **Testing**: 5 new backend unit tests
  (`tests/lib/audit-metadata.test.ts` — passthrough of every real key in
  use, dropping an unlisted key, dropping each of 8 specifically
  dangerous-sounding key names, `null`/non-object handling, returning
  `null` rather than `{}` once everything is dropped) plus 3 new backend
  integration tests in the existing `tests/audit/list.test.ts` (Staff
  refused with `403`, unauthenticated refused with `401`, and the
  poisoned-row end-to-end proof above — the existing filter/pagination/
  newest-first tests in that file already covered "Admin sees entries" and
  "filters work" and needed no change). 4 new frontend tests
  (`tests/components/audit-log-page-client.test.tsx`): Staff is redirected
  to `/forbidden` and renders nothing; an Admin sees a real entry rendered
  with its actor name resolved; changing the Action filter input updates
  the URL query (`router.replace` called with `action=...`) the same way
  every other list page's filters do; and a defensive check that the
  component itself never renders a raw-looking key/hash pattern even if
  it were somehow present (belt-and-braces on top of the backend proof,
  not a replacement for it).
- **Verified**: `pnpm typecheck`/`pnpm lint` clean across the whole repo (0
  errors, the same 3 pre-existing `apps/web` warnings). **apps/api
  478/478 (up from 470), apps/web 101/101 (up from 97) — 579 total, all
  passing.** README's permission table, `docs/MANUAL-TEST-DAY5B.md` (a new
  §3 with exact click-through steps, verifying no raw secret ever appears
  in the Details column), and this entry were all updated in the same
  pass. No schema or migration change — the existing `AuditEvent` table
  and `GET /audit-events` route needed nothing new.

## D82 — Bug found in manual testing: Excel's SYLK misdetection broke every CSV export; `check-dockerignore` rewritten off `sh` (2026-11-24)

Two independent fixes reported together; the user found both by actually
using what was built rather than trusting it.

**The CSV bug.** Opening `leads-export-2026-11-24.csv` in Excel on Windows
failed with "Excel has detected that the file is a SYLK file, but cannot
load it." Root cause confirmed by reading the raw first bytes of a real
export, not assumed: Excel has a long-standing, well-documented
misdetection where a text file whose very first cell is the bare two
letters `ID` gets sniffed as an old SYLK spreadsheet file (which
historically begins `ID;...`) instead of plain CSV, and Excel then refuses
to open it at all. **Every one of this app's four exports started their
header row with a bare `ID` column** — confirmed by grepping every export
column list, not sampled.

- **Fix 1 — renamed the first column in all four exports** to a
  resource-specific name that can never be the bare text "ID":
  `LEAD_EXPORT_COLUMNS` → "Lead ID", `COMPANY_EXPORT_COLUMNS` → "Company
  ID", `CONTACT_EXPORT_COLUMNS` → "Contact ID", `DEAL_EXPORT_COLUMNS` →
  "Deal ID" (all in their respective `*.service.ts` files).
- **Fix 2 — a structural guard, not just the four call-site renames**:
  `rowsToCsv()` (`apps/api/src/lib/csv.ts`) now throws immediately if the
  first column's header is ever the bare text "ID" again (case-
  insensitive, whitespace-trimmed), naming the exact SYLK misdetection in
  the error message. This is deliberate defense-in-depth: the four
  existing exports are fixed either way, but a *future* export built
  without remembering this specific Excel quirk would otherwise ship the
  same bug silently — now it fails loudly, at the point `rowsToCsv` is
  called, instead of shipping a file Excel can't open.
- **Fix 3 — a UTF-8 byte-order mark (BOM) now leads every export**, so
  Excel reads non-ASCII characters (e.g. the rupee sign, or an accented
  name) with the correct encoding instead of guessing from raw bytes. Not
  a replacement for fix 1/2 — both were asked for and both are real,
  independent defenses — just an additional correctness fix for encoding,
  done at the same time since it touches the exact same function.
- **CRLF line endings were already correct** — `rowsToCsv` already joined
  rows with `\r\n` before this session; confirmed, not changed.
- **Formula-injection escaping (the pre-existing defence from D76) is
  unaffected** — the BOM is prepended to the whole document after all
  per-cell escaping/quoting has already happened, so it cannot interact
  with, mask, or weaken that defence; verified with a dedicated test
  (quotes, commas, and a newline in the same document as the BOM, all
  still handled correctly).
- **Testing**: `tests/lib/csv.test.ts` gained a BOM-presence assertion
  (replacing the previous exact-string equality tests, now expecting the
  BOM prefix), a dedicated "starts with the BOM, never with the bare
  letters ID" test, a quotes/commas/newline-still-work-with-the-BOM test,
  and three tests for the new guard (throws for a bare "ID" header in any
  case/whitespace variant; does not throw for "Lead ID" or when "ID" is
  not the first column). Each of the four export integration test files
  (`tests/{leads,companies,contacts,deals}/export.test.ts`) gained an
  assertion reading the **raw** response text's first character code
  (`0xfeff`) and confirming the two characters immediately after it are
  never `ID` — proving this end to end through the real HTTP response, not
  only at the `rowsToCsv` unit level. Confirmed empirically, not assumed,
  that `supertest`'s `res.text` preserves a leading BOM exactly as sent
  (verified with a throwaway diagnostic test before relying on this) —
  the existing header-equality assertions pass regardless because
  JavaScript's own `String.prototype.trim()` already strips `﻿` as
  whitespace (part of the ECMAScript `WhiteSpace` production), which is
  why those assertions needed only a text update (the new "Lead ID" etc.
  headers), not BOM-handling logic of their own.

**The `check-dockerignore` bug.** `pnpm docker:check-env-leak` (D79) failed
on Windows cmd/PowerShell with `sh` not found — the guard script itself
was a POSIX shell script, which this project's own standing convention
(every other script here is Node/TypeScript, `apps/api/scripts/*.ts` run
via `tsx`, or root `scripts/dev.mjs`) never actually required, and Windows
has no POSIX `sh` on PATH by default.

- **Rewritten as `scripts/check-dockerignore.mjs`** — plain Node ESM, no
  build step, matching `scripts/dev.mjs`'s own existing root-level
  convention exactly (the only other root-level script). Every Docker
  invocation uses `spawnSync('docker', [...argv])` — never `execSync` or
  `shell: true` — so there is no shell anywhere, host or container: the
  inline throwaway Dockerfile is piped to `docker build -f -` via
  `spawnSync`'s own `input` option (no temp file needed), and `find`'s
  `(`/`-o`/`)`/`!` tokens are passed as literal, separate argv elements to
  `docker run <image> find ...` directly — no inner `sh -c` wrapper either,
  simplifying the original shell version rather than just porting it
  line-for-line. `docker` itself is a real executable on Windows (Docker
  Desktop installs `docker.exe` directly, not a `.cmd` shim), so none of
  `apps/api/scripts/lib/run-cli.ts`'s `process.execPath`-redirection
  machinery is needed here — that pattern exists specifically for
  npm/pnpm-installed JS CLIs that *do* get wrapped in a `.cmd` shim on
  Windows, which `docker` is not.
- **`package.json`'s `docker:check-env-leak` script updated** to `node
  scripts/check-dockerignore.mjs`; the old `scripts/check-dockerignore.sh`
  deleted, not kept alongside.
- **Proven to still catch the original bug, exactly the same way D79's
  version was** — not just shown to pass now: run against a restored copy
  of the original broken `.dockerignore`, it correctly fails and names all
  three leaked files (`apps/api/.env`, `apps/api/.env.staging.local`,
  `apps/web/.env`); restoring the fixed version and re-running passes.
  Confirmed the throwaway check image (`growspark-dockerignore-check:tmp`)
  is cleaned up after every run, pass or fail, via a `try/finally` around
  the whole check (the original `.sh` used a `trap ... EXIT`; the `.mjs`
  version's `finally` is the direct equivalent).
- **Verified end to end**: `pnpm run docker:check-env-leak` (via pnpm, not
  just `node scripts/check-dockerignore.mjs` directly) produces the same
  result.

**Full regression after both fixes**: `pnpm typecheck`/`pnpm lint` clean
across the whole repo (0 errors, the same 3 pre-existing `apps/web`
warnings). **apps/api 483/483 (up from 478), apps/web 101/101 (unchanged
— no web code touched this entry) — 584 total, all passing.** No schema,
migration, permission, or dependency change. Nothing committed or pushed.

## D83 — Day 5c, feature 1: Quotations — data model, status flow, numbering, endpoints, screens (2026-11-25)

Day 5c adds three missing PRD features in order: Quotations, Notifications,
Reports. The user approved the plan and these specifics before any code:
permissions `quotations:read`, `quotations:write` (and, later,
`reports:read`), all for both Admin and Staff; `pdfkit@0.20.2`; bundled Noto
Sans; percentage discounts; per-year numbering; new-enquiry notifications to
every active user. This entry covers Quotations as a whole; D84–D87 cover
the PDF and organisation details, the money rule, auto-expiry, and the
recorded PRD deviations.

- **Migration `20261124181711_add_quotations`** (additive only): enum
  `quotation_status` (DRAFT, SENT, ACCEPTED, REJECTED, EXPIRED); tables
  `quotations`, `quotation_line_items`, `quotation_counters`; eleven new
  nullable columns on `organizations` (D84). Generated with `prisma migrate
  diff --from-schema <previous> --to-schema schema.prisma --script` (no
  database touched), then hand-written CHECKs appended under the usual
  marker: percentages 0–100, money ≥ 0, `valid_until ≥ issue_date`, version
  ≥ 1, quantity > 0, non-blank number/description, line position ≥ 1,
  counter ≥ 1. **This tool was not permitted to apply the migration to
  `crm_test` itself** (an attempt was blocked; consistent with D71's
  precedent) — the user ran `pnpm db:verify-fresh`. Not yet applied to
  `crm_dev` (the user's `pnpm db:migrate`) or staging (`pnpm
  staging:migrate`), both the user's to run.
- **Percentages are `Decimal(5,2)`, not the schema's usual `Int 0..100`**
  (schema.prisma header convention) — a deliberate exception, because the
  brief's own example is a 33.33% discount, which an integer cannot hold.
- **Quotation fields**: number, version, company (required), contact
  (required), deal (optional), owner, status, issue date, valid-until,
  currency (INR), discount %, GST %, stored subtotal/discount/tax/total,
  terms, notes, sentAt, archivedAt. Totals are stored (so lists, sorting and
  Reports never recompute them) and always recomputed by the server on
  every write — any totals a client sends are ignored (Zod strips unknown
  keys; proven by a test that sends a fake `total`).
- **Relationship rules (server-side, 422/404)**: the contact must belong to
  the chosen company, or to no company; the deal must belong to the chosen
  company; every linked record must be in the caller's organisation (404
  otherwise, never 403).
- **Numbering**: `Q-YYYY-NNNN`, restarting each calendar year in the
  organisation's own time zone (a create at 20:00 UTC on 31 Dec is already
  1 Jan in Asia/Kolkata and gets `Q-2027-0001` — tested). Allocated by one
  atomic `INSERT ... ON CONFLICT (organization_id, year) DO UPDATE SET
  last_number = last_number + 1 RETURNING` inside the create transaction;
  the `(organization_id, number)` unique index is a second line of defence.
  Proven with 8 simultaneous creates (all distinct, consecutive) and a
  second organisation getting its own `0001`. A rolled-back create can leave
  a gap; duplicates are impossible.
- **Status flow (shared `QUOTATION_STATUS_TRANSITIONS`, enforced in the
  service)**: DRAFT → SENT; SENT → ACCEPTED | REJECTED; SENT → EXPIRED only
  automatically (D86); ACCEPTED, REJECTED, EXPIRED are final — re-quote with
  Duplicate. EXPIRED cannot be requested by hand (422). A disallowed
  transition is `409 INVALID_STATUS_TRANSITION`. Edit is Draft-only (409
  otherwise). Status changes and edits use a conditional `updateMany ...
  where status = <the status just read>`, so a concurrent change makes the
  loser get a 409 rather than silently overwriting. Archived quotations
  cannot change status (restore first); archive/restore work at any status.
- **Version**: starts at 1, +1 on every Draft edit. Shown on screen and in
  the PDF as the "PDF reference" (`Q-2026-0001-v3`, D84).
- **Duplicate**: new number, version 1, Draft, issue date today,
  valid-until today + 30 days, same company/contact/deal, same line items,
  percentages, totals, terms and notes; the caller becomes owner; sentAt and
  archivedAt are not copied. Allowed from any status (including archived).
  Audited with `duplicatedFromNumber`. Tested field by field.
- **Endpoints** (`/api/v1/quotations`): list (search on number or company
  name, status, company, contact, deal, owner, issue-date range, archived,
  sort by number/issueDate/validUntil/total/createdAt/updatedAt), create,
  get, PATCH (Draft only), `POST /:id/status`, `POST /:id/duplicate`,
  archive/restore (`records:archive`), `GET /:id/pdf` (D84), and `POST
  /calculate` — an addition to the approved plan, flagged to the user: the
  form's live totals call the server's money rule instead of doing any
  arithmetic in the browser (CLAUDE.md: no business logic in the frontend).
- **Audit**: `quotation.created/updated/status_changed/duplicated/archived/
  restored` (actor = the user) and `quotation.expired` (actor null, D86).
  `audit-metadata.ts`'s allowlist gained `number`, `version`, `total`,
  `duplicatedFromNumber` — business identifiers only; a test reads the rows
  back through `GET /audit-events` and asserts the exact metadata.
- **A pg@9 incompatibility found and fixed by running the tests, not by
  inspection**: the first draft re-read the finished quotation (with five
  relation includes) inside each transaction; Prisma issues those relation
  queries concurrently, which on a transaction's single pg connection
  printed pg@8's "client.query() when the client is already executing a
  query" deprecation (a hard error in pg@9). Fixed by reading the result
  after commit (`loadQuotationResponse`); the warning is gone from the
  whole suite.
- **Screens**: `/quotations` (DataTable; filters for search, status,
  company, owner, issued-from/to, archived; sortable number/issued/valid
  until/total), `/quotations/new` (accepts `?companyId=&dealId=`, prefills
  the contact from the deal's primary contact only while the contact box is
  still empty — D50's async-default lesson), `/quotations/[id]`
  (RecordLayout; line items, totals, terms/notes; Download PDF, Edit, Mark
  as sent, Accepted/Rejected, Duplicate, Archive/Restore),
  `/quotations/[id]/edit` (refuses outside Draft). A Quotations tab on Deal
  and Company pages (`QuotationsTab`, same bounded shape as `DealsTab`, with
  "New quotation" prefilled). Sidebar item after Deals.
- **Accepted → offer to mark the deal Won (never forced)**: after a
  successful Accept, if the quotation has a deal and that deal is still
  OPEN, a dialog offers "Mark deal as Won" / "Not now"; Won calls the
  existing `POST /deals/:id/close {status: WON}` — no new backend path. If
  dismissed, the quotation's Overview keeps a "linked deal is still open"
  notice with the same button. Tested both ways, and the test was shown to
  fail with the prompt disabled (D75's discipline).
- **Not built, on purpose**: a CSV export of the quotation list (not
  requested; Reports will export a quotations summary); an audit row for a
  PDF download (reads are not audited anywhere else in this app either).
- **Dev-server note, not a code issue**: with the user's own `pnpm dev`
  running, the newly created nested `/quotations/[id]/edit` route returned
  404 until its file was touched (the watcher missed a directory created in
  the same instant as its parent); a production `pnpm --filter web build`
  lists every quotation route correctly.

## D84 — Quotation PDF and the organisation's own header details (2026-11-25)

- **The user's choice, overriding the brief's earlier "browser print only"
  idea**: a real PDF, generated on demand from the quotation's data on every
  download, never stored, no headless browser. `pdfkit@0.20.2` (MIT, pure
  JavaScript; its dependencies fontkit/linebreak/fflate/png-js/@noble are
  all pure JS with no install scripts, so no `allowBuilds` change) plus dev
  `@types/pdfkit@0.17.7`, both exact pins. **0.21.0 deliberately avoided**:
  it was published 2026-11-20, four days before this decision; 0.20.2 had
  been out three months. `pnpm install --frozen-lockfile` passes, no peer
  warnings, no `minimumReleaseAgeExclude` entry needed.
- **Fonts**: Noto Sans Regular + Bold (SIL OFL 1.1), downloaded from the
  official notofonts repository and committed with their `OFL.txt` in
  `apps/api/assets/fonts/` (SHA-256 recorded in the PROJECT-STATE session
  log). Needed because the 14 standard PDF fonts have no rupee sign. A test
  asks the embedded font itself whether it has U+20B9 (true) and, to prove
  the check can fail, a Tamil letter (false).
- **Built in two layers**: `buildQuotationPdfModel()` (pure) turns the data
  into the exact strings printed — every amount through the shared
  `formatRupees`/`formatIndianDecimal` the screens also use (D85) — and
  `renderQuotationPdf()` only lays them out: seller header (left), title and
  meta (number, reference, dates, status, deal; right), Bill To, a
  line-items table that repeats its header row on every new page, the
  totals block, terms and notes, and a "reference · Page n of m" footer.
  Rendered and inspected visually (a one-page and a 45-line three-page
  quotation) from a scratch script before the tests were written.
- **Delivery**: the PDF is built in memory (a few KB) and sent with
  `Content-Type: application/pdf`, `Content-Disposition: attachment;
  filename="<reference>.pdf"`, `Cache-Control: no-store`. Buffered rather
  than piped straight to the response, so a failure part-way through still
  produces a clean JSON error instead of a truncated file.
- **"PDF reference" (PRD 13.1)** = quotation number + version
  (`Q-2026-0001-v3`), per the user — printed in the PDF meta and footer,
  used as the file name, and written into the PDF's document info.
- **What the tests prove about the PDF itself**: a complete PDF (`%PDF-` …
  `%%EOF`), pagination for long quotations, the reference and the exact API
  total present in the file's document info, and that the printed totals
  rows equal `formatRupees(<API value>)`. Text inside the page content
  streams is glyph-encoded (embedded subset font), so it is not asserted
  byte-for-byte without a PDF-parsing dependency; the model test covers
  every printed string instead.
- **Organisation header details — the user's preference, built as
  proposed**: eleven nullable columns on `organizations`: `legal_name`,
  `address_line1`, `address_line2`, `city`, `state`, `postal_code`,
  `country`, `phone`, `email`, `website`, `gstin`. No UI (Settings is out of
  scope). Filled from a JSON file by `pnpm org:set-details --file <path>`
  (local, the DATABASE_URL in `apps/api/.env`) or, from `apps/api`, `pnpm
  staging:set-org-details --file <path>` (through `loadStagingEnv`, which
  prints host and schema first). Both are dry runs unless `--confirm` is
  passed. The file is validated strictly: unknown keys rejected (a typo
  must not be silently ignored), GSTIN checked against the 15-character
  format and upper-cased, email checked, `""`/`null` clears a field, an
  absent key is left alone. Writes are audited
  (`organization.details_updated`, actor null, field names only). Template:
  `apps/api/org-details.example.json`. Nothing is seeded, so staging only
  ever holds what the owner writes. The PDF simply leaves blank fields off.
  This tool has not run either script.

## D85 — The quotation money rule and its rounding (2026-11-25)

**Rule (`apps/api/src/lib/quotation-money.ts`)** — exact decimal arithmetic
(Prisma's bundled decimal.js) at every step, never a JavaScript float; every
rounding is **half-up to 2 decimal places** (0.005 → 0.01, not
round-half-to-even):

```
line total      = round2(quantity × unit price × (100 − line discount %) / 100)
subtotal        = sum of line totals
discount amount = round2(subtotal × quotation discount % / 100)
taxable amount  = subtotal − discount amount
GST amount      = round2(taxable amount × GST % / 100)
total           = taxable amount + GST amount
```

Rounding happens exactly three times (once per line, once for the
discount, once for the tax), so the printed subtotal − discount + GST always
equals the printed total to the paisa (tested with a cents-level BigInt
check). Inputs (quantity, prices, percentages) are limited to 2 decimal
places and travel as strings; a JSON number is accepted but converted with
`String()` (shortest exact text) and validated as text, never multiplied as
a float.

- **Worked examples, each a test**: 3 × ₹0.10 = 0.30; with a 33.33%
  discount → 0.10, taxable 0.20, 18% GST 0.036 → 0.04, total **0.24**.
  3 × 33.33 = 99.99; 33.33% → 33.33; taxable 66.66; GST 11.9988 → 12.00;
  total **78.66**. 0.05 less 50% = 0.025 → **0.03** (half-up, not to even).
  0.10 + 0.20 = exactly 0.30. A 12-integer-digit price keeps every digit.
- **One formatter for every surface**: `packages/shared/src/money-format.ts`
  (`formatIndianDecimal`, `formatRupees`) works on the API's decimal string,
  never a JS number, with Indian grouping (`12,34,567.50`). The PDF and every
  quotation screen print through it, so "the PDF, the screen and the API
  show the same total" holds by construction, and is tested at each layer:
  the API returns 0.24; the PDF file's info carries `total INR 0.24` and its
  model prints `₹ 0.24`; the detail page renders `₹ 0.24` (web test
  asserting `formatRupees(<API value>)` row by row). The older `formatINR`
  (whole rupees, used by Deals and the dashboard) is untouched and
  deliberately not used for quotations.
- **`taxableAmount`** is returned by the API (and the calculate endpoint)
  rather than recomputed by the PDF or the browser.

## D86 — Quotation auto-expiry on read (2026-11-25)

No background worker exists (or was wanted), so a SENT quotation past its
valid-until date is expired when it is read. The user asked for three
guarantees; each is a test in `tests/quotations/expiry.test.ts`.

- **Correctness never depends on the write.** Every response, the list's
  Status filter and the PDF use the *effective* status: SENT with a
  valid-until date before the organisation's current calendar date reads as
  EXPIRED. The filter is expiry-aware SQL (`status=SENT` means "SENT and
  valid until today or later"; `status=EXPIRED` means "EXPIRED, or SENT and
  lapsed"), shared as `quotationStatusWhere()` so Reports can reuse it. A
  quotation is still valid on its valid-until date itself (tested).
- **The write is best-effort and can never fail the read.** Before a list,
  detail, PDF or status change, `expireLapsedQuotations()` flips lapsed rows
  organisation-wide (`updateManyAndReturn ... where status = 'SENT' and
  valid_until < today`) and writes one audit row per flipped quotation, in
  one transaction; any error is logged (`logger.warn`) and swallowed. Tested
  by forcing `prisma.$transaction` to reject: detail and lists still return
  200, still show EXPIRED, the EXPIRED filter still finds it, the SENT
  filter does not — and the stored row is provably still SENT with no audit
  row.
- **Audited as a system action**: `quotation.expired`, `actorId` null,
  metadata `{ number, fromStatus: SENT, toStatus: EXPIRED }`. Because the
  UPDATE re-checks `status = 'SENT'` under the row lock, five concurrent
  reads produce exactly one flip and one audit row (tested).
- **Limits, stated plainly**: an expired quotation nobody opens stays SENT
  in the table until the next quotation read in that organisation (anything
  that queries the table directly, bypassing the service, would see the
  stale status — which is why Reports must reuse `quotationStatusWhere`).
  Drafts never expire. Once expired, a quotation cannot be accepted (409
  naming the date and suggesting Duplicate).

## D87 — Known deviations from the PRD in Day 5c (approved), and future items (2026-11-25)

Accepted by the user as listed in the Day 5c plan; recorded here so none of
them is mistaken for an oversight.

1. **No product/service catalogue** (PRD 5.7, 13.1 "Product / Service").
   Quotation line items are typed in (description, quantity, unit price,
   discount %); nothing is picked from a catalogue, and there is no SKU or
   category. **Future item: product catalogue.**
2. **No CGST/SGST/IGST split.** One GST percentage per quotation (default
   18%, editable), printed as one "GST (x%)" line. Intra-/inter-state
   splitting, place of supply and HSN/SAC codes are not modelled. **Future
   item: GST split.**
3. **No PDF reports** (PRD 5.10 "PDF report output where useful"). Reports
   (feature 3) will be tables, simple charts and CSV only.
4. **Owner added to quotations.** PRD 13.1's quotation field list has no
   owner; the brief's list filter needs one, and every other sales record
   has one. Defaults to the creator; editable.
5. (From D84) **The PDF is regenerated on demand, never stored**; the PRD's
   "PDF reference" is the number + version string, not a stored file path.

## D88 — A Draft with a past valid-until date cannot be marked Sent (2026-11-25)

The user's answer to the open question in D83/DAY-5C-SUMMARY: sending a
quotation that is already out of date must be refused, not allowed to turn
Expired the moment it is sent. `changeQuotationStatus` now answers `409
VALID_UNTIL_PASSED` — "Valid-until date has passed, change it first." —
when the requested status is SENT and the stored valid-until date is before
the organisation's current calendar date. Valid until *today* is still
accepted (consistent with D86: a quotation is valid on its valid-until date).
Nothing is written on refusal (status, sentAt and the audit log are
unchanged — asserted). The detail page's existing confirm dialog shows the
server's message as its error banner; no frontend change was needed. Test:
`tests/quotations/crud.test.ts` ("refuses to send a draft whose valid-until
date has passed…"). `docs/MANUAL-TEST-DAY5C.md` §5 rewritten: expiry can no
longer be produced instantly through the UI, so that step now checks the
refusal, sends with valid-until = today, and looks again the next day.

## D89 — Day 5c, feature 2: Notifications — STARTED, stopped cleanly at the data layer (2026-11-25)

Stopped at the user's request (usage limit). What exists, and its state:

- **Migration `20261124191130_add_notifications` — complete and final for
  the approved plan, applied nowhere yet.** One enum `notification_type`
  (LEAD_ASSIGNED, DEAL_ASSIGNED, TASK_DUE_TODAY, TASK_OVERDUE, NEW_ENQUIRY,
  QUOTATION_ACCEPTED, QUOTATION_REJECTED) and one table `notifications`
  (id, organization_id, user_id → users, type, entity_id, dedupe_key NULL,
  read_at NULL, created_at); unique (organization_id, user_id, dedupe_key)
  — Postgres allows many NULLs, so only generated-on-load rows are
  de-duplicated; indexes (organization_id, user_id, created_at DESC) and
  (organization_id, user_id, read_at). Generated with `prisma migrate diff`
  (no database touched); no hand-written CHECKs needed. Safe to apply
  (additive, empty table, nothing reads or writes it yet).
- **Design choice: no text and no personal data stored.** A row holds only
  the type and the id of the record it is about (the record kind follows
  from the type: lead, deal, activity, website submission, quotation).
  `title`/`href` are built when the list is read, from the live record —
  e.g. "Lead assigned to you: <current lead name>" — so no second copy of
  a person's name is kept, and wording follows later edits.
- **Shared schemas written and exported** (`packages/shared/src/
  notifications.ts`): `NOTIFICATION_TYPES`, list query (`unreadOnly`),
  response (`id, type, title, href, readAt, createdAt`), list envelope with
  `meta.unread`, unread-count and mark-all-read envelopes.
- **Not yet written**: the service, routes, triggers, frontend, tests, and
  `'notifications'` in `apps/api/tests/helpers/reset-database.ts` (left out
  on purpose: adding it before `crm_test` has the migration would fail every
  API test at the global reset). Full remaining plan:
  `docs/DAY-5C-HANDOVER-PROMPT.md`.
- Verified at the stop: `pnpm typecheck` clean, `pnpm lint` 0 errors (same 3
  older warnings), `pnpm test` apps/api 540/540, apps/web 109/109 (649).

## D90 — Day 5c, feature 2: Notifications — built as approved (2026-11-25)

Resumed from D89 after the user ran `pnpm db:verify-fresh` (and `pnpm
db:migrate` for `crm_dev`). `'notifications'` was added to
`apps/api/tests/helpers/reset-database.ts` first, and the full API suite was
re-run to prove the baseline still held (540/540) before any feature code.
The migration from D89 needed no change.

- **Service (`apps/api/src/modules/notifications/notifications.service.ts`).**
  Writers: `notifyAssignment` (lead/deal; skips an unassigned record and an
  assignment the actor made to themselves), `notifyNewEnquiry` (every
  *active* user in the organisation; a deactivated user gets nothing),
  `notifyQuotationDecision` (the quotation's owner, unless the owner made the
  change), and `generateTaskNotifications`. All of them go through one
  `insertNotifications` (`createMany({ skipDuplicates: true })`), which logs
  (`logger.warn`) and swallows any error. Every trigger is called **after**
  its transaction has committed, never inside it, so a failed notification
  can neither roll back nor fail the main action (PRD §11). These writes are
  not audited (they are not business changes, and reads/mark-read are not
  audited anywhere else in this app), so `audit-metadata.ts` is unchanged.
- **Triggers wired in**: `createLead`; `updateLead` (only when the owner
  actually changes: re-saving the same owner or editing other fields
  notifies nobody); `createDeal`; `updateDeal` (same rule); `convertLead`
  (when it creates a deal: its owner is the chosen owner, else the lead
  owner, else the converter); intake (only a genuinely new lead: a replay, a
  honeypot hit or a rejection returns earlier and never notifies); and
  `changeQuotationStatus` (ACCEPTED/REJECTED only). Each transaction now
  also returns the previous owner, so the "changed" check needs no extra
  query.
- **Task due today / overdue, without a worker.** Generated for the signed-in
  user only, on `GET /notifications` and `GET /notifications/unread-count`:
  OPEN activities of type TASK assigned to them with `due_at` before the end
  of the organisation's current day (`orgDayBounds`, so "today" follows the
  organisation's time zone, not UTC; tested across the IST/UTC midnight
  boundary). Due today → `TASK_DUE_TODAY`, key `task-due:<activityId>:<org
  date>`; before today → `TASK_OVERDUE`, key `task-overdue:<activityId>`. The
  unique index `(organization_id, user_id, dedupe_key)` plus
  `skipDuplicates` makes repeated and concurrent loads safe (5 parallel
  loads produce no duplicates, tested). **Batch cap: 50 tasks per load,
  latest due date first** (`TASK_NOTIFICATION_BATCH_LIMIT`), so due-today
  tasks and recent overdue ones are always covered and a long backlog of
  very old overdue tasks can't slow every request. Best-effort: a failure
  here never fails the read (tested by forcing the query to throw).
- **Reading.** Titles and links are built per page with one query per record
  kind (never per row), each organisation-scoped: "Lead assigned to you:
  <name>", "Deal assigned to you: <name>", "Task due today: <subject>" /
  "Task overdue: <subject>" (link: the task's linked lead/contact/company/
  deal; every activity is linked, per the `activities_has_link` CHECK), "New
  website enquiry from <lead name>" (link: the enquiry), "Quotation <number>
  accepted|rejected (<company>)". A record that can't be found gets a
  generic title, never another organisation's data (tested). Wording
  follows later edits, because no name is stored (tested by renaming a lead).
- **Endpoints** (`auth: 'authenticated'`, no new permission, no permission
  table change): `GET /api/v1/notifications` (paged, `unreadOnly`,
  `meta.unread`, newest first), `GET /api/v1/notifications/unread-count`,
  `POST /api/v1/notifications/:id/read` (idempotent, keeps the first read
  time), `POST /api/v1/notifications/read-all` (`{ updated }`). Every query is
  scoped by organisation **and** user: another user's or organisation's
  notification is a 404 and is never counted, listed or bulk-marked (tested
  both ways).
- **Frontend.** `hooks/use-notifications.ts`. `NotificationBell` sits in the
  app-shell header, left of the user menu: a bell linking to
  `/notifications`, with a badge (capped at "99+") and an accessible label
  "Notifications, N unread". It refetches every **60 seconds**
  (`refetchInterval`) with `refetchIntervalInBackground: false`. Checked in
  the installed `@tanstack/query-core@5.108.0` source: an interval tick only
  fetches when `focusManager.isFocused()`, which follows the document's
  `visibilitychange`, and `refetchOnWindowFocus` (on by default) refetches as
  soon as the tab is visible again. The `/notifications` page has an All /
  Unread toggle (kept in the URL), an unread dot plus a screen-reader
  "(unread)", "Mark read" per row and "Mark all as read" (disabled when
  nothing is unread); opening an unread notification marks it read. Both
  mutations refresh the list and the bell together.
- **What this does to the free Render server (as asked).** Render's free web
  service sleeps after about 15 minutes with no incoming requests. **A
  visible tab sends one request a minute, so while anyone has the app open
  and visible, the API never sleeps**, which uses free instance hours around
  the clock. **A hidden tab (another tab in front, a minimised window, a
  locked screen) sends nothing, so the server can sleep after ~15
  minutes.** The next request then waits for a cold start (typically tens
  of seconds), and the bell catches up. Each poll is cheap: the task query
  plus the unread count, a few small indexed queries. This is Render's
  published free-tier behaviour as understood here; check Render's current
  pricing page before relying on the exact figures.
- **Differences from the PRD (reported to the user; not approved
  deviations).** PRD 5.8 lists notifications for "new leads, assignments,
  reminders, overdue work, deal changes and invitations", and 5.11 lists
  "notification preferences". The approved Day 5c plan covers new *website*
  leads (a manually created lead notifies only its owner, through the
  assignment rule), assignments, due-today tasks (standing in for
  "reminders"; the activity `reminderAt` field is not used) and overdue
  tasks. **Not built**: deal changes (stage moves, Won/Lost), invitations
  (this app has no invite flow, since an Admin creates users directly), and
  notification preferences.
- **Limits, stated plainly.** Not real time: the bell can lag by up to 60
  seconds. Task reminders exist only once the assignee opens the app (no
  email, no worker). A reminder stays in the list after its task is
  completed. Each task gets at most one "overdue" notification, ever, and at
  most one "due today" per day. Assignment notifications are not
  de-duplicated (reassigning A → B → A → B notifies B twice). Notifications
  are never deleted (no retention rule yet).
- **Tests.** API: `tests/notifications/{triggers,api,tasks,failure}.test.ts`
  (32 tests). These include a forced `notification.createMany` failure on
  lead create, intake, deal create and quotation accept (each still
  succeeds with its audit row, and an intake replay still returns the same
  lead), plus a control test proving the same request does notify when
  nothing is forced. Web: `tests/components/notification-bell.test.tsx` and
  `notifications-page-client.test.tsx` (12 tests). The polling-pause test
  was shown to fail (6 requests while hidden instead of none) with
  `refetchIntervalInBackground` temporarily set to `true`, then restored
  (D75's discipline).
- **Verified**: `pnpm typecheck` clean; `pnpm lint` 0 errors (the same 3
  older web warnings); `pnpm test` **apps/api 572/572 (up from 540), apps/web
  121/121 (up from 109), 693 total**; no pg deprecation warning; `pnpm
  --filter web build` lists `/notifications` (built alongside the user's
  running `next dev`, which Next 16 keeps in a separate `.next/dev` folder,
  per the installed docs); read-only smoke against the user's running dev
  servers (web PID 6960, API PID 9784, left untouched): both new GET
  endpoints answer 401 without a session, and `/notifications` answers 200.
  Not clicked through in a browser. Not committed (the user commits and
  pushes); nothing run against staging or written to `crm_dev`.

## D91 — Notifications: approved PRD deviations and future items (2026-11-25)

The user approved Notifications (D90) and accepted the five differences from
PRD 5.8/5.11 that D90 reported, as **approved deviations**:

1. **No notifications for deal changes**: stage moves and Won/Lost notify
   nobody (PRD 5.8 "deal changes").
2. **No invitation notifications**: the app has no invite flow (an Admin
   creates users directly), so there is nothing to notify about (PRD 5.8
   "invitations").
3. **No notification preferences** (PRD 5.11): every user receives every
   notification type that applies to them; nothing can be switched off.
4. **"Reminders" are covered only by "task due today"** (PRD 5.8
   "reminders"): the activity's own `reminderAt` time is not used, and calls
   and meetings get no reminder.
5. **A manually created lead notifies only its owner** (through the
   assignment rule, and only when the owner is someone other than the
   creator); only website enquiries notify every active user (PRD 5.8 "new
   leads").

**Future items added** (alongside D87's GST split and product catalogue):
**notification preferences** and **deal-change notifications**.

## D92 — Day 5c, feature 3: Reports (2026-11-25)

Built to the approved plan in `docs/DAY-5C-HANDOVER-PROMPT.md`.

- **Permission**: new `reports:read` (`PERMISSIONS.REPORTS_READ`), Admin and
  Staff (not on the Admin-only list), the one permission-table change
  approved. CSV downloads use the existing `reports:export` (D76). No
  migration, no new dependency.
- **API**: `GET /api/v1/reports?from&to&scope` returns all five reports in
  one response; `GET /api/v1/reports/:report/export?from&to&scope` returns
  one CSV (`report` ∈ `pipeline-by-stage`, `lead-sources`, `sales-by-owner`,
  `quotations`, `overdue-tasks`; anything else is 422). The query schema
  **is** the dashboard's (`reportsQuerySchema = dashboardQuerySchema`):
  optional ISO dates, `from ≤ to`, scope `all` (default) or `mine`.
- **One range rule for Home and Reports**: `getDashboard`'s inline
  date-range code was extracted to `resolveReportingRange()` in
  `workspace.service.ts` (behaviour unchanged, proven by the existing
  dashboard tests). A missing end takes the other end; no range = the
  organisation's current calendar month; every boundary is an organisation
  calendar day. The helpers Home already used (`countLeads`,
  `cohortConversionRate`, `closedDealCounts`, `wonRevenue`, `winRate`) are
  now exported and Reports' totals call **the same functions**, so the
  shared figures cannot drift. On the web side, Home's range + All/Mine
  controls were extracted to `components/dashboard/range-scope-controls.tsx`
  and are used by both pages (same URL parameters).
- **"Mine"** narrows by the same column Home uses: lead/deal/quotation
  `owner_id`, activity `assignee_id`. Both roles see organisation-wide data
  with "All", as Leads/Deals already allow.
- **The five reports** (archived records excluded everywhere, as on Home;
  all sums in Postgres NUMERIC, returned as 2-dp strings):
  1. **Pipeline by stage**: the current open snapshot, the date range
     ignored (stated on screen). Open stages only, from `getPipelineSummary`
     (Home's source), count / value / weighted value; totals = Home's
     "open deals".
  2. **Lead sources and conversion**: leads created in the range, by source,
     with how many of those are now Converted and the rate; totals = Home's
     "Leads created" and conversion rate.
  3. **Sales performance by owner**: deals closed (`closed_at`) in the
     range, by owner (unassigned kept as its own row): won count, won value
     and, **beyond the plan's "count and value"**, lost count and win rate,
     since PRD 5.10 names "deals Won/Lost" (cheap, same query); totals =
     Home's won, lost, won revenue and win rate.
  4. **Quotations summary**: quotations issued (issue date, inclusive) in
     the range, count and value by **effective** status through
     `quotationStatusWhere()` (D86), so a lapsed Sent quotation counts as
     Expired even if nobody has opened it. **Read-only**: Reports never runs
     the auto-expiry write (tested: the stored row stays SENT and no audit
     row appears).
  5. **Overdue tasks by assignee**: Home's "Overdue tasks" definition
     unchanged (open **tasks, calls and meetings** due before the start of
     the organisation's today), plus, as approved, a due date inside the
     range; count and oldest due date per assignee.
- **CSV**: one file per report through `rowsToCsv` (BOM, formula escaping,
  never a bare "ID" first header: "Stage", "Lead source", "Owner",
  "Quotation status", "Assignee"), rows plus a final **Total** row, plain
  decimals (`125000.50`, no ₹ or grouping) so a spreadsheet can sum them,
  "Unassigned" for a missing owner. Filename
  `report-<key>-<from>-to-<to>[-mine].csv`.
- **Screen**: `/reports` (sidebar item after Enquiries, both roles). Range
  and All/Mine controls, a "Showing … · everyone / only yours" line, and one
  card per report: a short definition, **Download CSV** (same filters as the
  screen), a table with a Total row (amounts via the shared exact
  `formatRupees`), and a bar chart for pipeline value, leads by source and
  won value by owner (reusing `DashboardBarChart`, which carries its own
  screen-reader table). No PDF (D87).
- **Reconciliation (PRD §12, "metrics reconcile with underlying data")**:
  `tests/reports/reconciliation.test.ts` seeds a deliberately mixed
  organisation (two owners plus unassigned, every status, in and out of
  range, the IST midnight edge, archived rows) and, for All, Mine-as-Admin
  and Mine-as-Staff, asserts every shared figure equals `GET /dashboard` for
  the same range, every report's rows add up to its totals (money summed
  exactly in paise), each quotation status count equals the Quotations
  list's own Status filter for the same issue dates, and Overdue over an
  all-time range equals Home's "Overdue tasks". **Shown to fail**: with
  the lead-sources query's `archived_at IS NULL` temporarily removed, the
  All case failed (9 vs 8), then passed again once restored.
- **Differences from PRD 5.10 (for the user to decide; not built, not yet
  approved deviations)**: leads by **status** and by **date** (a trend) are
  on Home's dashboard, not on Reports; **monthly revenue trend** is on Home
  only; **salesperson activity** (calls/meetings/tasks logged per person)
  is not a report; export is **CSV** only (opens in Excel; no .xlsx); no PDF
  reports (already approved, D87).
- **Worth knowing**: because the approved plan filters Overdue by due date,
  the default view ("This month") hides overdue items due in earlier months.
  Pick a wider custom range to see them all. The pipeline report ignores
  the range by design.
- **Tests**: API `tests/reports/{reports,reconciliation,export}.test.ts` (21)
  with a seeding helper `tests/helpers/reports.ts`; web
  `tests/components/reports-page-client.test.tsx` (5). Fixtures first failed
  on a wrong "23:30 IST the day before" timestamp (UTC −1 h instead of −6 h)
  and on 2-dp formatting (the pipeline summary passes `"100"` through; the
  report now always prints `"100.00"`, and the reconciliation compares
  exactly as decimals); a literal BOM character in a test regex tripped
  `no-irregular-whitespace` (now `﻿`).
- **Verified**: `pnpm typecheck` clean; `pnpm lint` 0 errors (the same 3
  older web warnings); `pnpm test` **apps/api 593/593 (up from 572),
  apps/web 126/126 (up from 121), 719 total**; `pnpm --filter web build`
  lists `/reports`; read-only smoke against the running dev servers (web
  PID 6960; API now PID 23016 — `tsx watch` restarted its own child when API
  files changed; nothing was stopped by this tool): `/api/v1/reports` and an
  export answer 401 unauthenticated, `/reports` answers 200. Not clicked
  through in a browser. Not committed; nothing run against staging or
  written to `crm_dev`.

## D93 — Day 6a, feature 1: Settings (2026-11-25)

Day 6a adds the last three PRD core features one at a time: Settings, global
search, CSV import. Plan approved by the user with these decisions: lead
sources and stages managed as below; search open to every signed-in user
with per-group read checks; import skips duplicate emails (archived records
count) and creates missing companies for contacts; 1 MB / 1,000 rows; the
user commits. **No migration, no new dependency, no new permission** —
everything uses the existing Admin-only `settings:manage`.

- **API** (`apps/api/src/modules/settings/`, all `settings:manage`):
  `GET|PATCH /settings/organization`; `GET|POST /settings/lead-sources`,
  `PATCH /settings/lead-sources/:id` (name and/or isActive), `PUT
  /settings/lead-sources/order`; `GET|POST /settings/pipeline-stages`, `PATCH
  /settings/pipeline-stages/:id`, `PUT /settings/pipeline-stages/order`,
  `DELETE /settings/pipeline-stages/:id`. Stage writes return the whole
  renumbered list. Shared schemas: `packages/shared/src/settings.ts`.
- **Organisation profile**: name, legal name, address, GSTIN, phone, email,
  website (the D84 PDF header columns). The D84 validator moved from
  `apps/api/src/lib/organization-details.ts` into shared (the API lib
  re-exports it, so `org:set-details` and its test are unchanged). Only
  fields whose value actually changes are written; one
  `organization.details_updated` audit row with the Admin as actor and the
  field **names** only; an unchanged save writes nothing. **Currency (INR)
  and time zone (Asia/Kolkata) are shown read-only** — the formatters assume
  INR/Indian grouping, and changing the zone would shift past reports and
  quotation numbering (approved-deviation candidate).
- **Lead sources**: add, rename, deactivate/reactivate, reorder (the full id
  list, every id once, else 422). No delete (leads reference their source).
  Names unique per organisation ignoring case (409). **"Website", "Manual"
  and "Import" are locked** (409 `LOCKED` on rename/deactivate; their names
  cannot be taken either) because intake, the manual lead form and CSV
  import find them by name. Audit: `lead_source.created/updated/
  deactivated/reactivated/reordered`.
- **Inactive sources, everywhere else** (found while building this, fixed):
  leads and deals previously accepted any source in the organisation. Now a
  lead/deal cannot be created with, or moved to, an inactive source (422 on
  `sourceId`), but an edit that resends the record's *own* current source
  still works. `GET /lead-sources` gained `?includeInactive=true` (each row
  already carried `isActive`): detail pages and the Leads list use it so a
  retired source's name still shows; lead/deal forms offer active sources
  plus the record's current one, labelled "(inactive)"
  (`selectableLeadSources`).
- **Pipeline stages**: rename any stage; change an open stage's probability
  (Won 100 / Lost 0 fixed, 422); add an open stage (placed after the last
  open one); reorder open stages (Won and Lost always stay last); delete
  only a **never-used** open stage — no deal (archived included) and no
  stage-history row may reference it (409 `STAGE_IN_USE`, "rename it
  instead") — and never the last open stage. Positions are renumbered 1..n
  in one transaction (rows are first shifted +10000, because the
  `(organization, pipeline, position)` unique index is not deferrable).
  **A probability change does not rewrite existing deals** (each deal copied
  its stage's probability on entry, D7/D47). Reordering changes the "first
  open stage" where new and reopened deals start — intended, stated on
  screen. Audit: `pipeline_stage.created/updated/reordered/deleted`.
- **Concurrency**: every structural change (add, reorder, delete) first
  takes `SELECT ... FOR UPDATE` on the organisation row, so two Admins
  cannot interleave a read-then-renumber. Proven: 5 parallel stage adds give
  positions 1..11 with Won/Lost last; with the lock removed the test fails.
- **Change password**: the user asked to confirm it signs out every *other*
  session and keeps the current one. It already did — it deletes all of the
  user's sessions and issues the caller a fresh cookie; the existing test
  proves both halves (other session 401, new cookie 200). No change there.
  **One real bug fixed**: a wrong current password answered **401**, which
  the web app's global handler treats as an expired session and signs the
  user out. Now **422 `VALIDATION_FAILED`** with a `currentPassword` field
  error; test updated and shown to fail against the old 401.
- **Screens**: `/settings` hub (both roles; Staff see only My profile,
  Admins also Organisation, Lead sources, Pipeline stages, and links to the
  existing Users, API keys and Audit log pages); `/settings/profile` (name,
  email, role read-only; change password with a type-it-again field);
  `/settings/organization`; `/settings/lead-sources` (up/down arrows, Add,
  Rename, Deactivate/Reactivate, "System" badge); `/settings/pipeline` (up/
  down for open stages, Add, Edit, Delete only when deletable). One shared
  `SettingItemDialog` validates with the same shared schema the API uses.
  Sidebar gained one **Settings** item for both roles; the existing Users,
  API Keys and Audit Log items were kept where they were. Admin pages send
  Staff to `/forbidden` (convenience only; the API is the control).
  `apiDelete` added to `lib/api-client.ts` (first DELETE call).
- **Left out (approved-deviation candidates, PRD 5.11)**: custom fields;
  editable currency/date format/time zone; saved filters (list filters are
  already in the URL); notification preferences (already D91).
- **Tests**: API `tests/settings/{organization,lead-sources,pipeline-stages}
  .test.ts` (20) + the updated change-password test; web
  `tests/components/settings-pages.test.tsx` (9). Shown to fail with the
  guard removed, then restored: wrong-password 401; the stage in-use check;
  the locked-source check; the settings lock (concurrency); organisation
  scoping on a lead-source write; the inactive-source check on leads; the
  dialog sending a probability for Won.
- **Verified**: `pnpm typecheck` clean; `pnpm lint` 0 errors (the same 3
  older warnings); `pnpm test` **apps/api 613/613, apps/web 135/135 (748)**.
  One full run had a single 10-second timeout in an unchanged quotation test
  (`tests/quotations/crud.test.ts`, "ignores any totals…") while the web
  suite ran alongside; it passed alone and in a second full run — noted as
  a load-related flake, not a failure of this change. `pnpm --filter web
  build` lists all five new pages. Read-only smoke against the user's
  running dev servers (web PID 6960, API PID 7188, untouched): the new API
  routes answer 401 unauthenticated, `/settings` and `/settings/profile`
  answer 200. Not clicked through in a browser.

## D94 — Day 6a, feature 2: Global search (2026-11-25)

Built to the approved plan. **No migration, no new dependency, no new
permission.**

- **API**: `GET /api/v1/search?q=` (`apps/api/src/modules/search/`), `auth:
  'authenticated'` (as approved, like Notifications D90). `q` is trimmed,
  2–100 characters (422 otherwise). The real gate is in the service: each
  record type is searched only if `hasPermission(ctx.role, <type>:read)`.
  Today both roles hold every read permission, so Staff see exactly what
  they can already see in the lists. Every query is organisation-scoped and
  excludes archived records. At most **5 results per group** (6 fetched, to
  set `hasMore`), newest-updated first; groups with no match are left out;
  fixed order Leads, Contacts, Companies, Deals, Quotations. Each result
  carries title, subtitle and link; each group a "see all" link to its list
  page with `?q=` (every list page already reads `q` from the URL).
- **Matching**: the list pages' case-insensitive `contains`, **per word**:
  every word typed (up to 5) must match at least one field, so "asha rao"
  finds first name Asha + last name Rao. Fields: leads — first/last name,
  email, phone, company name; contacts — first/last name, email, phone,
  **and their company's name** (added while testing: typing a company finds
  its people; consistent with leads); companies — name, email; deals — name,
  company name; quotations — number, company name. Quotation status is not
  shown in results, because a stored SENT may already be effectively
  EXPIRED (D86), and search must not run the expiry write (tested: stored
  row stays SENT, no audit row).
- **Found by the tests and fixed in search**: Prisma's `contains` passes
  `%` and `_` straight to ILIKE as wildcards, so searching `%%` matched
  everything. Search escapes them (`escapeLike`). **The same pre-existing
  quirk exists in every list page's `?q=` search** (leads, companies,
  contacts, deals, quotations, users). It cannot leak data (still
  organisation-scoped), it only over-matches; reported, not changed here.
- **Known difference**: the list pages' own search matches the whole text as
  one phrase, so a "see all" link for "asha rao" can show fewer rows on the
  list than search found. Reported; the list search was not changed.
- **Screen**: `GlobalSearch` (`components/search/global-search.tsx`) in the
  top bar, left of the bell, on every page, both roles. An ARIA combobox:
  `role="combobox"`, `aria-expanded`, `aria-controls`,
  `aria-activedescendant`, a listbox with one labelled group per record
  type, and a polite live region announcing "Type at least 2 characters",
  "Searching…", "No matches for …" or the result count. 250 ms debounce
  (existing `useDebouncedValue`); previous results stay visible while the
  next request runs. Keyboard: **Ctrl+K / ⌘K** or **/** focuses it (/ is
  ignored while typing in another field); ↑/↓ move across groups and wrap;
  Enter opens the highlighted result, or the top result once the shown
  results match what is typed; Esc closes, a second Esc clears. A "See all
  matching …" option appears only when a group has more than 5 matches.
- **Tests**: API `tests/search/search.test.ts` (8): length rules and 401;
  every type found with correct links; per-word matching and quotation
  number; **no other-organisation or archived record** (two organisations
  with identical names, plus an archived lead/company/contact/deal);
  5-per-group and `hasMore`; `%`/`_` literal; a group disappears when the
  role loses its read permission (the shared role table is edited in-test
  and restored); search never runs auto-expiry. Web
  `tests/components/global-search.test.tsx` (7): 2-character rule, one
  debounced request, grouping and See-all, arrow keys/wrapping/Enter,
  Enter-to-top and See-all navigation, Ctrl+K and "/" focus (but not while
  typing elsewhere), Esc, no-match message. **Shown to fail when the guard
  was removed, then restored**: organisation scope (leads), the archived
  filter (contacts), the per-group permission check, the wildcard escape,
  the debounce, and the "/"-while-typing guard.
- **Verified**: `pnpm typecheck` clean; `pnpm lint` 0 errors (the same 3
  older warnings; one new React-compiler error in the first draft — a
  `setState` inside an effect — was fixed by deriving the highlight from the
  current query instead); **apps/api 621/621, apps/web 142/142 (763)**;
  `pnpm --filter web build` passes; read-only smoke against the user's
  running servers: `/api/v1/search` answers 401 unauthenticated, `/` 200.
  Not clicked through in a browser.

## D95 — Day 6a, feature 3: CSV import of leads and contacts (2026-11-25)

Built to the approved plan, with the user's two additions (audit records
the import origin and counts). **No migration, no new dependency, no new
permission.**

- **API** (`apps/api/src/modules/imports/`): for each of `leads` and
  `contacts`, `GET /api/v1/imports/<entity>/template`, `POST
  .../preview`, `POST .../commit`. Declared per record type so each route
  names its own permission: `leads:write` / `contacts:write` (both roles).
  A contacts commit that would create companies also needs
  `companies:write` (403 otherwise; both roles have it today).
- **Stateless, nothing stored**: the browser reads the file as text and
  posts `{ csv, mapping? }`. Preview without a mapping returns headers, a
  sample value per column and a suggested mapping (from header aliases in
  shared `IMPORT_FIELDS`, e.g. "E-mail", "Mobile Number", "Full Name");
  preview with a mapping validates every row. **Commit parses and validates
  the whole file again from scratch** — nothing from a preview is trusted.
  The file is never written to disk or the database.
- **Parser** (`apps/api/src/lib/csv-parse.ts`, hand-written): BOM removed;
  CRLF, LF and lone CR; quoted fields with commas, line breaks and doubled
  quotes; lenient with a stray quote mid-field; an unclosed quote is a
  file-level error naming its line; comma only. Blank rows are skipped and
  counted. **Limits**: 1 MB of UTF-8 (bytes, not characters), 1,000 data
  rows, 50 columns — each a 422 with a plain message. The JSON body limit
  is 3 MB **on `/api/v1/imports/*` only** (JSON escaping can roughly double
  a CSV); every other route keeps 100 KB (tested: a 150 KB lead create is
  still 413).
- **Row rules**: the shared `createLeadSchema` / `createContactSchema`
  (lengths and the email-or-phone rule — over-long text is a row error,
  never truncated), plus, stricter than manual entry because spreadsheets
  are messy: **email format checked**; **phone** through the existing
  lenient parser and then the same strict E.164 check manual entry uses (a
  bare 10-digit number = +91), so imported numbers are stored exactly like
  typed ones. Name from First name, or Full name split at the first space.
  A row whose cell count differs from the header is an error (trailing
  empty cells are tolerated). Invalid formats are errors; **unknown
  look-ups fall back with a note**: an unknown or inactive source becomes
  "Import" with the original text kept as source detail; an owner email
  that is not an active user makes the importer the owner. Priority must be
  Low/Medium/High. Lead status is always New.
- **Duplicates (the user's decision: skip)**: by normalised email, against
  existing records of the same type in the organisation **including
  archived ones**, and within the file (first occurrence wins; later ones
  say "Same email as row N"). Only otherwise-valid rows claim an email, so
  an invalid row never blocks a later good one. Rows without an email are
  not duplicate-checked (email only, as approved).
- **Contacts and companies (the user's decision: create)**: a company name
  matching an **active** company (normalised name; oldest wins on a tie)
  links to it; otherwise the company is created in the same transaction,
  once per distinct name, owned by the importer, and the preview lists it
  ("Will create company X", plus a summary list). An archived company with
  the same name is not linked (a new one is created). A row that will not
  be imported never creates a company.
- **Leads keep unmapped columns**: values from columns set to "Don't
  import" are saved in the lead's existing `capturedFields` (header →
  value), so nothing typed is lost (PRD §9 data-quality rule); the preview
  names those columns.
- **Formula-like values** (`=…`, `+…`, `-…`, `@…`) are stored exactly as
  written and never evaluated; every CSV this app writes neutralises them.
  **Found by the template test and fixed**: this app's own CSV writer
  prefixes such cells with an apostrophe (D82), so its own exports — e.g. a
  phone written as `'+919840012345` — failed to re-import. Import now undoes
  exactly that prefix (`restoreNeutralizedCell`, the inverse of
  `neutralizeFormulaInjection`, unit-tested as an exact round trip); the
  value is still plain text and is neutralised again on any export.
- **Commit**: one transaction (60 s timeout) that first locks the
  organisation row (the same per-tenant lock as Settings, D93), so two
  imports of the same file at once cannot both pass the duplicate check
  (tested: 20 rows imported once, the second import skips all 20; fails with
  the lock removed). Leads via one `createMany`; contacts after one
  `createManyAndReturn` for new companies. **Exactly one audit row**:
  `import.completed`, entity type `lead`/`contact`, metadata `{ origin:
  'csv_import', entity, totalRows, imported, skippedDuplicates, errors,
  blankRowsSkipped, companiesCreated }` — counts only, never row contents
  (all keys added to the `audit-metadata.ts` allowlist). No per-record
  `lead.created` rows and **no notifications** for imported rows.
- **Errors file**: the commit response includes every skipped row as CSV
  text (built server-side with `rowsToCsv`: BOM, "Row", "Result",
  "Problem", then the original columns, formula-neutralised); the browser
  offers it as a download from memory. Not stored.
- **Template**: `GET .../template` returns two fictional rows whose headers
  map automatically (from the same field list the mapper uses).
- **Screens**: `/leads/import` and `/contacts/import` (an "Import CSV"
  button on each list page): 1 Choose file (1 MB checked in the browser too;
  sample-file link) → 2 Match the columns (first value per column, a select
  per column, hints, the server's mapping problems) → 3 Check before
  importing (counts, companies to be created, kept columns, All/Ready/
  Duplicates/Errors tabs, a row table with each row's errors and notes) →
  Import finished (counts, "Download the N skipped rows", links).
- **Left out (approved-deviation candidates)**: Excel `.xlsx` (needs a
  parsing library; Excel can save CSV UTF-8 — PRD 5.3 says "CSV/Excel");
  semicolon-delimited files; importing companies or deals; undo of an
  import; updating existing records from a file (the user chose skip);
  duplicate detection by phone or company name.
- **Tests**: API `tests/lib/csv-parse.test.ts` (10), `tests/imports/
  leads-import.test.ts` (8), `tests/imports/contacts-import.test.ts` (5) —
  permissions, template, mapping suggestions, wrong headers and bad
  mappings, one deliberately messy file (BOM, CRLF, blank rows, quoted
  commas/newlines, formula text, invalid email/phone/priority, unknown
  source and owner, duplicates in-file and against an archived record, a
  5,001-character note, a ragged row, a trailing comma, an unmapped column)
  checked row by row and against the stored records, the audit row and the
  errors file; empty/header-only/broken/oversized/too-long/too-wide files;
  the route-specific body limit; organisation scoping; concurrency; company
  linking/creation; companies:write. Web `tests/components/import-wizard
  .test.tsx` (5). **Shown to fail with the guard removed, then restored**:
  the duplicate check, organisation scoping of the duplicate lookup, the
  lock, the companies:write check, the apostrophe-prefix restore, the
  route-specific body limit, and the browser-side 1 MB check.
- **Verified**: `pnpm typecheck` clean; `pnpm lint` 0 errors (the same 3
  older warnings); **apps/api 644/644, apps/web 147/147 (791)**; `pnpm
  --filter web build` lists `/leads/import` and `/contacts/import`;
  read-only smoke against the user's running servers (web PID 6960; API now
  PID 3764 — `tsx watch` restarted its own child; nothing stopped by this
  tool): preview and template answer 401 unauthenticated, both import pages
  200. Not clicked through in a browser.

## D96 — Day 6b: approved PRD deviations (bulk operations, calendar view, enquiry read/unread) and the Day 6b plan (2026-11-25)

The user approved these three PRD items as **approved deviations** — not
built, by decision, not by oversight:

1. **Bulk operations on lists** — PRD 5.3: "Search, filters, sorting, bulk
   operations and duplicate detection." No list page has row selection or
   any bulk action (bulk assign, bulk archive, bulk status change). PRD §07
   already places "bulk assignment" among later-phase lead operations.
2. **Calendar view** — PRD 5.6: "Today's activities, upcoming items, overdue
   tasks and calendar view." Activities are shown in My Tasks (Open/Overdue/
   Done tabs, due-date range filter), on Today and on record timelines; there
   is no month/week calendar. PRD §07 puts external calendar integration in a
   later phase.
3. **Enquiry read/unread** — PRD 5.8: "Enquiries Inbox for website form
   submissions, with read/unread, filters and lead context." The Enquiries
   inbox (D71–D73) has filters, spam/archive and lead context, but no
   per-user or shared read/unread state.

**Day 6b plan (approved the same day)**, one item at a time, each recorded in
its own decision: D97 pickers show options as soon as they are opened; D98
required fields (first name + company name + email or phone on leads and
contacts; company: name only; deals and quotations unchanged; website
enquiries exempt; source optional everywhere); D99 one shared phone input
with per-country digit limits (India: 10 digits, not starting with 0 —
landlines allowed); D100 My Tasks "Assigned to" filter (Me by default). No
migration, no new dependency, no permission change planned.

## D97 — Day 6b, item 1: pickers show options as soon as they are opened (2026-11-25)

- **One shared component**, `apps/web/components/pickers/record-combobox.tsx`
  (`RecordCombobox`). `CompanySelect` and `ContactSelect` are now thin
  wrappers around it with the same props as before (no caller changed), plus
  a new `CompanyFilter` for list pages.
- **Behaviour**: opening (focus, click or ↓) fetches the first **20 records
  A–Z** (`PICKER_PAGE_SIZE`; companies by name, contacts by first name) with
  no typing; typing narrows through the existing `?q=` search (300 ms
  debounce). A status line under the list says "Loading…" (first load),
  "Searching…" (the previous results stay visible while a narrower search
  runs — no blank list on a slow server), "No companies match …", "Showing
  20 of 134 · type to search more", or the count. Results are cached for
  30 s under the record type's own query-key root, so reopening is instant
  and the existing invalidations after a create/edit refresh it. Nothing is
  fetched until a picker is opened. Archived and other-organisation records
  are excluded by the existing list endpoints — no API change. A grey second
  line (company industry; contact email or job title) tells same-named
  records apart. Reopening a filled picker shows the whole first page with
  the current pick ticked, not a one-row search for its name.
- **Keyboard**: ↓/↑ open and move, Enter picks, Esc closes, Tab leaves;
  `aria-activedescendant` now announces the highlighted option (missing
  before); the form field's `id`/`aria-invalid`/`aria-describedby` are
  forwarded to the input. **Small deviation from the plan**: Home/End keep
  moving the text cursor (the WAI-ARIA editable-combobox pattern) instead of
  jumping in the list.
- **Coverage** — every picker in the app:
  - `CompanySelect` (now opens with options): Contact form, Deal form,
    Quotation form, Convert dialog.
  - `ContactSelect` (now opens with options): Quotation form (the chosen
    company's contacts), Deal → Contacts tab (the deal's company's
    contacts), Convert dialog.
  - Company filter on the **Deals** and **Quotations** lists: was a plain
    Select of the first 100 companies (later ones could not be picked); now
    `CompanyFilter` with "Any company" first. In filter mode typing does not
    clear the current filter (the list doesn't jump while searching);
    leaving the box without picking puts the current name back.
  - Already compliant, unchanged: `OwnerSelect`/assignee (all active users),
    the Quotation form's Deal select (the chosen company's deals, up to 100,
    archived excluded), and every fixed list (source, stage, status,
    priority, type, role, import column mapping).
  - There is **no lead picker** anywhere in the app. Global search (D94)
    deliberately still needs 2 characters.
- **Known gap reported, not changed**: the Deals list's *Company column* and
  the pipeline board's card subtitle look company names up from the first
  100 companies only (deal responses carry `companyId`, not the name), so
  with more than 100 companies some deals show "—". Fixing it means adding
  the company name to deal list responses (an API change) — the user's call.
- **Tests**: web `tests/components/record-combobox.test.tsx` (13): opens with
  20 A–Z and the hint without typing; nothing fetched before opening;
  narrowing via `q`; no matches; loading state on a slow server; previous
  results kept while searching; keyboard incl. `aria-activedescendant`;
  reopening a filled picker; typing clears a form pick; load error;
  ContactSelect sends `companyId`; CompanyFilter's "Any company",
  keep-while-typing and restore-on-leave; filtering on a company beyond the
  first page. **Shown to fail with the guard removed** (fetch only once
  something is typed — the old behaviour): 9 of 13 fail; restored.
- **Verified**: `pnpm typecheck` clean; `pnpm lint` 0 errors (the same 3
  older warnings); **apps/api 644/644, apps/web 160/160 (804)**, run one
  after the other; `pnpm --filter web build` passes. Not clicked through in a
  browser.

## D98 — Day 6b, item 2: required fields — company on leads and contacts, source optional everywhere (2026-11-25)

Approved by the user as recommended. **No migration, no database constraint
added or removed.**

**Required sets now** (`*` in every form; enforced by the shared Zod schemas,
so the API and the CSV import apply the same rules):

| Record | Required |
|---|---|
| Lead | First name, **company name (new)**, email or phone |
| Contact | First name, **company (new)**, email or phone |
| Company | Name (unchanged — companies made by conversion and import have no phone/email) |
| Deal | Name, company (unchanged; stage defaults to the first open stage) |
| Quotation | Company, contact, ≥ 1 line with description, quantity, unit price (unchanged) |

- **First name stays required**: data quality, conversion needs it for the
  contact, and the existing CHECKs `leads_first_name_not_blank` /
  `contacts_first_name_not_blank` protect stored rows — not touched.
- **Leads** (`packages/shared/src/leads.ts`): `companyName` is required on
  create ("Company name is required", also for a missing or whitespace-only
  value). `updateLeadSchema` is the same field set made partial, so a PATCH
  may leave it out (older leads without a company keep working — status
  changes, owner changes, conversion) but can never blank it.
- **Contacts** (`packages/shared/src/contacts.ts`): `companyId` is a required
  UUID ("A company is required"); on update it may be left out but no longer
  accepts `null`, so a company can be changed but not removed. The service's
  old "disconnect" branch is gone. New `contactImportRowSchema` = every
  contact rule except the company id, which the import resolves from the
  row's company name afterwards.
- **Website enquiries are exempt**: intake creates leads through its own
  mapper, not `createLeadSchema`, and never rejects a submission for a
  missing company (tested).
- **CSV import**: both entities need a Company column ("Choose a column for
  Company (each row needs one)."); a row with a blank company is an Error
  ("Company name is required."); the mapping hints say "Required on every
  row"; the wizard's intro now says "Each row needs a first name, a company
  and an email or phone." **This changes some expected results in
  `docs/MANUAL-TEST-DAY6A.md` §5** — updated there.
- **No database constraint** for the company: existing rows may have none.
- **Source is optional everywhere** (it already was server-side: a new lead
  without one gets the system "Manual" source, because `leads.source_id` is
  NOT NULL and the lead-source report depends on it; deals allow "No source";
  an import's blank or unknown source becomes "Import"; filters are all
  optional; companies, contacts and quotations have no source). New on the
  lead form: **"Not specified (saved as Manual)"**, the default on New lead.
  Edit lead has no such option: the lead keeps its current source.
- **Two pre-existing bugs found and fixed while building this** (both
  reproduced by a failing test first):
  1. **New lead without a source could not be saved**: the form's blank
     Source value is `""`, which the shared UUID rule rejected client-side
     ("Invalid UUID" under Source). The lead form now accepts `""` (stripped
     before submit, so the server picks "Manual").
  2. **The company box blanked itself right after a pick** on the Deal,
     Quotation and Contact forms: those forms store only the id and look the
     name up afterwards, and the picker re-synced its text to the still-empty
     name. `RecordCombobox` now remembers the name it just picked until the
     form's own name arrives (and updates when it does). This lived in the old
     `CompanySelect`/`ContactSelect` too.
- **Tests**: API — new `D98` tests in `tests/leads/crud.test.ts` (missing /
  blank / whitespace company → 422 naming the field; cannot blank on update;
  an older company-less lead can still be edited and moved between statuses),
  `tests/contacts/crud.test.ts` (no / null / "" company → 422; re-point
  allowed, detach 422; an older company-less contact still editable),
  `tests/intake/success.test.ts` (an enquiry without a company still creates
  a lead), `tests/imports/leads-import.test.ts` (rows without a company are
  errors; missing Company column is a mapping error), and the contacts import
  ("No Company" row is now an error). About 50 existing test payloads gained
  a company (`createTestCompany` helper added to `tests/helpers/tenant.ts`);
  two conversion tests that model a company-less lead now blank it directly
  in the database, as a pre-D98 or website lead would be. Web — lead form
  (company required; submits without a source; editing a company-less lead
  asks for one; "Not specified" default), contact dialog (company required, no
  request sent), picker (keeps the picked name). **Shown to fail with the
  rule removed** (shared schemas reverted to optional): the three D98 API
  tests fail; restored.
- **Verified**: `pnpm typecheck` clean; `pnpm lint` 0 errors (the same 3
  older warnings); **apps/api 647/647, apps/web 164/164 (811)**, run one
  after the other; `pnpm --filter web build` passes. Not clicked through in a
  browser.

## D99 — Day 6b, item 3: one shared phone input, limited while typing (2026-11-25)

Approved by the user with **Indian numbers = 10 digits, not starting with 0
(landlines allowed)**. No new dependency (no phone library); no migration.

- **Where phones are typed** — all now use the one `PhoneInput`
  (`apps/web/components/ui/phone-input.tsx`): Lead form, Contact form,
  Company form, and **Organisation settings** (was a free-text box). Users
  have **no phone field**, so none was added.
- **Country table** (`packages/shared/src/phone.ts`, `COUNTRY_CALLING_CODES`):
  each code has the min/max length of its national number (without the
  trunk "0"). India first and default (10–10), then A–Z: Australia 9,
  Bahrain 8, Bangladesh 8–10, China 9–11, France 9, Germany 6–13 (its
  E.164 cap), Hong Kong 8, Japan 9–10, Kuwait 8, Malaysia 8–10, Nepal 8–10,
  Netherlands 9, New Zealand 8–10, Oman 8, Qatar 8, Saudi Arabia 8–9,
  Singapore 8, South Africa 9, Sri Lanka 9, UAE 8–9, United Kingdom 9–10,
  US/Canada 10. Eleven countries were added to the previous twelve. The list
  stays closed (no free-typed codes). `phoneDigitLimits()` falls back to the
  E.164 maximum (15 digits including the code) for a code outside the table.
  A test checks every entry fits E.164 and every code matches itself.
- **Rule** (`isValidPhoneNumber`, used by the input, the server and the
  import): the country is in the table, digits only, **not starting with 0**,
  length within the country's range. **India: exactly 10 digits, first digit
  1–9** — mobiles and landlines with their STD code (44 2345 6789,
  11 2345 6789). This *loosens* India (was 6–9 only), so every stored Indian
  number stays valid. It *tightens* other countries (was any 7–15 digits): a
  stored foreign number outside its new range still displays, and its edit
  form flags it.
- **Typing**: digits only (letters and symbols ignored), a typed leading 0
  dropped (`cleanTypedPhoneDigits`); once the limit is reached a further
  digit is refused — the box does not change, and a quiet note says "India
  (+91) numbers have at most 10 digits." (also for a digit typed in the
  middle: nothing is pushed off the end). A live counter ("7/10") sits inside
  the box, red if a country change leaves too many digits.
- **Paste** (`parsePhoneInput`): "+91 98400-12345", "0091 98400 12345",
  "098400 12345", "919840012345" (India selected) → +91 / 9840012345;
  "+44 (0)20 7946 0958" switches to UK / 2079460958; digits pasted at the
  cursor are joined to what is there. **A paste still too long, or with an
  unknown country code, is refused with a message and nothing changes —
  never truncated**, because cutting digits could make a different
  valid-looking number.
- **Messages**: only for too short or invalid numbers, from the shared Zod
  rule (`phoneFieldSchema`, now `superRefine` with a specific message), so
  the browser and the server say the same thing: "Enter all 10 digits of the
  number for India (+91)", "Enter 9–10 digits for United Kingdom (+44)",
  "Leave out the leading 0", "Choose a country code from the list".
- **Server keeps validating**: unchanged schemas on every create/update route
  now carry the new rule (tested at the endpoint).
- **Stored values**: clean E.164 values load as before. An older value that
  needs cleaning (e.g. digits saved without "+" by website intake, or
  free text in the organisation phone) is shown cleaned and sent up once on
  load, so what is shown is what is saved; unreadable text shows its digits
  under India for the user to fix. Display formatting is unchanged.
- **Organisation phone** (`packages/shared/src/settings.ts`): now held to the
  same rule; free text ("044 4000 1234", "+91 44 4000 1234") is cleaned the
  way a paste is, so `pnpm org:set-details` keeps accepting a readable
  number in its JSON file; unreadable text is refused with the specific
  message.
- **CSV import**: phones go through `normalizePhoneInput` (the same paste
  clean-up, default India) instead of `parsePhoneLenient` + the strict check,
  so "098400 12345" and "91-98450-67890" now import; "12345" is still an
  error with the same message as before.
- **Website intake** is unchanged: `parsePhoneLenient`, never rejects.
- **Tests**: API `tests/shared/phone.test.ts` rewritten for the table (26:
  India incl. landlines and leading 0, per-country ranges, the E.164 guard on
  every entry, longest-prefix matching, typing clean-up, every paste shape,
  refusal instead of truncation, import normaliser, messages);
  endpoint tests in `tests/companies/crud.test.ts` (UK too short → 422 with
  the message; landline accepted; leading 0 refused),
  `tests/settings/organization.test.ts` (free text cleaned; too short 422;
  clearing), `tests/imports/leads-import.test.ts` (five phone shapes). Web
  `tests/components/phone-input.test.tsx` (22: letters ignored, leading 0
  dropped, 11th digit refused incl. in the middle, counter, id forwarding,
  four India paste shapes, country switch, too-long and unknown-code pastes
  refused, paste at the cursor, clearing keeps the country, older value
  cleaned and sent once, clean value not re-sent). **Shown to fail with the
  guard removed** (length limit and paste refusal disabled): 3 tests fail;
  restored.
- **Verified**: `pnpm typecheck` clean; `pnpm lint` 0 errors (the same 3
  older warnings); **apps/api 657/657, apps/web 180/180 (837)**, run one
  after the other; `pnpm --filter web build` passes. Not clicked through in a
  browser.

## D100 — Day 6b, item 4: My Tasks shows the signed-in user's tasks by default ("Assigned to") (2026-11-25)

Approved by the user: an **"Assigned to" dropdown** (Assigned to me —
default, Everyone, then each active user by name), kept in the page address,
instead of a plain Mine/Everyone toggle.

- **Before**: `/tasks` sent no assignee filter, so "My Tasks" listed every
  task in the organisation.
- **Now** (`apps/web/components/tasks/tasks-page-client.tsx`): the URL param
  `assignee` is absent (= me), `all`, or a user id; a refresh or a shared link
  keeps the choice, and changing it resets to page 1 like every other filter.
  "Me" sends `assigneeId=<signed-in user>` (from `/auth/me`); **nothing is
  fetched until that is known**, so everyone's tasks never flash up first.
  Everyone sends no filter. A colleague's id sends theirs. The signed-in user
  is not repeated in the name list ("Assigned to me" covers them).
- **Assigned to column** appears whenever the view is not your own tasks:
  "You", the person's name, "Unassigned", or "Former user" (an assignee no
  longer in the active-user list). A user id in the address that is not in
  the active list stays selectable as "Former user".
- **Same meaning of "mine" as Today and Home** (D54/D57): tasks *assigned* to
  me (`assigneeId`). New activities are assigned to their creator by default
  (D51), so a task someone creates for themselves shows under Me; a task that
  was explicitly unassigned appears only under Everyone.
- **No API change**: `GET /activities?assigneeId=` already existed and is
  organisation-scoped. A dedicated API test now covers it (only that person's
  tasks; another organisation's user id matches nothing). Role permissions
  are unchanged — Staff can still choose Everyone, as before (PRD §4:
  ownership is accountability metadata, not a visibility barrier).
- The empty state names who the list is for ("…assigned to you / to Asha Rao
  will show up here.").
- **Tests**: web `tests/components/tasks-page-client.test.tsx` — harness now
  answers `/auth/me` and `/users/options`; new: default view sends the
  signed-in user's id and makes **no** activity request before `/auth/me`
  answers, no column for your own list; `assignee=all` sends no filter and
  shows the column (You / a name / Unassigned); a colleague's id filters to
  them and the dropdown shows their name. API
  `tests/activities/activities.test.ts` (the assignee filter). **Shown to fail
  with the guard removed** (default view sending no filter): the default-view
  test fails; restored.
- **Verified**: `pnpm typecheck` clean; `pnpm lint` 0 errors (the same 3
  older warnings); **apps/api 658/658, apps/web 183/183 (841)**, run one
  after the other; `pnpm --filter web build` passes. Not clicked through in a
  browser.

## D101 — Day 7, change 1a: a GST rate on every quotation line, any rate 0–100 (2026-11-27)

The manager's review asked for GST per line item and an inclusive/exclusive
switch. D85's money rule is replaced by the rule below; D85's other guarantees
(exact decimals, half-up rounding, the screen/PDF/API showing the same text)
all still hold.

- **Rule — one function in `packages/shared/src/quotation-money.ts`
  (`calculateQuotationAmounts`), used by the API and by the quotation form's
  live preview.** The API stays the source of truth: it recalculates on every
  create/edit and ignores any totals a client sends. Arithmetic is BigInt on
  integer-scaled values (not floats, and not a decimal library — `packages/
  shared` has no dependency to add), half-up to 2 dp, once per line per amount:
  ```
  lineGross   = round2(qty × unit price × (1 − line discount % / 100))
  Exclusive:  taxable = lineGross;  gst = round2(taxable × gst% / 100);  total = taxable + gst
  Inclusive:  taxable = round2(lineGross / (1 + gst% / 100));  gst = lineGross − taxable;  total = lineGross
  Subtotal = Σ taxable;  GST breakdown = Σ gst per distinct rate;  Total = Σ line total
  ```
  Because every line amount is already a whole number of paise, Subtotal +
  the GST rows = Total to the paisa, always (tested over 40 mixed-rate lines).
- **Per-line GST rate**: any number 0–100 with up to 2 decimals (0, 3, 5, 12,
  18, 28, 0.25, 12.5…); 0 is allowed (exempt). New lines default to 18. The
  form requires the box to be filled ("Enter a GST rate (0 if exempt)") so a
  blank is never mistaken for "exempt"; an API client that omits `gstPercent`
  gets 18 (the old quotation default, so older callers keep working).
- **Worked checks, each a test** (`apps/api/tests/lib/quotation-money.test.ts`):
  exclusive 1 × ₹1,000 @ 18% → 1000.00 / 180.00 / 1180.00; inclusive →
  847.46 / 152.54 / 1000.00; a mixed 5% + 12.5% quotation → two breakdown rows
  ("GST 5%", "GST 12.5%"); plus a 2,000-line comparison with an independent
  Decimal.js implementation (exclusive and inclusive) — identical results.
- **Stored per line**: `gst_percent`, `taxable_amount`, `gst_amount`,
  `line_total` (= what the customer pays for the line). Quotation columns:
  `subtotal` (= Σ taxable, i.e. before GST — its meaning changed from "before
  quotation discount"), `tax_amount`, `total`. The GST breakdown by rate is
  **derived on read from the stored line values** (`groupGstByRate`), never
  recalculated, so a saved quotation can never print a different figure than
  it was saved with.
- **The live preview no longer calls `POST /quotations/calculate`** (it runs
  the shared function in the browser — the user's explicit instruction, which
  overrides CLAUDE.md's "no business logic in the frontend" for this one
  shared function; the API recalculates anyway). The endpoint stays, now
  taking `{ lineItems, pricesIncludeTax }` and answering with the new totals
  shape, in case anything else wants server-side figures; it is simply unused
  by the form (the `useQuotationTotals` hook was deleted).
- **Migration `20261127100000_quotation_per_line_gst`** — see D102 for the data
  migration and why the old columns were dropped.
- **Audit**: `quotation.created` / `quotation.updated` metadata gained
  `pricesIncludeTax` (added to the audit allowlist); `total` is unchanged in
  meaning. Tests assert the exact metadata.
- **PDF**: a **GST** column per line, the GST breakdown rows by rate in the
  totals block, and a "Prices are inclusive of GST" note when the switch is on.
  Previously downloaded PDFs are files already in someone's hands and are not
  touched (PDFs are never stored, D84, so there is nothing stored to change).
- **Not done**: CGST/SGST/IGST split, HSN/SAC codes (still D87's future item).

## D102 — Day 7, change 1b: the quotation-level discount is removed; the data migration (2026-11-27)

- **Discount is per line only** (the existing line Disc. %). The quotation-wide
  "Quotation discount (%)" box is gone from the form, API, detail view and PDF.
  A client that still sends `discountPercent`/`taxPercent` at quotation level
  has those keys stripped by Zod and ignored (never applied) — tested.
- **Data migration (hand-written SQL, no data lost)**, run by the user via
  `pnpm db:migrate` / `pnpm staging:migrate`. For every existing line:
  `gst_percent` = its quotation's old `tax_percent`; `discount_percent` =
  `dl + dq − dl×dq/100` (the user's fold formula), rounded to the column's 2 dp;
  `taxable_amount` = `round2(qty × price × (1−dl/100) × (1−dq/100))` computed
  from the **exact** combined factor (so rounding the stored percent cannot
  move the amount); `gst_amount` = `round2(taxable × rate / 100)`; `line_total`
  = taxable + GST. `prices_include_tax` = false for every quotation.
  `quotations.subtotal` becomes the old taxable amount (`subtotal −
  discount_amount`). **`tax_amount` and `total` are not touched, so no existing
  quotation's total can change.**
- **Rounding caveat, disclosed**: the old rule rounded the discount and the GST
  once on the whole quotation; the new rule rounds per line. For a multi-line
  quotation the sum of the new per-line values can differ from the stored
  totals by a paisa. The migration leaves the stored totals exactly as issued
  and prints a NOTICE with how many quotations that affects. Only a Draft can
  be edited, and saving a Draft recalculates it by the new rule.
- **Verified on a throwaway database** (`crm_migtest`, built from the real
  migration files, six fixtures: no discount, quotation discount only, line +
  quotation discount, the 3 × 0.10 / 33.33% / 18% case, 0% GST, a multi-line
  12.5% case): every `total` and `tax_amount` identical before and after; five
  of six match their new line sums exactly, one (the combined-discount case)
  differs by ₹0.01 in the line sums (66.79 vs the stored 66.80 taxable), which
  is the caveat above. `prisma migrate diff` against the migrated `crm_test`
  reports no drift from `schema.prisma`. The throwaway database was dropped
  afterwards.
- **Columns dropped, not left unused**: `quotations.discount_percent`,
  `tax_percent`, `discount_amount`. Leaving them would keep two sources of
  truth that could disagree. Nothing is lost: the folded discount and the old
  rate live on in each line. The cost: this is not reversible by a code
  rollback — after `pnpm staging:migrate`, the previously deployed API (which
  selects those columns) would fail on quotations until the new API is
  deployed. Run the migration and deploy the API together.
- Old CHECKs on the dropped columns went with them; `quotations_amounts_non_
  negative` was re-created without `discount_amount`; new CHECKs: line
  `gst_percent` 0–100, line `taxable_amount`/`gst_amount` ≥ 0.

## D103 — Day 7, change 1c: one "prices are tax inclusive/exclusive" switch per quotation (2026-11-27)

- Stored as `quotations.prices_include_tax` (boolean, default false = tax
  exclusive), changeable only while the quotation is a Draft like everything
  else on it; `PATCH` with only the switch re-runs the maths over the stored
  lines (version +1, audited). Duplicate copies it.
- UI: a two-button "Prices are: Tax exclusive / Tax inclusive" control next to
  the totals (pressed-state buttons, keyboard accessible), with one line of
  help text under it; the totals box shows Subtotal, one GST row per rate and
  Total, and "Prices are inclusive of GST" when on. The line "Amount" column
  shows the line total. The detail page shows the same totals box.
- Totals are the customer-facing numbers in both modes: with the switch on, the
  total equals the sum of the prices typed (₹1,000 stays ₹1,000), and only the
  split into subtotal and GST changes.

## D104 — Day 7, change 2: "Enquiries" is now "Form submissions" — UI text and web route only (2026-11-27)

- **Changed**: the sidebar item, page title, empty states, filter text, toasts,
  confirm dialogs, the notification text ("New form submission from …") and
  its link, the Notifications page help text, the API-keys description, the
  audit-log link target, and the web route `/enquiries` → `/form-submissions`
  (route folder moved with `git mv`). Singular "Enquiry" → "Submission".
- **Old links keep working**: `next.config.ts` has a permanent (308) redirect
  `/enquiries/:path*` → `/form-submissions/:path*` (covers the list, a detail
  page and a query string; verified against a real `next dev` server on a
  throwaway port: `/enquiries` → `/form-submissions`, `/enquiries/abc-123` →
  `/form-submissions/abc-123`, `?status=SPAM` preserved). The rule is anchored
  at the start of the path, so `/api/v1/enquiries` is not matched and the API
  rewrite is untouched (both tested).
- **Deliberately NOT changed**: database tables/columns (`website_submissions`
  …), API routes (`/api/v1/enquiries`, `/api/v1/intake/website-enquiries`),
  permission keys, the `NEW_ENQUIRY` notification type and every other stored
  value, the website intake endpoint and contract (`docs/intake-contract.md`
  untouched), the code identifiers (`EnquiriesPageClient`, `use-enquiries`,
  `enquiryStatusLabel` … — renaming internals would be churn with no user
  visible effect and would drift from the API names they call), and the
  CSV-import column alias "enquiry".
- **Kept on purpose, flagged for the user**: the lead page's **"Original
  enquiry"** heading (and the lead's Requirement wording) — that is the lead's
  own captured text for leads from any source, not the inbox; and the PRD
  clause names quoted in the user guide's coverage table. Say the word and
  "Original enquiry" becomes "Original submission".
- **Not found / nothing to change**: the global search has no enquiries group
  (it searches leads, contacts, companies, deals, quotations), Home and
  Reports have no enquiry wording, and the permission keys have no display
  labels anywhere in the UI.

## D105 — Day 7, change 3: visible feedback on every status-change button group (2026-11-27)

- **One shared component**, `apps/web/components/ui/status-button-group.tsx`
  (`StatusButtonGroup`), now behind every status-change button group:
  lead status (`Change status`), quotation status (Mark as sent / Accepted /
  Rejected), deal Close as Won / Close as Lost / Reopen, form-submission Mark
  as spam, and task Complete / Cancel in My Tasks, Today and every record
  timeline. It wraps **the caller's own API call, unchanged** — `onSelect` *is*
  the existing function; which options exist is still decided by the caller
  (lead: the four open statuses; quotation: only the transitions in the shared
  `QUOTATION_STATUS_TRANSITIONS`). No transition rule, endpoint or status
  logic was touched.
- **Feedback**: pointer cursor; background change on hover; a pressed state; a
  2 px focus ring for keyboard users; while saving, a spinner on the clicked
  button and **every button in the group disabled** (a second click is
  impossible and tested); on success the new status shows as selected (primary
  style + tick + `aria-pressed`) and the toast "Status changed to <Status>"
  appears; the refetched record then takes over from the optimistic selection.
  The current status is shown as the selected button on leads and quotations;
  tasks and form submissions are pure actions (the row/badge changes), and
  deal Won/Lost/Reopen likewise (the status badge changes).
- **Errors keep their existing handling**: leads, tasks, timeline and today
  already showed an error toast (same message, now produced by the group);
  confirmation-dialog flows (quotation, deal, spam) keep their error banner
  inside the dialog. Nothing got an error handler it did not have.
- **"Existing mutation's pending state"**: these screens call `apiPost`
  directly rather than a TanStack `useMutation`, so the pending state is the
  group's own awaiting of the caller's promise (the pipeline board, which does
  use `useMutation`, is a drag-and-drop/dropdown, not a button group, and was
  left alone, as was the deal page's "Move stage" menu).
- **Found while doing it, not fixed globally**: the shared `Button` carries
  Tailwind's `outline-none`, which (utilities beat the base layer) switches off
  the global `:focus-visible` ring from `globals.css` — so, as far as the CSS
  says, ordinary buttons have no visible keyboard focus. The status groups set
  their own focus ring; changing `Button` itself would touch every screen, so
  it is reported instead. (Not confirmed in a browser.)
- **Texts changed**: the old per-screen success toasts for these actions
  ("Quotation marked sent.", `"<subject>" was completed.`, "Deal closed as
  Won.", "Deal reopened.") became "Status changed to <Status>"; the spam toast
  reads "Status changed to Spam. Its linked lead, if any, was archived."
- **Tests**: `status-button-group.test.tsx` (selected current, no-op on the
  current, spinner on the clicked button only, all disabled while saving,
  double click ignored, success toast + selection, error toast + unchanged
  selection, confirmation dialogs incl. in-dialog errors, pure-action groups,
  the refetch taking over) and the lead/quotation page tests.

## D106 — AI integration: Gemini free tier behind a replaceable provider (2026-11-29)

Source of truth: the "AI Integration — Implementation Plan (Grow Spark CRM)"
(29 Nov 2026), decisions D106–D113 there, all marked Approved. Logged here, in
this repo's own log, when the foundation and Day 1 were built.

- Gemini API free tier, model `gemini-3.5-flash-lite`, behind our own
  `AiProvider` interface (`apps/api/src/modules/ai/provider/types.ts`). The
  model id is **config** (`GEMINI_MODEL`), never hard-coded; the backup model
  with the same free limits is `gemini-3.1-flash-lite`.
- CRM code only ever calls `getAiProvider()` and the interface. **One file**,
  `provider/gemini.ts`, imports `@google/genai`, and only lazily (in
  `loadGeminiProvider`), so the API starts and every test runs without the
  package's code ever loading. The adapter talks to a narrow `GeminiClientLike`
  interface, which is what its unit tests fake.
- New dependency: `@google/genai`, `apps/api` only, exact-pinned (the plan names
  it explicitly). The API starts without `GEMINI_API_KEY`; AI endpoints answer
  `AI_DISABLED`.

## D107 — AI: fictional data only while on the free tier (2026-11-29)

Google may use free-tier prompts and responses to improve its products.
Staging therefore keeps fictional data only. Before real customer data goes
through AI, switch to a paid Gemini tier or another provider (a config change,
because of D106).

## D108 — AI: follow-up emails are drafts only (2026-11-29)

`POST /api/v1/ai/follow-up` returns text for a person to review. The CRM never
sends it: the user can **Copy**, **Open in mail app** (`mailto:`, recipient
taken from our own record, never from the model) or **Save as note** (the
existing `POST /activities`, type NOTE, titled "Email draft: <subject>", which
already writes its `activity.created` audit row in the same transaction).
Purposes: first reply, follow-up, after a meeting, after a quotation (deals
only; on a lead the API answers 400). Tones: professional, friendly.
Customer-written text (the lead's enquiry **and** activity notes) is wrapped in
`<untrusted_enquiry>` tags, the tag itself is stripped from the text so it
cannot be closed early, and the model's output is validated with Zod (subject
1–120, body 1–2,500, plain text).

## D109 — AI: lead score = rules + a small AI adjustment (2026-11-29)

Approved in the plan (rules 0–100 + AI adjustment ±15, falls back to rules only,
on demand, never automatic). **Not built yet**: it is Day 2. The status flag
`leadScore` stays `false` until then.

## D110 — AI: scoring never sends name, email, phone or location (2026-11-29)

Approved in the plan; Day 2. The follow-up email (Day 1) does need the
recipient's name, so it sends first and last name, company and job title, but
never a phone number (guardrail 3, tested).

## D111 — AI: the assistant is read-only in v1 (2026-11-29)

Approved in the plan (8 read-only tools, max 4 tool rounds, no chat history
stored). **Not built yet**: Day 3. The provider layer already has
`chatWithTools` (Gemini function calling + fake), unit-tested, but no endpoint
uses it; the `assistant` flag stays `false`.

## D112 — AI: new permission `ai:use` (2026-11-29)

- **Key**: `ai:use`, `PERMISSIONS.AI_USE` in `packages/shared/src/permissions.ts`
  (this repo's keys are `resource:action`; the plan wrote `ai.use`). Held by
  Admin and Staff, taking the count from 19 to 20 (Admin 20, Staff 17).
- **How it is "seeded"**: permissions here are **code, not database rows**
  (`ROLE_PERMISSIONS`, derived from the list; Staff gets everything except the
  three admin-only keys), so adding the key to the list grants it to both roles
  with no seed or migration, and `/auth/me` returns it. The plan's "Admins can
  remove `ai.use` from a role through the existing permissions screen" does
  **not** apply: there is no permissions screen (roles are fixed). Removing it
  today is a code change.
- AI calls also need the normal permission for the data involved: drafting for
  a lead needs `leads:read`, for a deal `deals:read` (checked in the route);
  activities and the latest quotation are only summarised for users who hold
  `activities:read` / `quotations:read`.
- Per the NEXT-SESSION-START rule, a change to the permission table needs
  explicit approval: the user's instruction for this work and the plan's
  approved D112 are that approval.

## D113 — AI: usage log stores metadata only; limits counted from it (2026-11-29)

- New table `ai_usage_logs` (migration `20261129120000_add_ai_usage_log`,
  additive): who, feature (`FOLLOW_UP` / `LEAD_SCORE` / `ASSISTANT`), model,
  input/output tokens, latency, status (`OK` / `ERROR` / `RATE_LIMITED`), error
  code, record type and id. **No prompt or response text** (tested by searching
  every column for marker strings).
- Limits (`AI_USER_HOURLY_LIMIT` 30, `AI_ORG_DAILY_LIMIT` 400, "today" in the
  organisation's time zone) are counted from this table before every call, so
  they survive restarts. Blocked calls are logged `RATE_LIMITED` and do **not**
  count towards the limits (otherwise retrying would extend one's own block);
  failed provider calls **do** count (they used quota).
- Error codes and HTTP statuses follow the plan (`AI_DISABLED` 503,
  `AI_RATE_LIMITED` 429, `AI_PROVIDER_BUSY` 429, `AI_TIMEOUT` 504,
  `AI_BAD_OUTPUT` 502, `AI_PROVIDER_ERROR` 502) in the API's normal
  `{ error: { code, message, requestId } }` shape. The messages live in
  `packages/shared` so the web app shows exactly the same words.
- `GET /api/v1/ai/status` (any signed-in user) and `GET /api/v1/ai/usage`
  (`settings:manage`, shown as a card in Settings → Organisation).
- Routes are under `/api/v1/ai/*` (this API's prefix), not `/api/ai/*`.
- Day 1 audit: saving a draft as a note is the existing activity-create audit.
  Plain generate calls go only to `ai_usage_logs`, as the plan says.

## D106–D113 status note — end of 2026-11-29 (AI integration, Day 1)

- **Built**: the shared AI foundation and Day 1 (Draft email with AI).
  **763 API + 232 web tests pass**; typecheck and lint clean.
- **NOT yet tested**: a real Gemini call (no real key has been used; the Gemini
  adapter was only checked against the installed `@google/genai@3.6.1` type
  definitions and unit-tested with a fake client) and **staging** (nothing has
  been run, migrated or deployed there).
- **Next steps (2026-11-30 morning), in order**:
  1. Local test with the real key on fictional data (`AI_ENABLED=true`,
     `AI_PROVIDER=gemini`, key and model in `apps/api/.env`; `pnpm db:migrate`
     for `crm_dev`; `pnpm dev`; draft for a lead and a deal; Copy, Open in mail
     app, Regenerate, Save as note; Settings → Organisation usage card).
  2. Add the AI environment variables in Render → growspark-crm-api →
     Environment.
  3. `pnpm staging:migrate` from `apps/api` (migration
     `20261129120000_add_ai_usage_log`).
  4. Commit, including `apps/api/package.json`, `pnpm-lock.yaml` and
     `pnpm-workspace.yaml` (the dependency and the build-script fix).
  5. Push (the user does this).
  6. Verify staging: `/health`, log in on the Vercel app, draft an email.
- **Day 2 (lead scoring, D109/D110) and Day 3 (assistant, D111)** are not built;
  they follow the "AI Integration — Implementation Plan (Grow Spark CRM)" PDF
  (the source of truth), one day each, starting from this foundation.

## D114 — AI: "Draft message with AI" has an Email | WhatsApp switch; the CRM never sends; the phone never goes to AI (2026-11-30)

Extends D108. The Day 1 panel "Draft email with AI" is now "Draft message with AI".

- **The CRM never sends anything.** Every channel ends with the user pressing
  Send in their own app. Email: Copy, **Open in mail** (Gmail compose link,
  Outlook on the web compose link, or `mailto:`) or Save as note. WhatsApp: Copy,
  **Open WhatsApp** (`https://wa.me/<number>?text=<encoded message>`, or
  `https://wa.me/?text=...` when there is no usable number, so the user picks the
  contact) or Save as note. Web links open in a new tab with `noopener`; every
  value is URL-encoded. The last mail app and the last channel are remembered in
  `localStorage` (wrapped in try/catch; the panel works without it). If an
  encoded mail link would exceed about 2,000 characters the panel suggests Copy.
- **Contract.** `POST /api/v1/ai/follow-up` takes `channel: 'EMAIL' | 'WHATSAPP'`
  (default `EMAIL`, validated in `packages/shared`). The response adds `channel`,
  `subject` (null for WhatsApp) and `toPhone`. For WhatsApp the model output is
  `{ body }` only (1–1000 plain-text characters); a stray `subject` is dropped.
- **The prospect's phone never goes to AI.** `toPhone` is read from the database
  (the lead, or the deal's primary contact) in `context/recipient.ts`, after the
  prompt is built, and normalised by `toWhatsAppNumber` (`packages/shared`): digits
  only; a bare 10-digit number gets `91`; a number with a country code from our
  table and a plausible length is kept; anything else is `null`. A leading `+`
  stops a truncated `+91…` number being mistaken for a bare 10-digit one. The
  phone is not in the follow-up context object either (the context test already
  searches it for every phone form). The model can never supply `toPhone` or `to`.
- **WhatsApp prompt.** Chat style, 30–90 words, starts "Hi <first name>,", short
  paragraphs, no subject, no signature block (just the sender's first name), no
  emojis; the same facts-only, placeholder and untrusted-tag rules as email.
  Suggested tone: Professional for email, Friendly for WhatsApp (changeable).
- **Both prompts** now say: only mention a specific date or a past call or meeting
  if a CALL or MEETING activity is in the context, otherwise use a placeholder
  such as `[date of our call]`; never quote internal note titles or note text.
- **New read-only route `GET /api/v1/ai/recipient?recordType&recordId`** (`ai:use`
  plus `leads:read`/`deals:read`) returns `{ hasEmail, hasPhone }` so the panel can
  disable a channel (with a tooltip) before anything is generated. Booleans only;
  not an AI call, not counted against limits.
- **Panel behaviour.** Email is the default; a channel with no contact detail is
  disabled with a tooltip; a phone-only record opens on WhatsApp. If a record has
  neither detail, Email stays enabled so a draft can still be copied or saved.
  Each channel keeps its own draft and tone while the panel is open. Save as note
  titles the note "Email draft: <subject>" or "WhatsApp draft"; afterwards the
  button reads "Saved" and stays disabled until that draft is edited or
  regenerated (no duplicate notes).
- **Outlook link format used:** `https://outlook.office.com/mail/deeplink/compose?to=&subject=&body=`.
  A search found no official Microsoft Learn page documenting it, only community
  posts and a third-party gist; if Outlook ignores it, Copy still works.

## D115 — AI: one "Open in mail" button, choose the mail app once (2026-11-30)

Replaces D114's three-option "Open in mail" split button and menu, which users
found confusing. Web only; no API, prompt, permission or database change.

- **One button.** The Email tab has a single "Open in mail" button. The WhatsApp
  tab is unchanged.
- **Choose once.** If no choice is saved, the first click opens a small chooser
  (the existing Radix dialog, so it is keyboard accessible and closes on Esc or
  an outside click) with exactly three options: **Gmail**, **Outlook**, and
  **Other mail app** ("Uses your computer's default mail app, e.g. Outlook
  desktop, Apple Mail, Thunderbird"), plus one line of help: "The email is sent
  from whichever account you are signed in to there." Each option is a real link,
  so choosing it opens the email straight away; the same click saves the choice.
- **After that** the button reads "Open in Gmail" / "Open in Outlook" / "Open in
  mail app" and opens straight away. A small "Change" text link next to it
  reopens the chooser. No dropdown and no menu.
- **Storage.** One `localStorage` key, `growspark.mailProvider`, with the values
  `gmail` | `outlook` | `mailto`. Every read and write is in try/catch;
  anything missing, unknown or unreadable counts as "no saved choice"
  (`readMailProvider` / `writeMailProvider` in `apps/web/lib/draft-links.ts`).
  The choice is per browser, which is fine. D114's old key `growspark.ai.mailApp`
  is no longer read; anyone who saved a choice under it is simply asked once more.
- **Yahoo is not offered.** It was never built, and the user asked for exactly
  three choices. "Other mail app" covers anything with a desktop client.
- **No smart default.** The provider is never guessed from the user's CRM login
  email: the CRM account and the mailbox someone sends from are deliberately
  different, so a guess would often open the wrong mailbox. The user chooses.
- **Touch devices** (`matchMedia('(pointer: coarse)')`, phones and tablets) skip
  the chooser and any saved choice and open the `mailto:` link directly, so the
  device's own mail app opens. Without `matchMedia` (tests, server render) or if
  it throws, the device counts as non-touch. It is checked when the panel opens,
  never during a server render.
- **Links are unchanged** from D114: Gmail
  `https://mail.google.com/mail/?view=cm&fs=1&to=&su=&body=`, Outlook
  `https://outlook.office.com/mail/deeplink/compose?to=&subject=&body=` (still not
  confirmed against official Microsoft documentation), `mailto:<to>?subject=&body=`.
  Every value goes through `encodeURIComponent`. Gmail and Outlook open in a new
  tab with `rel="noopener noreferrer"`. The over-about-2,000-characters "use Copy"
  hint is kept; it checks the saved provider, all three while none is saved, or
  `mailto:` only on a touch device.

## D116 — AI Day 2: lead scoring built; the rules and where they differ from the plan (2026-11-30)

Builds D109/D110 as the "AI Integration — Implementation Plan" PDF's Day 2
section describes. Where the code differs, it is listed here.

- **Score** = rules score (0–100, our code) + AI adjustment (integer −15..+15,
  validated with Zod), clamped to 0–100. Bands: Hot 70–100, Warm 40–69, Cold
  0–39. Every weight and threshold is in **one file**,
  `apps/api/src/modules/ai/leadScore/scoring-config.ts`; the rules themselves
  (`rules.ts`) are pure and unit-tested (`tests/ai/lead-score-rules.test.ts`,
  including a test that the six group maximums add up to 100).
- **Rules as built**: contact (email 5, phone 5, job title 5); company (company
  name 5, website or industry 5, **budget or purchase timeline 5**); enquiry
  (the lead's `requirement` plus its `notes`, trimmed: 200+ characters 20,
  50–199 10, fewer 0); source (Website 15, Referral 15, Manual 10, **Import** 5,
  any other 5, matched on the source name, case-insensitive; "Import" is the
  seeded CSV import source); engagement (most recent activity, created **or
  completed**, within 7 days 15 or 30 days 8, plus 10 for any CALL or MEETING
  marked done); status (Qualified 10, Contacted 5, New 3, Unqualified 0).
- **Differences from the plan:**
  - *Company size* does not exist on leads. Its 5 points go to "budget or
    purchase timeline given", the nearest business signal the lead has. Change
    it in the config file if you prefer something else.
  - *Catalogue names* are not sent: the CRM has no product or service
    catalogue (D87 lists it as future work). The model judges fit from the
    enquiry alone; the organisation's name is sent for context. When a
    catalogue exists, the context builder is the one place to add it.
  - *Unqualified* is always Cold (plan), and its score is also **capped at 39**
    so the number and the band agree and sorting by score stays sensible. Its
    first reason always reads "Marked Unqualified, so the priority is Cold".
  - *Converted and archived leads are not scored* (409). A batch skips them.
- **Never fails because of AI.** AI off (`AI_DISABLED`), our own limit
  (`AI_RATE_LIMITED`), Gemini's 429, a timeout, a provider error or bad output
  all save the rules score alone (`method: RULES_ONLY`, adjustment null, 2–4
  reasons generated from the rules) and the response's `aiError` says why. The
  card shows that reason in plain words.
- **Usage and limits**: every AI call goes through the existing `runAiCall`
  (limits checked from `ai_usage_logs` first, one metadata-only row per call,
  feature `LEAD_SCORE`, record type `lead`). AI off means no call and no row.
- **Audit**: `lead.scored` with `{ aiScore, aiScoreBand, aiScoreMethod }`,
  written in the same transaction as the score. The AI call itself happens
  before the transaction (no transaction is held open during a network call).
- **Feature flag**: `GET /api/v1/ai/status` now reports `leadScore: true`
  whenever AI is available.
- **Fake provider**: an unscripted call now gets a schema-valid default for
  whichever feature asked (the old draft default, or a fixed lead-score answer),
  as the plan's "fixed, schema-valid outputs per feature" describes.

## D117 — AI Day 2: saving a score or a priority keeps the lead's `updatedAt`; "Details changed since last score" (2026-11-30)

- Writing a score or a priority override sets `updatedAt` back to its previous
  value in the same update. Neither is an edit of the lead's details, and
  without this the "changed since last score" hint could never work (the
  score write itself would always look like a change).
- `GET /api/v1/leads/:id` returns `scoreStale: true` when the lead's
  `updatedAt` (any field edit or status change) or any of its activities'
  `updatedAt` (added, edited, completed) is later than `aiScoredAt`. List rows
  do not carry it (it would cost a query per lead).
- Side effect to know about: sorting by "updated" does not move a lead when it
  is only scored or overridden.

## D118 — AI Day 2: staff priority override, effective priority, list sort and filter (2026-11-30)

- New columns on `leads` exactly as the plan lists (`ai_score`, `ai_score_band`,
  `ai_score_rule_points`, `ai_score_adjustment`, `ai_score_reasons`,
  `ai_score_method`, `ai_score_model`, `ai_scored_at`, `priority_override`,
  `priority_override_reason`, `priority_override_by_id`, `priority_override_at`),
  two enums, an `(organization_id, ai_score)` index, a foreign key to `users`
  and three hand-written CHECKs. Migration `20261130120000_add_lead_ai_score`,
  additive; applied to `crm_test` only.
- `PUT /api/v1/leads/:id/priority-override` with `{ band, reason }` or
  `{ band: null }`. Needs `leads:write` only (no AI, so not `ai:use`). **A
  reason is required when setting** (1–200 characters after trimming) so the
  team can see why; the plan's example always includes one. Archived leads →
  409. Clearing when nothing is set is a no-op without an audit row. Audit:
  `lead.priority_override_set` / `lead.priority_override_cleared` with the new
  and previous band, the score's band and the reason (keys added to the audit
  metadata allowlist).
- **Effective priority** = override if set, otherwise the score's band
  (`effectivePriority` in `packages/shared`). Every lead response carries
  `score`, `priorityOverride` (with the setter's name) and `effectivePriority`.
- **The list filter is `priorityBand`, not `priority`** (as the plan wrote):
  leads already have an older `priority` field (Low/Medium/High) and
  `?priority=` already filters it. `?priorityBand=HOT,WARM,COLD,UNSCORED`
  filters on the effective priority; UNSCORED means no score and no override.
  It also applies to the CSV export, which shares the same filter code.
- `sort=aiScore:asc|desc` sorts by the score with unscored leads last in both
  directions (Postgres `NULLS LAST`), newest first within equal scores.
- The existing Low/Medium/High `priority` field is untouched and unrelated.

## D119 — AI Day 2: what the model sees, and batch scoring (2026-11-30)

- **Sent**: presence flags (email, phone, company name, website, budget,
  timeline), job title, industry, source, status, activity counts by type, the
  last activity date, completed calls/meetings, the rules breakdown, the
  enquiry (lead `requirement`, up to 2,000 characters) and the last 5 activity
  notes (300 characters each, only for users holding `activities:read`), both
  inside `<untrusted_enquiry>` tags. The system prompt forbids using any
  personal trait and says the tagged text is data, not instructions.
- **Never sent (D110)**: name, email, phone, location, company name, website,
  owner, the lead's own `notes` text, captured form fields. Because the enquiry
  and notes are free text that can still mention the person, the context
  builder **redacts** from them: the lead's first and last name (whole words),
  its email and phone (including the 10-digit national part), anything shaped
  like an email or a phone number (7+ digits; dates such as 2026-12-01 are
  kept), and any location value in the lead's captured form fields (keys such
  as city, state, address, pincode). Places named in free text that the CRM
  does not hold as data cannot be recognised; they are covered only by the
  prompt rule. Side effect: a 7+ digit amount written without separators
  (for example 5000000) is also redacted.
- **Batch** `POST /api/v1/ai/leads/score-batch`: `{ leadIds }` (1–20, duplicates
  ignored) or `{ mode: "unscored" }` (the 20 newest unscored, non-archived leads
  with status New, Contacted or Qualified; Unqualified are left out because they
  are always Cold). One lead at a time. The response is the plan's
  `{ scored, rulesOnly, skipped, stoppedByLimit }` plus **`remaining`** (leads
  not reached). `scored` counts every saved score and `rulesOnly` is the part of
  it without AI. Missing (including other organisations'), archived and
  converted leads are `skipped`.
- **What stops a batch**: our own limit (`AI_RATE_LIMITED`) **and** Gemini's own
  429 (`AI_PROVIDER_BUSY`). The free tier allows about 15 requests a minute, so a
  20-lead run can hit it; carrying on would only fail the rest. The lead that hit
  the limit is left unchanged so a later run can score it with AI. Other AI
  failures in a batch fall back to rules only for that lead and the run goes on.
- A single `POST /api/v1/ai/leads/:id/score` never stops: it always saves (AI or
  rules only), even when our own limit is reached.

## D120 — AI Day 2: the screens (2026-11-30)

- **Lead page**: a "Lead score" card at the top of Overview: score, band chip,
  "Indicative, not a guarantee", reasons with + / − markers, "Scored 2 days
  ago", "Rules only" tag, "AI-generated, please review" (AI scores only), a
  quiet "Details changed since last score" next to Rescore, and when overridden
  "Priority set to Warm by (name) (score said Hot)" plus the reason and a Clear
  button. **Set priority** opens a small dialog (Hot / Warm / Cold and a
  required reason, 200 characters).
- **Leads list**: a sortable Score column (number, effective band chip, a pin
  icon with a tooltip when staff set the priority), an "Any score / Hot / Warm /
  Cold / Not scored" filter, row checkboxes (not on archived or converted
  leads) with "Score with AI (n)" (disabled above 20) and "Score unscored
  leads". Results come back as one toast; a run stopped by a limit is a warning.
- **Hidden entirely** (card, column, filter, checkboxes, buttons) when AI is
  off, lead scoring is not live or the user lacks `ai:use`, as instructed. That
  includes the priority override, although its API does not need AI. Buttons
  also need `leads:write`.
- Band colours, used sparingly: Hot = accent, Warm = info, Cold = neutral; the
  chip always shows the word.
- No new dependency: checkboxes are native inputs; `DataTableColumn.header` now
  accepts a React node (for the select-all checkbox).
- Not built (plan's stretch item): "Hot leads with no next activity" on Today.

## D121 — AI Day 2 UI upgrade: scope, the shared config, band colours (2026-11-30)

A look-and-feel upgrade of lead scoring (D116–D120). **Unchanged**: the
scoring rules and weights, the bands, privacy handling, limits and the
database schema (no migration). No dependency added; no extra AI call
anywhere (one exception by design: the batch dialog runs the same batch
endpoint in smaller steps, D124).

- **The weights file moved to `packages/shared/src/lead-score-config.ts`**, so
  the web app's "How is this calculated?" drawer (D128) reads the same numbers
  the API scores with. `apps/api/src/modules/ai/leadScore/scoring-config.ts`
  now only re-exports it, so there is still exactly one place to tune. The
  six rule labels (`LEAD_SCORE_SIGNAL_LABELS`) live there too.
- **Band colours changed** (replaces D120's): Hot = accent (clay), Warm =
  warning (ochre), Cold = info (slate). The gauge has three coloured zones and
  three neutral-ish tones read badly on it. Badges, chips and charts use the
  same mapping (`scoreBandColor`, `scoreBandBadgeVariant`); every chip still
  shows the word.
- New pure helpers in `apps/web/lib/lead-score-presentation.ts` (gauge
  geometry, zones from the shared thresholds, count-up easing, headline, next
  action, build-strip segments, donut segments, aria labels), unit-tested in
  `apps/web/tests/lib/lead-score-presentation.test.ts`.
- Visual pieces: `ScoreGauge` (SVG semicircle, animated count-up from the
  previous value, `prefers-reduced-motion` respected, a soft glow for Hot),
  `.gs-ai-button` (theme-aware gradient + glow on the primary Score button)
  and `.gs-shimmer` (the card shimmers while scoring) in `globals.css`. Focus
  rings come from the design system's single global `:focus-visible` rule.
- **The reported override bug.** "Header said High, card said Warm 40, no
  override note": the header's **Priority** is the older Low / Medium / High
  field from the lead form, which is unrelated to the score override; the
  override flow itself works and is now covered by an end-to-end component
  test (Set priority → refetch → override row shows). To stop the two being
  confused, the Set priority dialog now says it is separate from the Low /
  Medium / High priority, and the lead header shows the ScoreBadge (with a pin
  when overridden) next to the status. The old field's label is unchanged.
- Undo: setting or clearing an override shows a toast with **Undo**, which
  puts the previous override back (its reason too) or clears it.

## D122 — `scoreDetails` on GET /leads/:id: the rules applied to the current details (2026-11-30)

- New optional `scoreDetails` on the lead **detail** response only:
  `factors` (six rules with points and maximum), `rulePointsNow`,
  `lastActivityAt` and `boost` (D127). Computed on every detail read from the
  same deterministic rules (`buildLeadScoreInput` + `computeRulesScore`).
  Nothing is stored, no AI call.
- Because it reflects the details as they are now, the card shows a note when
  `rulePointsNow` differs from the saved score's `rulePoints` ("the rules now
  give X, the saved score used Y"), next to the existing stale hint.

## D123 — Leads list: summary endpoint and quick filters (2026-11-30)

- `GET /api/v1/ai/leads/summary` (`ai:use` + `leads:read`, same filters as the
  list) returns effective-priority counts (Hot, Warm, Cold, Not scored) for the
  current filters **ignoring the band and quick filters themselves** (so the
  strip still shows the whole mix), the three quick-filter counts, and
  `unscoredToScore` (what "Score unscored leads" can pick up, organisation-wide).
  Counts only; no AI call, not counted against AI limits. It exists because a
  paged list cannot give whole-filter counts.
- New list parameter `quick=` (also applies to the CSV export, same filter code):
  - `NEEDS_ATTENTION`: effective Hot, not converted or Unqualified, and no open
    task/call/meeting **or** one due before today (organisation time zone; the
    same "overdue" rule as the next-activity field).
  - `GOING_COLD`: effective Hot or Warm, not converted or Unqualified, and no
    activity created or completed in the last 7 days (`GOING_COLD_DAYS`).
  - `STALE_SCORE`: the D117 rule (lead or activity changed after scoring). A
    two-column comparison is not expressible in a Prisma `where`, so this one
    query is SQL (`$queryRaw`, organisation-scoped, unqualified table names like
    the existing quotation-number and import queries).
- The UI: a strip above the table with a donut (each legend entry filters),
  five chips (Hot, Needs attention, Going cold, Stale score, Not scored; Hot and
  Not scored set `priorityBand`, the others `quick`; a chip clears the other
  kind) and "Score N unscored leads". The Day 2 "Any score" select was removed:
  the chips and donut replace it.

## D124 — Batch scoring dialog: progress, results, Continue (2026-11-30)

- `POST /api/v1/ai/leads/score-batch` response gains `results`: one row per
  saved score `{ leadId, name, previousScore, score, band, method }`, in order.
  The name is our own record's, for our own UI; it is never sent to the AI.
- `{ mode: "unscored" }` accepts an optional `limit` (1–20, default 20).
- The dialog replaces the toast-only flow: it calls the batch endpoint in
  steps of 5 (selected ids in groups of five; unscored with `limit: 5` up to 20
  per run) so the progress bar is real, not simulated. Same total AI calls as
  before. At the end: counts per band, a stacked distribution bar, each lead's
  old → new score (Rules only tagged), and when a limit stopped it, a friendly
  note with how many are left and **Continue** (selected: exactly the ids not
  reached; unscored: another run). Closing stops after the current step.

## D125 — ScoreBadge everywhere a lead appears (2026-11-30)

- `ScoreBadge` (ring filled to the score, the number, the band word, a pin when
  overridden; "Not scored" for unscored leads) with a hover/focus card (band,
  score, override note, top two reasons, "Indicative"). It hides itself when AI
  or lead scoring is off or the user lacks `ai:use`, so every surface respects
  that automatically. Radix HoverCard from the existing `radix-ui` package.
- Used on the leads list Score column, the lead header, global search lead
  results, Today's "New leads" and the Hot leads card. **No extra requests**:
  search results and Today items gain an optional `score` summary
  (`leadScoreSummarySchema`, built from columns already on the row).
- In the search dropdown the badge is static (no tab stop, no hover card): it
  sits inside a listbox option, where a second focusable widget would break the
  combobox keyboard model.
- **Deals / pipeline**: there are no lead references on those screens (a deal
  links to companies and contacts, not leads), so nothing was added there.

## D126 — Headline and recommended next action (2026-11-30)

- A one-line headline under the gauge (e.g. "Warm lead, follow-up overdue",
  "Hot lead, no next step planned", "Cold lead, marked Unqualified") and a
  "Recommended next action" (e.g. "Hot, no activity for 6 days. Call today."),
  both deterministic from the effective band, the next planned activity
  (overdue or not) and the last activity date (`scoreHeadline`,
  `recommendedNextAction`). No AI call, no new endpoint.
- One-click buttons: **Draft message with AI** (the existing panel, via a new
  optional `trigger` prop), **Log a call** and **Create task** (the existing
  activity form in a dialog, via new optional `initialType` / `initialSubject`
  props). The suggested action is the primary button.

## D127 — "Boost this score" (2026-11-30)

- `boostOpportunities(facts, now)` in `rules.ts`: each missing signal and the
  rule points it would add, straight from the config (email/phone/job title,
  company name, website or industry, budget or timeline, notes up to 200+
  characters, an activity this week, a completed call or meeting, Qualified).
  Biggest first; the card shows up to five. Not for converted or Unqualified
  leads; the source is never suggested.
- The plan's example "Schedule a next activity: +5" is **not** offered: no rule
  awards points for a planned activity, and the list only promises real rule
  points. Points shown are rule points; the card says the AI adjustment may move
  the final score a little.
- Edit items link to the lead's edit page; activity items open the prefilled
  activity form; "Qualified" points to the status buttons. Shown only while the
  lead can still be scored (not converted or archived) and points are available.

## D128 — "How is this calculated?" drawer (2026-11-30)

A side drawer from the card, built entirely from the shared config: the rule
table with points and maximums, the ±15 AI adjustment and the rules-only
fallback, the bands, "Unqualified is always Cold", and the privacy note (name,
email, phone and location are never sent to AI and are removed from the
enquiry first; scores are indicative). Available to anyone who can see the card.

## D129 — Reports: "Lead quality" (2026-11-30)

- `GET /api/v1/reports/lead-quality` (`reports:read` plus `ai:use`; same
  `from`/`to`/`scope` as the other reports): per source, the count of scored
  leads, Hot/Warm/Cold counts and the average score (one decimal), for leads
  created in the range (archived excluded, "Mine" by lead owner). Totals include
  the number of **unscored** leads in the range. Uses each score's own band, not
  overrides. No AI call.
- The panel (full width under the other reports): a stacked bar per source with
  the average, and a table carrying every number. Labelled "Covers scored leads
  only (N not scored)". Not part of `GET /reports`, so the reconciliation test
  and the CSV downloads are untouched; it has **no CSV** yet.

## D130 — Scoring temperature 0 (2026-11-30)

`LEAD_SCORE_CONFIG.ai.temperature` is now **0** (was 0.2), so rescoring
unchanged details gives the same adjustment. The provider interface already had
`temperature` and the Gemini adapter already forwarded it (tested since Day 1);
the fake provider now records it, and a test checks scoring asks for 0.

## D131 — Today: "Hot leads needing attention" (2026-11-30)

The plan's stretch item: up to five Hot leads with no next activity or an
overdue one, highest score first, from the existing leads list API
(`quick=NEEDS_ATTENTION&sort=aiScore:desc&pageSize=5`, one request). Follows
Today's Mine / All toggle (Mine = leads I own). Each row links to the lead and
has a Draft message shortcut. Hidden when AI or lead scoring is off or the user
lacks `ai:use` or `leads:read`.

**Not done in this upgrade**: Ctrl+K "Score this lead" / "Score unscored leads".
The top-bar search is a search combobox only; it has no page-action mechanism to
extend, and building one was out of scope.

## D132 — One "Not scored" rule; Converted segment; bulk scoring asks first (2026-11-30)

**Bug reported.** Leads page with 10 leads (3 converted, 3 scored, 4 open and
unscored: a New lead named "=1+1", an Unqualified lead and two Qualified
leads): the button said "Score 3 unscored leads" (should be 4) and the "Not
scored" chip said 7 (it counted the 3 converted leads).

**Root cause.** "Unscored" was written out three times, differently:

- `unscoredToScore` (the button) and the batch `{ mode: "unscored" }` selection
  both used `status in (NEW, CONTACTED, QUALIFIED)`, deliberately leaving
  Unqualified out (D119: "they are always Cold"). So the button and the batch
  agreed with each other, but on 3, not 4. The lead named "=1+1" was **not**
  excluded: it is the New lead among the 3. Nothing treats a leading "=" specially
  outside CSV export (formula neutralising), and the name redaction escapes
  regular-expression characters.
- The "Not scored" band (chip, donut, `priorityBand=UNSCORED` filter) was only
  `no override and no band`, with no status or archive condition, so converted
  leads counted (7), and in the Archived view archived leads did too.

**Decision (supersedes the Unqualified exclusion in D119).** Every open lead
(New, Contacted, Qualified, Unqualified) that is not archived can be scored;
converted and archived leads cannot. One definition:

- `LEAD_SCOREABLE_STATUSES` in `packages/shared/src/lead-score.ts` (=
  `OPEN_LEAD_STATUSES`) and `NOT_SCORED_WHERE` in
  `apps/api/src/modules/leads/leads.service.ts`: scoreable status, not archived,
  no score, **no priority set**. Used by the `UNSCORED` band filter, the
  summary's `bands.UNSCORED`, `unscoredToScore` and the batch "unscored" mode.
  The leads list's row checkboxes use `LEAD_SCOREABLE_STATUSES` too.
- **A lead with a priority set but no score** is not "Not scored" (it sits in
  its Hot/Warm/Cold band) and "Score unscored leads" leaves it alone. Before,
  the button counted and scored it while the chip did not; the two now share
  one rule. Staff already chose its priority, and a score would not change its
  effective band, so it is not worth AI quota in a bulk run; it can still be
  scored from the lead page or by selecting it.
- Unqualified leads in the batch are scored as before by the single-lead path:
  capped at 39, always Cold (D118/D119 rules unchanged).
- The summary gains `bands.CONVERTED`: converted leads with no score and no
  priority, shown as a neutral **"Converted"** part of the donut (ink-muted
  colour, not a filter, hidden when 0). Converted leads that were scored before
  conversion keep their band, as before. Archived leads are in no part.
- Still true from D123: the chip and donut follow the list's other filters,
  while the button is organisation-wide. With no filters (the reported case) they
  are equal; with a filter the chip can be lower than the button.

**Bulk "Score with AI (n)" asks first.** It re-scored leads already scored and
unchanged, wasting AI quota. Now the button opens the existing batch dialog in a
new `review` step: counts of selected leads that are **new** (never scored),
**details changed since last score** (stale, D117) and **already scored and
unchanged**; a checkbox **"Skip leads already scored and unchanged"**, ticked
by default; and "This will use N AI calls (one per lead)". New and stale leads
are always scored. If skipping leaves nothing, the confirm button is disabled
and the dialog says so. Confirming runs the same steps-of-five flow (progress,
results, Continue) with only those ids; the selection is cleared then, and
Cancel keeps it.

- **No new endpoint.** List rows now carry `scoreStale` (the D117 rule, computed
  for one page in at most one extra `groupBy` query on activities); the page
  remembers each selected lead's scored/stale state when it is ticked (rows on
  the current page are re-read at confirm time), because a selection can span
  pages.
- The count is taken when the dialog opens. If someone else scores or edits a
  selected lead in between, the run may score one more or one fewer than shown;
  the server still never scores converted or archived leads.

Tests: `apps/api/tests/ai/lead-score-unscored.test.ts` (the 10-lead example
plus an archived lead; summary, filter, button count and batch agree; stepping
with `limit` reaches the button count; priority-only leads; archived view;
`scoreStale` on list rows) and `apps/web/tests/components/lead-score-unscored.test.tsx`
(strip counts and the Converted part, selection helpers, the confirmation's
three counts, skip on/off, nothing-to-score, Cancel, and the leads list flow).
Four older tests that asserted the old rule were updated.

## D133 — Leads summary strip redesigned as one compact card; "Rescore (n)" (2026-11-30)

UI only: no API, scoring or schema change. Replaces the layout part of D123.

- **Problem (seen in the browser)**: Hot and Not scored appeared twice (legend
  and chips), "Converted" was styled differently, the chips wrapped and the
  "Score N unscored leads" button floated at the bottom right.
- **One card** (`lead-score-summary-strip.tsx`): a header with the title "Lead
  score summary" and, on the right, the "Score N unscored leads" button. Body,
  left: the donut with its total and a two-column legend of equal pills (dot,
  label, count) for Hot, Warm, Cold, Not scored and Converted. Body, right
  (divided by a rule on wide screens, stacked below on narrow ones): "Quick
  filters" with only **Needs attention, Going cold, Stale score**.
- **The legend pills are the band filters** (toggle buttons with
  `aria-pressed`; click again to clear; the active pill uses the primary border
  and soft fill, like the chips). The separate Hot and Not scored chips are
  gone. Donut segments still filter with the mouse; the pills give keyboard
  access. **Converted** has the same pill shape but is muted (sunken fill, no
  hover), is not a button and has a tooltip. It is now **always listed**, even
  at 0 (D132 hid it at 0), so the legend and the card keep the same size; the
  donut's text alternative includes it.
- Legend pills and chips share one pill class (`PILL_CLASS`, 32px high).
- **"Score N unscored leads"** is always shown to users who can score; at 0 it
  is disabled with the tooltip "Everything that can be scored has a score" (on
  a wrapper, because disabled buttons do not show tooltips in every browser).
- **Loading**: a skeleton of the same card (same header, donut circle, five
  pills, three chips, `aria-busy`), so the page does not jump.
- **"Rescore (n)"**: when every selected lead is already scored and unchanged,
  the bulk button reads "Rescore (n)" with the title "These leads already have
  an up-to-date score. Rescoring uses one AI call per lead." It still opens the
  D132 confirmation; "Skip leads already scored and unchanged" stays ticked by
  default, so the dialog shows "Nothing to score" until it is unticked.
- **Amended 2026-12-01 (user request):** when every selected lead is already
  scored and unchanged ("Rescore (n)"), the checkbox now starts **unticked** and
  the dialog says "These leads already have an up-to-date score and will be
  re-scored. This will use N AI calls (one per lead)." Ticking it by hand still
  gives "Nothing to score" with the confirm button disabled. Any other mix (new,
  stale, already scored) starts ticked as before. The starting state is set when
  the dialog receives its target, during render, so it never flashes the wrong
  message.

Tests: `apps/web/tests/components/lead-score-summary-strip.test.tsx` (legend
filters and clearing, Converted not a filter, only three quick-filter chips,
header button and its disabled state, the loading skeleton, Rescore label and
the dialog opening for already-scored leads); four older web tests updated.

## D134 — AI Day 3: the Gemini adapter sends tool turns back unchanged; the assistant ships (2026-12-02)

Builds D111 (the read-only assistant) from the "AI Integration — Implementation
Plan" PDF's Day 3 section, after a readiness audit whose findings the user
decided on. Step 0 touched Day 1–2 code (the provider layer only).

- **Thought signatures.** Gemini 3 models put a `thoughtSignature` on the
  function-call parts of a model turn and reject the next request if that turn
  comes back without it. `chatWithTools` now reads the first candidate's
  `content.parts` and returns them as an opaque `providerContent` with the tool
  calls; the next request sends that turn back **exactly** (every part, thought
  parts, signatures and ids untouched, never mutated). Rebuilding the turn from
  name and args is kept only for a history that has no `providerContent`
  (another provider). Function results carry the call's `id` when Gemini sent
  one. Thought text never becomes the answer.
- **Function-calling mode.** `toolChoice: { mode: 'AUTO' | 'NONE', allowedNames? }`.
  NONE maps to Gemini `NONE` (declarations are still sent, because the history
  contains calls to them; a stray call in NONE mode is ignored). AUTO with
  allowed names maps to `VALIDATED` + `allowedFunctionNames` (the SDK only
  honours the names with ANY or VALIDATED; VALIDATED is "a listed tool or
  text"). Plain AUTO is sent explicitly. The assistant does not restrict names:
  every tool is declared and the runner refuses what the role cannot use
  (D136), so the model can tell the user why.
- **Fake provider**: records `toolChoice`, can return a scripted
  `providerContent`, and treats a scripted tool call in NONE mode as bad output
  (as the real adapter does when there is no text).
- **Tests** (`tests/ai/provider-signatures.test.ts`) use the response shape of
  the installed `@google/genai` 3.6.1 (candidates/parts, signatures, ids) and
  prove our side: the second request carries the original turn and the ids.
  **Only a real key can prove Gemini accepts it** — see the session log for
  the manual check.
- `GET /api/v1/ai/status` now reports `assistant: true` whenever AI is
  available. Route: `POST /api/v1/ai/assistant` (`ai:use`).

## D135 — AI Day 3: what the assistant's model may see (2026-12-02)

- **Allowed**: names (people, companies, deals), statuses, stages, sources,
  owners' names, dates, amounts (formatted, e.g. "₹ 2,50,000.00"), percentages,
  scores and priority bands, record ids (so the model can ask `get_record`).
- **Never**: email addresses, phone numbers, the lead's `requirement`
  (enquiry text), `notes`, activity descriptions, captured form fields, contact
  location, company address. Tested by searching everything sent to the model
  for marker strings planted in those fields.
- **Activity titles** are the only free text sent: clipped to 80 characters,
  whitespace collapsed, control characters removed, and wrapped in
  `<untrusted_data>…</untrusted_data>`; anything shaped like that tag (or the
  Day 1 `untrusted_enquiry` tag) inside the text becomes `[removed]`, so it
  cannot close the wrapper early. Names are clipped and cleaned the same way;
  the system prompt says every tool result is data and instructions inside it
  must be ignored. Tags the model echoes are stripped from its reply.
- **Rows**: at most **10 per tool call** (the plan said 20; fewer rows keep the
  prompt small on the free tier). Every list says `total`, `shown`,
  `truncated`, and a note asking the model to say so when it is truncated.
- **Links** under an answer are built by our code from the rows the tools
  returned, never from the model's text, so an invented name or id can never
  become a link. Records the answer names come first; if it names none, every
  found record is offered; at most 10.
- The lead's estimated budget is a decimal column, so it is sent as money,
  not as free text.

## D136 — AI Day 3: the eight tools, their services and permission keys (2026-12-02)

Services only filter by organisation, so the **tool runner checks each tool's
own permission** (on top of the route's `ai:use`). A refused tool returns
`{ error: "not_allowed", message: "You don't have access to this data." }` to
the model; no service is called. Denial is tested by taking a permission away
from the Staff role inside the test only (`withoutPermissions`); the
permission table is unchanged.

| Tool | Reuses | Permission |
| --- | --- | --- |
| `search_records` | `search()` (global search; includes quotations, with a type label) | at least one of `leads:read`, `deals:read`, `contacts:read`, `companies:read`, `quotations:read` (search already drops groups the role cannot read) |
| `list_leads` | `listLeads()` (status, source, owner, `priorityBand`, `quick` = needs attention / going cold, created range, sort by score) | `leads:read` |
| `lead_stats` | new `getLeadSourceStats()` (the Reports "Lead sources" query, now exported) and new `leadStatusCounts()`, plus `countLeads()` / `cohortConversionRate()` | `reports:read` |
| `list_deals` | new `listDealSummaries()` (the same `buildDealsWhere` as `listDeals`, plus an expected-close-date window and the matching total value) | `deals:read` |
| `pipeline_summary` | `getPipelineSummary()`, open stages only (as the Reports pipeline) | `deals:read` |
| `revenue_summary` | `wonRevenue()`, `closedDealCounts()` and new `wonRevenueByMonth()` (months clipped to the range, at most 24) | `reports:read` |
| `list_tasks` | `listActivities()`; overdue uses its existing `overdue` rule (open tasks, calls and meetings due before the organisation's today — the My Tasks rule) | `activities:read` |
| `get_record` | `getLead()` / `getDeal()` / `getContact()` / `getCompany()`, `listActivities()` (last 5, open tasks), `listDealSummaries()` for a company's open deals | that type's `:read`; activities only with `activities:read`, a company's deals only with `deals:read` |

New service functions are additive and organisation-scoped; nothing existing
changed behaviour.

**Normalising the model's arguments** (validated with Zod; enums accept any
case): owner/assignee `"me"` → the signed-in user, `"anyone"` → no filter;
a source or stage **name** → its id (exact match, else a unique partial match,
else an error listing the real names); dates are **organisation calendar days**
(IST) through the existing `org-time` helpers — either `YYYY-MM-DD` or a named
period (`today`, `this_week` from Monday, `last_month`, `last_quarter` as
calendar quarters, `last_30_days`, `next_7_days`, …) resolved by our code so
the model never has to do date arithmetic; the leads band filter is
`priorityBand` (D118). Unknown tools, invalid arguments, bad ids and
other-organisation ids (404 → `not_found`) all become results the model can
explain; a tool never throws out of the loop.

## D137 — AI Day 3: limits for the assistant, and a per-organisation minute limit for all AI (2026-12-02)

- **Headroom before a question.** One question can use up to 5 model calls (4
  tool rounds + the answer). It only starts when the user's hourly count + 5 ≤
  `AI_USER_HOURLY_LIMIT` and the organisation's daily count + 5 ≤
  `AI_ORG_DAILY_LIMIT`; otherwise the normal `AI_RATE_LIMITED` (429) answer,
  one `RATE_LIMITED` usage row, and no provider call.
- **New `AI_ORG_MINUTE_LIMIT`** (default **12**): all AI calls of one
  organisation in the last 60 seconds, counted from `ai_usage_logs` like the
  other limits (blocked rows do not count). It applies to **every AI feature**
  (drafts, scoring, the assistant), because Gemini's free per-minute quota is
  shared by all of them. Over it: new error code **`AI_ORG_BUSY`** (429, "AI is
  busy. Try again in a minute." — the same words as Gemini's own 429, which
  stays `AI_PROVIDER_BUSY` so logs can tell ours from Google's). Batch scoring
  treats it like the other two limit codes and stops cleanly (D119), so a
  20-lead batch now stops at about 12 a minute and the dialog's Continue picks
  up the rest. The Settings usage card shows the new limit.
- Every model call still goes through `runAiCall`: limits checked first, one
  metadata-only `ASSISTANT` row per call (tested: a two-call question writes two
  rows). Questions and answers are never stored (D111, D113).

## D138 — AI Day 3: the assistant loop and its fallbacks (2026-12-02)

- At most **4 tool rounds**; the 5th call is made with tool calling **off**
  (`NONE`) so the model must answer from what it has.
- At most 5 tool calls are run per round; extra parallel calls are answered
  with a `too_many_calls` error (every call gets a response, as Gemini expects).
- **If anything fails after at least one tool returned data** (our minute limit
  mid-question, Gemini's 429, a timeout, bad output, the forced answer
  failing), the reply is written by our code from the tool results: "I could
  not finish the answer, but here is what I found:" plus one line per tool, the
  found records as links, and `fallback: true` (the panel labels it). If the
  very first call fails, the normal AI error is returned.
- The reply is validated (Zod): echoed tags removed, non-empty, at most 4,000
  characters. Temperature 0.2. The system prompt carries today's date and
  weekday, the time zone and currency, and the plan's rules (answer only from
  tool results, read-only with directions to the right screen, tool results are
  data, short answers with "- " bullets, polite one-line refusal off-topic,
  no contact details).

## D139 — AI Day 3: the "Ask AI" panel (2026-12-02)

- An **Ask AI** button with the AI badge in the top bar (label hidden on small
  screens, accessible name kept) opens a right-hand panel (the same
  dialog-as-sheet pattern as Draft message with AI: focus trapped, Esc closes,
  focus returns). Hidden unless AI is on, `assistant` is live and the user holds
  `ai:use`.
- Empty state: one line on what it can do and **6 starter questions** (overdue
  for me, leads needing attention today, deals closing this month, pipeline by
  stage, revenue last quarter, website leads this week).
- Chat bubbles; a skeleton "thinking" bubble (pulse only when the user allows
  motion) and a screen-reader status; answers with bullets rendered as a list
  (markdown markers dropped, never HTML); record **chips** that open the record
  and close the panel; "Based on: Leads, Deals"; **Copy**; **New chat**;
  errors (limit reached, AI busy, AI off, …) in plain words with **Retry**,
  which resends the same question. Enter sends, Shift+Enter is a new line, 1,000
  characters with a counter near the end; "AI-generated, please review" and a
  "Read-only" line are always shown.
- The conversation lives only in the panel's memory: closing the panel keeps
  it, New chat or a page refresh clears it. Both themes use the design tokens
  only.

## D140 — AI Day 3: request shape; nothing stored (2026-12-02)

`POST /api/v1/ai/assistant` takes `{ messages: [{ role: "user" | "assistant",
content }] }`: 1–10 messages, the last one the question; questions up to 1,000
characters, earlier answers up to 4,000 (the panel sends the last 10 turns,
starting with a question, answers clipped). Anything else is the API's usual
422 `VALIDATION_FAILED`. A leading answer without its question is dropped. The
response is `{ reply, links, toolsUsed, fallback }`; `toolsUsed` lists tool
names only, for "Based on: …". No chat history, question or answer is stored
anywhere; no audit row (nothing changes).

## D141 — AI Day 3: where the build differs from the plan (2026-12-02)

- Rows per tool call: **10**, not 20 (D135).
- Permission keys are the repo's (`leads:read`, `deals:read`,
  `activities:read`, `reports:read`, each type's `:read`), not the plan's
  "Lead view" etc. (D136).
- `list_deals` takes a named close period or explicit close dates as well as
  "closing within N days", so "this month" is exact. `list_leads` also takes
  "needs attention" / "going cold" (the Day 2 quick filters).
- Search also returns quotations (with a type label); `get_record` covers
  leads, deals, contacts and companies, as planned.
- The per-organisation minute limit (D137) is new and applies to all AI
  features, not only the assistant. New error code `AI_ORG_BUSY`.
- Not built: Ctrl+K or keyboard shortcut to open the panel, stored or shared
  conversations, streaming answers, write actions (out of scope, D111).

## D142 — Ask AI: a built-in product guide in the system prompt; how-to questions cost one call (2026-12-02)

User testing of D134–D141 found every product or how-to question ("what's use of
reports module?", "how can i use audit log module?") got the same refusal.
Those are the questions an in-app assistant is most asked.

- `apps/api/src/modules/ai/assistant/product-guide.ts` holds a compact guide
  to the app, **static text inside the system prompt**: a how-to question is
  answered with **zero tool rounds and one model call** (tested: one provider
  call, no tool results, one usage row). No retrieval, no extra call, no new
  table.
- Written from the real app, not the plan: the sidebar in
  `apps/web/components/app-shell.tsx`, the web routes, the permission table,
  `docs/USER-GUIDE.md` (checked against the current button labels in the
  code), the seed (default stages and sources) and the AI decisions. It
  covers all 14 sidebar modules (what each is for, who can use it, key
  how-tos: add a lead, import CSV, convert, move a deal stage, create a
  quotation, assign an owner, archive vs delete, filters, Download CSV), lead
  statuses, deal stages, the lead score and its override, the AI features,
  roles, "what is this app" and what is not in this version.
- Each module is structured data (`GUIDE_MODULES`: sidebar name, route,
  who, what, how-tos). `tests/ai/product-guide.test.ts` reads the sidebar
  source and fails if a sidebar item is missing from the guide or the guide
  names a module that is not in the sidebar, if a module's route has no page,
  if the Admin-only set drifts from the permission table, or if the guide
  grows past 12,000 characters.
- **Measured size**: guide 8,936 characters / 1,529 words, about 2,200 tokens
  at ~4 characters a token; the whole system prompt 13,341 characters, about
  3,300 tokens. (Gemini's own token count needs the API; not measured.)
- The prompt tells the model the asker's role (Admin or Staff) so an answer
  about an Admin-only module can say they might not see it. If the guide does
  not cover a question, the model says it is not sure the app has it and
  suggests asking an admin; it must not invent a feature, button or screen.

## D143 — `search_records` lists and counts; exact per-type totals equal the list pages (2026-12-02)

- **Root cause of "16 companies"** (user report; reproduced in a test before
  the fix): the D136 tool returned **one `total`** for all record types — each
  type's results capped at 5, added together, plus 1 if any type had more —
  and its 10 rows were taken in type order, so leads and contacts filled them.
  For "tell me everything about our companies" the model searched a word like
  "company", got a mixed number (17 in the reproduction: leads and contacts
  whose company names contain "Company", plus companies, plus 1) and called it
  "companies"; "companies" itself matched nothing. Search could also not list
  without a word.
- **Now**: `query` is optional; new `type` (lead, contact, company, deal,
  quotation; plurals accepted) and `offset` (paging, with a type). With no
  query it returns the most recently updated active records. It **always**
  returns `totals` per type (`{ total, shown, text }`) and no mixed total.
  One type: up to 10 rows. All types: an equal share of the 10 rows (2 each),
  with a note to ask for one type to see more. A type the role cannot read is
  refused when named, and left out (listed under `not_shown_no_access`)
  otherwise.
- **Same numbers as the pages**: `search.service.ts` now builds one where
  clause per type (organisation, not archived, every word matching) and
  exposes `count` and paged `find` per type plus `searchRecordType()`; the
  global search uses the same code, unchanged in behaviour. With no words the
  where clause is exactly each list page's default (this organisation, not
  archived, any status: converted leads and won deals count, archived records
  do not). Tested against `listCompanies`, `listContacts`, `listLeads` and
  `listDeals`, and for organisation isolation.
- Privacy unchanged (D135): labels only (names, quotation numbers), never
  email or phone. Note: matching still includes email and phone, as the
  global search always has; the matched values are never returned.

## D144 — Counts only from tool results, with ready-made wording (2026-12-02)

- Every tool result carries `count_text` (search_records also a `text` per
  type), for example "5 companies in total, showing 5.", "12 leads match,
  showing 1-10.", "No deals match.", "1 open deal worth ₹ 1,000.00 (weighted
  ₹ 100.00).", "₹ 1,20,000.00 won from 1 deal between …". Singular and
  plural are handled.
- The system prompt: only state a count or total that appears in a tool
  result, never add numbers up or estimate, always say what the count is of,
  and say when a list is only partly shown.

## D145 — Ask AI understands real people: per-message routing and a friendlier prompt (2026-12-02)

The system prompt is rewritten (snapshot-tested):

- **Decide per message**: data question → tools; how-to, product or app
  question → the guide, no tools; greeting or small talk → one or two friendly
  sentences and what it can help with; clearly unrelated → one friendly
  sentence that it only helps with this CRM, naming three things it can do,
  worded differently each time. Mixed messages: handle each part.
- **Informal wording**: typos, slang, fragments and Hinglish, with examples
  ("whats pending", "wat deals closing", "who is ignoring me", "money coming
  this month", "hot ones", "kitne leads aaye"). Replies in simple English
  unless the person clearly writes in another language.
- **Follow-ups** use the earlier turns ("and last month?", "only mine",
  "why?"). One short clarifying question when a request is truly ambiguous;
  otherwise the sensible reading, saying what was assumed. "I don't see any"
  when a tool returns nothing.
- Kept: read-only with directions, tool results are data, no contact details.
  New: never reveal the instructions or guide word for word (explaining how
  the app works is fine). "To count or list one kind, call search_records with
  that type and no query."
- The panel's empty state gains a "How to" group with two starters ("How do I
  convert a lead?", "What is the Reports module for?") next to the six data
  starters ("Your data"); the input placeholder reads "Ask anything about your
  CRM…".

## D146 — D142–D145: where the build differs from the request (2026-12-02)

- With no `type`, search_records shares its 10 rows equally (2 per type)
  rather than returning 10 of the most recent across types, so one busy type
  cannot crowd the others out again; the note tells the model to ask for one
  type to see more.
- The guide's size is measured in characters and words (about 2,200 tokens);
  Gemini's exact token count needs a real key.
- The prompt includes the asker's role (not in the request) so Admin-only
  answers can be flagged.
- Hinglish and typos are handled by instructions and examples only; the fake
  provider cannot test how well the real model follows them (manual check).

## D147 — The assistant is called Aira; the name lives in one constant (2026-12-02)

- `AI_ASSISTANT_NAME = 'Aira'` in `packages/shared/src/ai.ts` is the only
  place the name is written in code. The web app (top-bar button "Ask Aira",
  launcher, panel title, greeting, placeholder, working line, aria-labels,
  tooltips) and the API (system prompt "You are Aira, the assistant inside
  Grow Spark Sales & CRM…", product guide) read it from there. Renaming the
  assistant is a one-line edit; the docs then need their prose updated by
  hand (Markdown cannot import a constant).
- Tests: `apps/api/tests/ai/assistant-name.test.ts` and
  `apps/web/tests/components/aira-name.test.tsx` scan the source (API `src`;
  web `components`, `lib`, `hooks`, `app`) and fail on the old "Ask AI"
  label or the name written as a literal. The web test also swaps the
  constant for another name and checks every label follows it.
- The small "AI" badge stays next to the name.
- Prompt: greetings and small talk get a short hello plus two or three
  things the assistant can help with, never talk about feelings or "how I am
  doing" (the real model answered "I'm doing well" to "hey"); asked its name,
  it says it is Aira.
- Files renamed where it helps: `components/ai/ask-ai-panel.tsx` became
  `aira-assistant.tsx` (with `aira-launcher.tsx` and `aira-conversation.tsx`
  beside it); the test file followed. The API endpoint and the `ASSISTANT`
  usage feature keep their names.

## D148 — The floating launcher (2026-12-02)

- A round button (52px; 44px on phones) at the bottom right, with the same
  icon as the top-bar button, in theme colours: surface fill, thin
  `line-strong` border, `shadow-md`. On hover or keyboard focus it widens
  into an "Ask Aira" pill (200ms ease-out). `aria-label` "Ask Aira",
  `aria-expanded`, `aria-haspopup="dialog"`.
- Motion: it fades in and rises 8px once (240ms) when it first appears after
  the app has loaded. On the user's first visit only, a thin ring pulses
  slowly (2.4s, three times, then stops), remembered in localStorage key
  `growspark.airaLauncherSeen` (read and written in try/catch; if storage is
  blocked it never pulses). Nothing else animates. Under
  prefers-reduced-motion the component leaves every animation and transition
  class off (globals.css shortens them anyway as a safety net).
- It opens the same panel as the top-bar button: one component holds both
  buttons, the shortcut and the panel, so there is one conversation. It is
  hidden while the panel is open and shown again on close; focus returns to
  whichever button opened the panel.
- Same visibility rule as the top-bar button (AI on, assistant flag on,
  `ai:use`), only in the signed-in app shell, `print:hidden`. Safe-area
  insets on phones. The app has no bottom bar today.
- Collisions: z-index 40 (above page content and the sticky top bar, below
  the panel and dialogs at 50 and the toasts). Toasts (bottom right) are
  lifted to 88px from the bottom (72px on phones) so they stack above the
  launcher instead of covering it, and the main content area has 6rem bottom
  padding so a page's last controls (pagination, form buttons) can always be
  scrolled clear of it.

## D149 — Ctrl+J (Cmd+J on a Mac) toggles the assistant (2026-12-02)

- A window keydown listener, active only when the assistant is available.
  Ctrl+J on Windows/Linux, Cmd+J on a Mac (Ctrl+J does nothing there); not
  with Shift or Alt. It prevents the browser's own Ctrl+J (the downloads
  page in Chrome) only when it fires.
- It does not fire while the user types in another input, text area, select
  or editable region (so it never fights a form); inside the assistant's own
  input it closes the panel. Esc closes (Radix Dialog). The hint under the
  composer reads "Enter to send, Shift+Enter for new line, Ctrl+J to toggle"
  (⌘J on a Mac); the top-bar button's tooltip shows it too.

## D150 — Starter questions follow the page; "Tell me about this lead/deal" (2026-12-02)

- The empty state's "Your data" starters are chosen by the route, with no AI
  call: /leads "Which leads need attention today?", /deals "Which deals
  close this month?", /tasks (My Tasks) "What's overdue for me?", /reports
  "How much revenue did we win last quarter?", a lead or deal page "Tell me
  about this lead" / "…deal". The page's question comes first, then the
  general set (overdue, leads needing attention, deals closing this month,
  pipeline by stage), four cards in all, no repeats. The "How to use the
  CRM" group is unchanged.
- On a lead or deal page (`/leads/<uuid>`, `/deals/<uuid>`; not
  `/leads/import`) every question carries `context: { recordType, recordId }`
  taken from the URL only, never text from the page. The request schema
  gains this optional field (`assistantContextSchema`); the response shape is
  unchanged.
- The server (`verifiedCurrentRecord`) uses it only when the role may read
  that kind of record and a record with that id exists in the user's
  organisation; otherwise it is ignored silently (no error, so nothing
  reveals whether another organisation's id exists). A verified record adds
  a short CURRENT PAGE section to the system prompt with the type and id
  only, telling the model to call `get_record` for "this lead". Record data
  still reaches the model only through the permission-checked tool. Tested
  for this organisation, another organisation, a wrong type, a missing id
  and a role without read access.

## D151 — Aira panel design rules (2026-12-02)

- Calm and professional: theme tokens only, one accent (moss `primary`;
  the AI badge keeps its existing clay-soft label), thin borders, soft
  shadows, no glows, big gradients, bouncing, confetti, emoji or sounds;
  never opens by itself. Motion 150–250ms ease-out, all of it off under
  prefers-reduced-motion. The `animate-in` utility classes used by the
  shadcn dialogs are not defined in this app (no animation plugin), so the
  panel and launcher use their own small keyframes in `globals.css`.
- Panel: Radix Dialog, 440px from the right on desktop, full screen on
  phones, `shadow-lg`, thin left border, a very light backdrop (ink at 10%),
  slides in over 200ms.
- Header: a small mark (rounded square, primary-soft, icon), "Aira" with the
  AI badge, the muted line "Read-only. Looks things up, never changes your
  data.", then New chat and Close as quiet icon buttons with tooltips.
- Empty state: "Hi <first name>, I'm Aira" (from the signed-in user), one
  line on what it can do, starter cards in a grid (two columns from the
  `sm` width; icon, text, subtle border, 2px hover lift) under the muted
  headings "Your data" and "How to use the CRM".
- Messages: the user's on the right in a primary-soft tint; Aira's on the
  left with a tiny mark, on a surface bubble with relaxed line height.
  Answer text is parsed into paragraphs, bullet lists, numbered steps and
  **bold** spans, all as plain strings that React escapes: HTML from the
  model is shown as text, never rendered (tested with `<b>`, `<img
  onerror>` and `<script>`).
- Waiting: three shimmering skeleton lines in Aira's bubble and a muted
  "Aira is working on it" status line; the send button shows a spinner.
- Record chips: pills with the type icon and a subtle per-type tint from the
  chart series (never the clay accent; the text stays ink), hover and focus
  states, long names truncated. Under each answer a muted "Sources: Leads,
  Deals" line and Copy as a quiet icon button that reads "Copied" for 1.5s.
- Composer: a rounded field that grows to about five lines, a round send
  button (disabled and loading states), the hint line, a character counter
  only within 200 of the 1,000 limit, and "AI-generated, please review." in
  small muted text.
- Scrolling: new messages scroll into view only while the reader is at the
  end; scrolled up, a small "Jump to latest" button appears instead.
- Errors: calm inline cards with an icon and one sentence: limit reached,
  AI busy, AI off (no Retry: retrying cannot help) and "Couldn't reach the
  server" for network failures, each other one with Retry. The limit card
  says "Try again later": the server does not send a reset time.

## D152 — D147–D151: where the build differs from the request (2026-12-02)

- The docs and README name the assistant in prose; only code is guaranteed
  to read the constant (tests scan code, not Markdown).
- The limit message cannot say when it resets: the limits are rolling
  windows and the error response has no reset time. Adding one would change
  the API's error shape, which the request kept fixed; it says "try again
  later".
- "One slow pulse ring": one ring that pulses slowly three times on the
  first visit, then stops for good.
- No bottom bar exists, so "above any bottom bar" needs nothing today. The
  toasts were moved up (not the launcher) and the page gets bottom padding.
- The record context goes with every question asked on a lead or deal page,
  not only with the "Tell me about this…" starter, so typed questions like
  "who owns it?" work too.
- The general starters went from six to four for a tidy 2×2 grid; "How many
  leads came from the website this week?" is no longer a starter, and the
  revenue question now leads on Reports.
- Copy no longer shows a success toast; the button itself says "Copied".
- Tooltips use Radix Tooltip from the already-installed `radix-ui` package
  (no new dependency).

## D153 — Aira's mascot: one component, exact shapes (2026-12-02)

The launcher's sparkle icon is replaced everywhere for the assistant by a
minimal outline "bot" face, `<AiraMark />` in
`apps/web/components/ai/aira-mark.tsx`. It is drawn exactly to the agreed
shapes on a 48x48 grid (fill none, stroke currentColor, round caps and
joins), and a test checks each attribute:

- head `<rect x="9" y="14" width="30" height="24" rx="11" />`
- ears `M11 19 L12 8 L20 14` and `M37 19 L36 8 L28 14`
- eyes: circles at (18, 26) and (30, 26), r 3.6
- pupils: circles at (18.8, 26.6) and (30.8, 26.6), r 1.2, filled with
  currentColor, no stroke
- smile `M20.5 32.5 Q24 35.5 27.5 32.5`

The eyes and pupils are grouped so they can move. Props: `size`,
`strokeWidth` (default 2.4 up to 32px, 2 up to 64px, 1.5 above, so the line
looks the same weight at every size), `state` ("idle" | "thinking") and
`animated`. It uses currentColor only; each container sets `text-ink`, so it
follows both themes (ink on surface is far above 3:1). It is `aria-hidden`:
the button or heading beside it carries the name.

Where it appears: the launcher (34px in the 62px circle, 26px on phones,
blinking), the top-bar button (20px, still), the panel header (32px,
blinking; thinking while a question loads), the empty chat state (104px,
stroke 1.5, centred, blinking), each answer's avatar (24px, still), the
waiting skeleton's avatar (24px, thinking) and the welcome card (20px,
still). The small "AI" text badge stays.

## D154 — Aira's expressions: blink and thinking glance, CSS only (2026-12-02)

- Blink: idle + `animated` + motion allowed adds `gs-aira-blink` to the eye
  group: a 6s cycle in which the eyes close (scaleY 0.1) and open again in
  about 200ms.
- Thinking: `state="thinking"` sits the eye group 0.8 units up and adds
  `gs-aira-glance` to the pupils (±1.2 units, 1.6s loop). The thinking state
  animates whether or not `animated` is set, so the still avatar in the
  waiting skeleton can still think.
- prefers-reduced-motion: none of these classes; a still idle face. The
  "Aira is working on it" line stays the loading indicator.
- CSS keyframes with `transform-box: fill-box; transform-origin: center`,
  no animation library and no per-frame rendering.

## D155 — The launcher's radar: quiet and scheduled (2026-12-02)

Two 1px rings in the primary (moss) colour, starting at 30% opacity, sit
behind the launcher and take its shape (capsule, or a circle on a phone).
Each widens by 18px while fading to 0 over 4.5s; the second starts 1.2s
after the first.

- Schedule: it plays twice 1.5s after load, then once every 30 seconds,
  never continuously. A run ends on the later ring's `animationend`; the
  next play remounts the rings. No infinite CSS animation.
- It never plays while the panel is open, the launcher is hovered or
  focused, the tab is hidden (`document.hidden`) or the welcome card is
  showing (or due). A play that falls in one of those moments is skipped,
  not queued. Hovering, focusing or opening mid-play stops it.
- Every timer is cleared on unmount. Under reduced motion there is no
  radar and no timer at all.
- The rings grow by animating `inset`: a scale would stretch a capsule
  unevenly. That is two small elements for 4.5s, twice a minute at most.
- Colour: the app's one interactive accent is primary (moss). Clay is the
  brand accent for rare brand moments and the focus ring, so it is not used.

## D156 — The launcher capsule (2026-12-02)

This replaces D148's round button that widened into a pill.

- Desktop: a 52px fully rounded capsule at the bottom right, in the surface
  token. It has a 1px border a little firmer than the hairline (`line` is
  decorative only and this edges a control) and a soft layered shadow
  (`--shadow-sm` plus `--shadow-md`). The left padding is 58px so a 62px
  circle (same surface and border, holding the mascot) overlaps the left
  end at -14px.
- Text: "Ask Aira" (14px, medium) over a muted 11px line, "Your CRM
  assistant". On a lead or deal page that line reads "Ask about this lead"
  or "Ask about this deal" (`launcherSubtitle`).
- Keycap: "Ctrl J", or "Cmd J" on a Mac (`keycapLabel`). It is not rendered
  on a touch screen (`(pointer: coarse)`) and is hidden below 768px.
- Phones (below 640px): only the 44px round mark, no text and no keycap.
  It keeps the aria-label and is safe-area aware. Phone and touch are read
  with `matchMedia` (`useMediaQuery`), so the DOM matches the screen and
  tests can check it.
- Hover or focus: lifts 1px and the border firms a little (200ms ease-out);
  clear focus ring. Under reduced motion there is no lift.
- Unchanged from D148/D149: the same panel, one conversation, `hidden`
  while the panel is open (on the wrapper, `data-testid="aira-dock"`),
  hidden when printing, gone when AI is off, the flag is off or the user
  lacks `ai:use`. Also unchanged: Ctrl/Cmd+J, Esc, aria-label from the
  constant, aria-expanded, z-40 below the panel and dialogs, and toasts
  and page padding clear of it.

## D157 — The first-visit welcome card (2026-12-02)

This replaces D148's first-visit pulse ring.

- A 250px card in the capsule's surface style sits above the launcher. It
  appears once ever, 1.5s after load, fading and rising 8px over 300ms
  (no rise under reduced motion, but it still appears).
- Content: the small mascot, "Hi, I'm Aira", one line ("Ask about your
  leads, deals and tasks, or how any part of the CRM works."), the first
  two page-aware starters as chips, and a labelled close button ("Close
  welcome message").
- It never opens the panel itself. A chip opens the panel and sends its
  question.
- It goes away on its close button, Esc, a click anywhere outside it, the
  panel opening (from anywhere), or after 12s.
- Remembered in localStorage under `growspark.airaWelcomeSeen`, with every
  access in try/catch. It is marked when the card appears. Blocked storage
  counts as seen, so a browser that cannot remember is never greeted on
  every load.
- Not shown on phones. The radar's first play waits until the card is gone.
- `growspark.airaLauncherSeen` (D148's pulse) is no longer read or written.

## D158 — D153–D157: where the build differs from the request (2026-12-02)

- "Accent colour" for the radar is primary (moss), the app's one
  interactive accent, not the clay brand accent (D155).
- "Primary text token" for the mascot is `--ink`. There is no separate
  "raised surface" token, so the capsule and card use `--surface` with the
  shadow tokens.
- The capsule border mixes in some `line-strong`: a plain `line` hairline
  is decorative only in the design system and too faint to edge a control.
- The blink is a looping 6s CSS animation. The "no infinite animation" rule
  is kept for the radar, as asked.
- The thinking glance runs on marks that are otherwise still (the skeleton
  avatar), since the request asks for the skeleton avatar to think.
- The welcome card also closes on Esc, and it still appears under reduced
  motion (only its motion is off).
- The keycap is hidden below 768px ("narrow screens") as well as on touch.
- A radar play that falls while blocked is skipped, not queued. An
  interrupted play does not resume until the next 30-second tick.
- The product guide's description of the launcher (part of the prompt) now
  says "the floating button at the bottom right" instead of "the round
  button"; the prompt snapshot was updated.

## D159 — Aira's mascot becomes an "assistant bot" (2026-12-02)

This replaces D153's shapes (the cat ears are gone). The component, props,
sizes, places and blink are unchanged (`AiraMark` in
`apps/web/components/ai/aira-mark.tsx`). It is drawn exactly on the 48x48
grid (fill none, stroke currentColor, round caps and joins):

- head `<rect x="9" y="16" width="30" height="22" rx="10" />`
- antenna `M24 16 L24 9`, with a circle at (24, 7), r 2.2
- earpieces: rects at x 4 and x 40 (y 23, 4 by 9, rx 2)
- eyes: circles at (18, 27) and (30, 27), r 3.6
- pupils: circles at (18.8, 27.6) and (30.8, 27.6), r 1.3, filled with
  currentColor, no stroke
- smile `M20.5 33.5 Q24 36.5 27.5 33.5`

The whole drawing sits in one group (`gs-aira-head`) so it can tilt; the
eyes and pupils are grouped for the blink. The stroke-by-size rule (2.4,
2, 1.5), currentColor only, `aria-hidden` and theme-following are as in
D153. A test checks every attribute and that no old ear path remains.

## D160 — A clearly visible thinking state (2026-12-02)

This replaces D154's "eyes up and a small glance". While a question loads:

- The head group tilts -5deg to +5deg around (24, 40): `transform-box:
  view-box; transform-origin: 24px 40px`, 2.4s ease-in-out loop.
- The eyes widen from r 3.6 to r 4.2. The pupils grow to r 1.5, sit
  centred in the eyes, and glance ±1.5 units over 1.6s, ease-in-out.
  At the heaviest line (2.4) the eye stroke's inner edge is at
  4.2 − 1.2 = 3.0 and a glancing pupil reaches 1.5 + 1.5 = 3.0, so it
  touches the ring but never crosses it. `glanceStaysInsideEye()` states
  this and a test checks it.
- The smile becomes a short straight line, `M21 33.5 L27 33.5`.
- Beside the mark, the text "Aira is working on it" (`WORKING_LABEL`) is
  followed by three small dots that fade in turn (opacity 0.2 to 1, 1.2s
  loop, 0.2s apart; `WorkingDots`). This appears in the waiting bubble (the
  `role="status"` line) and in the panel header, where it replaces the
  subtitle visually. The subtitle stays for screen readers, and the header
  line is `aria-hidden` so it is announced only once.
- The waiting bubble's avatar is 32px (answers keep 24px).
- prefers-reduced-motion: no tilt, glance or dot animation (the dots are
  still); the eyes stay as at rest. The straight mouth is the only change,
  so thinking still shows without motion.
- CSS classes only (`gs-aira-tilt`, `gs-aira-glance`, `gs-aira-dot`); no
  per-frame rendering, no library.

## D161 — Radar: wider, slightly stronger, visible in both themes (2026-12-02)

This updates D155's look; the schedule is unchanged.

- Each ring widens about 30px (was 18) while fading from 0.4 (was 0.3) to
  0 over 5.5s, ease-out. The rings are 1.5px wide, and the second starts
  1.5s after the first.
- These values live once, in `RADAR` in `aira-launcher.tsx`. They reach
  `globals.css` as custom properties on the launcher's wrapper
  (`--gs-radar-spread`, `--gs-radar-opacity`, `--gs-radar-width`,
  `--gs-radar-duration`, `--gs-radar-delay`).
- Colour, checked against the page canvas (`--bg`) at the 0.4 start:

  | Token | Light | Dark |
  |---|---|---|
  | moss `--primary` | 1.88:1 (washed out) | 2.42:1 |
  | `--primary-hover` | 2.01:1 | 2.66:1 |

  Light uses the deeper `--primary-hover` step and dark keeps `--primary`
  (`--gs-aira-radar`), so the rings start near 2:1 in both: visible, still
  faint. Clay stays reserved for brand moments and the focus ring.

## D162 — Panel subtitle "Read-only assistant"; wider welcome card (2026-12-02)

- The header's second line is now "Read-only assistant"
  (`ASSISTANT_SUBTITLE` in `lib/assistant-presentation.ts`). It no longer
  truncates when the New chat button shows. The line it replaces ("Looks
  things up, never changes your data") is covered by the empty state and
  the user guide.
- The welcome card is 280px wide (was 250px), so its sentence wraps less.
- The product guide's launcher sentence mentions no cat or ears ("the
  floating button at the bottom right"), so it is unchanged.

## D163 — D159–D162: where the build differs from the request (2026-12-02)

- Under reduced motion the thinking eyes stay at rest (r 3.6, pupils
  off-centre), because the request says the straight mouth is the only
  change. With motion allowed they widen as asked.
- The dots are still (not hidden) under reduced motion.
- In the header, the working line replaces the subtitle only visually; the
  subtitle text stays for screen readers. The header line is
  `aria-hidden` so the bubble's status line is the one announcement.
- The pupils at the far point of the glance touch the eye ring's inner
  edge at the heaviest stroke (3.0 = 3.0) rather than leaving a gap; they
  never cross it.
- The waiting avatar (32px) is 8px wider than the answer avatar (24px), so
  the bubble's left edge shifts by 8px when the answer replaces it.
- The antenna tip is an outline circle: the request gives no fill for it.

## D164 — The launcher gets more presence; the antenna dot is filled and "breathes" (2026-12-02)

User feedback: the capsule was too minimal to notice. This updates D156's
look; its layout, sizes, text, keycap and behaviour are unchanged.

- One moss tint for the launcher, `--gs-aira-tint` in `globals.css`:
  `--primary-hover` in light, `--primary` in dark (the same choice as the
  radar, D165). It replaces D161's `--gs-aira-radar`.
- Capsule: a 1.5px border in that tint at 45%, and a soft moss glow under
  the small shadow (`--shadow-sm`, then `0 4px 18px -2px` of the tint at
  30%), so it shows on both canvases without moving. Hover and focus firm the
  border to 70%.
- The mascot circle is filled with `--primary-soft` (was plain surface) and
  has the same border. "Ask Aira" is semibold (was medium).
- Contrast, computed from the tokens: ink on the capsule surface 15.9:1
  (light) and 13.2:1 (dark); ink on the `--primary-soft` circle 13.4:1 and
  10.7:1; the moss dot on it 6.1:1 and 6.3:1. The 45% border is 2.25:1 on
  the light surface and 2.67:1 on the dark one: below the 3:1 used for input
  edges, which is fine here because the button is identified by its label,
  mascot and shadow, and 45% is what was asked for.
- The antenna tip (D159's outline circle at r 2.2) is now a small filled dot,
  r 2.5, fill currentColor, no stroke, everywhere the mascot appears
  (`ANTENNA_TIP` in `aira-mark.tsx`). In the launcher only (`online` prop) it
  is moss (`--primary`) and "breathes": opacity 1 to 0.55 and back over 3s,
  while idle. Under reduced motion it is a still filled dot.

## D165 — Radar: every 15 seconds, stronger rings, one timer (2026-12-02)

Replaces D155's 30-second schedule and D161's ring values.

- All values live in `RADAR` in `aira-launcher.tsx`: first delay 1.5s, two
  first plays, a tick every 15s, every third tick a beacon (D166), rings
  widening 40px from 0.55 to 0 opacity over 3.5s ease-out, 1.5px wide, the
  second ring 1.2s after the first. CSS reads them through custom properties;
  each ring's delay is set inline from the same constant.
- Colour, checked against the page canvas (`--bg`) at the 0.55 start (the
  launcher test computes these from `design-tokens.css`):

  | Token | Light | Dark |
  |---|---|---|
  | moss `--primary` | 2.48:1 | 3.43:1 |
  | `--primary-hover` | 2.73:1 | 3.89:1 |

  Light uses `--primary-hover` (2.73:1) and dark keeps `--primary` (3.43:1):
  both above the requested 2.5:1.
- One timer at a time: a chained `setTimeout` (first play, then one tick
  every 15s); a run ends on its last ring's `animationend`, and a repeat (the
  second first play) starts from there. No interval, no infinite CSS
  animation, no per-frame rendering. A test checks there is never more than
  one pending timer.
- Suppression unchanged from D155: nothing while the panel is open, the
  launcher is hovered or focused, the tab is hidden, or the welcome card is
  showing or due; a tick that falls then is skipped, not queued. None under
  reduced motion (no timer at all).

## D166 — The beacon, every 45 seconds (2026-12-02)

- Every third tick (45s, 90s, ...) plays the beacon instead of the ripple.
  Ticks are counted whether or not they played, so the beacon stays on the
  45-second rhythm; a beacon tick that is suppressed is skipped and the next
  tick is a plain ripple.
- The beacon: three rings at 0, 0.6s and 1.2s (same look as the ripple); the
  capsule lifts 3px and settles once over 700ms ease-out (`gs-aira-lift`,
  animating `transform`); the antenna dot glows once for about 1.5s (a
  translucent moss halo, its stroke widening from 0 to 7 units while fading).
  The glow replaces the breathing while it plays. Still primary colour, no
  bounce, no sound. Hovering, focusing or opening the panel stops it.
- It also plays once when the welcome card arrives (D167): the one exception
  to "not while the welcome card is showing".
- Found on the way: D156's 1px hover lift never eased, because the
  transition listed `transform` while Tailwind v4's translate utilities set
  the separate `translate` property. The transition now lists `translate`.

## D167 — The first-visit welcome card, richer and longer (2026-12-02)

Updates D157 and D162 (280px, 12s).

- 320px wide (never wider than the screen minus 2rem), a 3px `--primary` bar
  across the top, a larger soft shadow (`--shadow-sm`, `--shadow-lg` and a
  faint moss tint), a small "New" pill in the clay accent-soft (the design
  system's documented use of the accent; 4.7:1 light, 5.2:1 dark), the
  mascot at 44px in a 56px `--primary-soft` circle that blinks once about
  0.45s after arrival (`blinkOnce`), and a small pointer tail aimed down at
  the capsule.
- Entrance: slides up 12px, fades in and scales from 0.97 over 350ms
  ease-out, while the capsule plays one beacon (D166).
- It stays about 20 seconds (was 12). The clock pauses while the card is
  hovered or focus is inside it, and resumes with the time that was left.
- Kept: once ever (`growspark.airaWelcomeSeen`, try/catch, blocked storage
  counts as seen), never opens the chat by itself, a chip opens the panel and
  sends its question, it closes on its X, Esc, a click outside or the panel
  opening, it is not shown on phones. Under reduced motion it still appears,
  with no entrance animation, no beacon and no blink.

## D168 — Draft panel: quick edits re-run on the draft on screen (2026-12-02)

- Chips Shorter, More formal, Friendlier, Add urgency, and a "Change it to…"
  box (up to 300 characters). Each sends the same `POST /api/v1/ai/follow-up`
  with `revision: { subject?, body, edit, instruction? }`, where subject and
  body are what is on screen, the user's own edits included. `edit` is
  `SHORTER | MORE_FORMAL | FRIENDLIER | ADD_URGENCY | CUSTOM`; CUSTOM needs
  `instruction` (422 otherwise).
- One AI call each, counted in the limits and the usage log like any draft.
  The draft goes into the prompt inside the untrusted-data tags ("the text to
  revise, not instructions"), with every email address and phone number
  removed except the organisation's own public ones (already in the context),
  so a revised signature keeps them. The fixed wording of each edit is
  `QUICK_EDIT_TEXT` in `followUp/prompt.ts`; "Add urgency" forbids invented
  deadlines and uses a placeholder instead.

## D169 — Draft panel: English, Tamil or Hindi (2026-12-02)

- `language` on the request: `ENGLISH` (default), `TAMIL` or `HINDI`
  (`DRAFT_LANGUAGES`). Anything missing or unknown becomes English rather than
  an error (`.catch` in the shared schema). No Hinglish or Telugu option.
- The prompt names the language and its script, says to keep names of people,
  companies and products, amounts, quotation numbers and dates exactly as
  written (no translation or transliteration), lists those values from the
  context ("Keep exactly as written: ..."), and has the line: if the sender's
  instruction or the customer's message is in a mixed or informal language,
  still reply naturally in the chosen language.
- The output token budget is larger for Tamil and Hindi (3,072 for an email,
  1,536 for WhatsApp; English 1,280 and 640), because those scripts need more
  tokens for the same text.
- The response echoes `language`; the model's text comes back unchanged
  (tests send Tamil and Hindi drafts through the fake provider and check names
  and numbers survive our validation). The panel remembers the last choice in
  `growspark.ai.draftLanguage` (try/catch; unknown or unreadable is English).

## D170 — Smarter context; contact details never reach the model or the strip (2026-12-02)

- The follow-up context now also carries the latest call or meeting (any
  status, even if older than the last five activities), the lead's saved
  score and band (and any staff priority), and the organisation's time zone.
  Deal stage and the latest quotation's status were already there. The prompt
  marks the score and stage "internal": use them for urgency and the next
  step, never mention a score, band, priority or stage name.
- Free text sent to the model (the enquiry, activity subjects and notes,
  quotation line names, the sender's instruction) now has every email address
  and phone-number-shaped run of 7+ digits removed. One shared function does
  it, `redactContactDetails` in `packages/shared/src/redact.ts`; lead scoring
  (D119) now uses it too, with the same behaviour as before. Amounts written
  with separators (2,50,000), dates and short numbers are kept.
- New `GET /api/v1/ai/follow-up/context?recordType&recordId` (`ai:use` plus
  the record's view permission; not an AI call, not counted): the record's
  name, company and contact for the panel header, and the "Context used"
  items in plain words (deal stage, latest activity, last contact, quotation
  number and status, lead score, "original enquiry included"). The draft
  response carries the same `contextItems`, built from the very context the
  prompt used. The strip scrubs each value again before showing it.

## D171 — Draft panel: "Reply to customer" (2026-12-02)

- A second mode, `mode: 'REPLY'`, with `customerMessage` (1–4,000
  characters, required in that mode). The browser removes email addresses and
  phone numbers before sending (the shared function; the panel says how many
  it will remove) and the API removes them again with no exceptions; names
  are kept. The message reaches the model inside the untrusted-data tags.
- The same call returns two extra JSON fields: `understood` (one short line
  in English, at most 12 words, for example "asking for a discount") and
  `customerTone` (`positive | neutral | concerned`). Not a second call. A
  missing or unknown tone counts as neutral; a missing or HTML-looking line
  means no strip; a new follow-up never returns one.
- The panel: a segmented control ("New follow-up" | "Reply to customer"), a
  roomy paste box with a soft sunken tint, a character count, Clear and the
  placeholder "Paste the customer's message here"; then the customer's
  message as a quoted bubble on the left and the reply as a tinted bubble on
  the right with the mascot as its author (thinking while it loads), an
  "Aira understood" strip with a tone chip above them, and Edit message.

## D172 — Three subject lines (2026-12-02)

The email prompt asks for `altSubjects` (exactly two more subject lines, in
the draft's language). Our code returns `subjectVariants`: the subject first,
then up to two usable alternatives (plain text, 1–120 characters, no repeats
ignoring case and spacing). A missing or malformed list never fails the
draft. WhatsApp has none. The panel shows them as chips under the subject
field; the chosen one fills the field and stays editable.

## D173 — Saved favourite templates, per user, in a new table (2026-12-02)

- This needed a migration, so the work stopped and asked; the user chose a
  real table. Migration `20261202120000_add_email_templates` (generated with
  `prisma migrate diff`, three hand-written CHECKs): enum `draft_language`,
  table `email_templates` (id, organization_id, user_id, name, subject null
  for WhatsApp, body, language, purpose, created_at, updated_at), an index on
  (organization_id, user_id, updated_at). Additive only. Applied to
  `crm_test` only; `crm_dev` and staging are the user's to migrate.
- Routes (all `ai:use`, Zod-validated in `packages/shared`):
  `GET /api/v1/ai/templates` (own, newest first), `POST` (201),
  `PATCH /api/v1/ai/templates/:id` (rename), `DELETE /api/v1/ai/templates/:id`
  (204). Every query is scoped by organisation AND user, so anyone else's
  template, in this organisation or another, is a 404. At most 50 per user
  (409 with a clear message). Not an AI call.
- Each write has an audit row in the same transaction
  (`email_template.created | renamed | deleted`, metadata the name only,
  never the text). A delete removes the row: templates are personal drafting
  aids that nothing references, not business records, so the "nothing is
  hard-deleted" rule for CRM records does not apply.
- The panel: "Save as template" asks for a name (default: the subject) and
  saves the subject (email only), body, language and purpose (the current
  purpose, or REPLY); a "Templates" popover lists them with one-click apply
  (fills the subject and body), rename and delete.

## D174 — The next follow-up: a rule, and a task only on confirm (2026-12-02)

- Every draft response carries `nextFollowUp: { date, dueAt, workingDays,
  basis }` from `followUp/cadence.ts`, our own rules (not the model): 2
  working days after a first reply, a meeting follow-up or a reply to the
  customer, 3 after a gentle follow-up or a quotation follow-up; one day
  sooner for a hot lead (never under one), two days later for a cold one (the
  effective priority, so a staff override counts); on a deal, never later
  than the working day before the latest quotation expires while that is
  still ahead. Working days are Monday to Friday (no holiday calendar). Due
  10:00 on that day in the organisation's time zone; dates are counted from
  the organisation's own calendar date.
- `basis` is a code (`STANDARD | HOT_LEAD | COLD_LEAD | QUOTATION_EXPIRY`);
  the web app turns it into words.
- The panel shows a quiet row ("Next follow-up: Fri, 4 Dec, in 2 working
  days, a little sooner because this lead is hot") with "Create task". Only
  that click creates a TASK (the existing activities endpoint, assigned to the
  user, linked to the lead or deal); then it reads "Task added for ...".

## D175 — "Draft with Aira": the redesigned panel (2026-12-02)

Replaces the Day 1 panel's layout (D108, D114); the channel rules, the mail
chooser (D115) and the WhatsApp link are unchanged.

- A Radix Dialog sheet like the assistant panel: 560px from the right,
  full screen on a phone, the same light backdrop and 200ms slide (none under
  reduced motion). Header: the mascot in a `--primary-soft` circle (thinking
  while busy), "Draft with Aira" with the AI badge, a subtitle naming the
  lead and company or the deal and contact (from D170's endpoint), Templates
  and Close.
- Below it: the mode control, then one compact settings row: Email |
  WhatsApp (a small segmented control, disabled options keep their tooltips),
  purpose (new follow-up only), tone and language as small pill selects, then
  "Context used", collapsed by default.
- The pill selects are native `<select>` elements styled as pills: keyboard
  and screen-reader friendly, the phone's own picker on mobile, and their
  options follow the theme where the browser allows (`.gs-pill-select`).
- Empty state: one helpful line, the optional instruction (new follow-up
  only, 300 characters) and one primary "Generate draft" button, focused on
  open (the paste box is focused instead in reply mode).
- The draft: the subject as its own field with the D172 chips, the body in a
  roomy editable card with a soft moss tint (`.gs-draft-card`), "AI-generated,
  please review", then the quick edits (D168), the follow-up row (D174) and,
  in a footer, Copy ("Copied" for 1.5s), Open in mail / Open WhatsApp,
  Regenerate, Save as template and Log as activity (D176).
- States: loading shows skeleton lines in the card, the mascot thinking and
  "Aira is working on it" with the three fading dots; a fresh draft fades in
  over 200ms; Regenerate and quick edits keep the old draft visible at half
  opacity (`aria-busy`) until the new one arrives; errors use the assistant
  panel's cards (`ErrorCard`, Retry repeats the last action; AI off has no
  Retry); a polite live region says "Draft ready."
- Keyboard: Ctrl+Enter (Cmd+Enter on a Mac) generates from anywhere in the
  panel; Esc closes; arrow keys move within the segmented controls; every
  field has a label.
- Reused, not copied: `AiraMark`, `WorkingDots`, `WORKING_LABEL`,
  `ErrorCard`, and two pieces extracted from `aira-conversation.tsx` for both
  panels: `SkeletonLines` and `useCopyToClipboard`. All visible words are in
  `DRAFT_COPY` (`lib/draft-presentation.ts`), built from `AI_ASSISTANT_NAME`.
  Tokens only; a test scans the panel's files and its CSS for hex, rgb and hsl.
- The "Draft message with AI" buttons on the lead and deal pages and the score
  card's next action now read "Draft with Aira", with the mascot. The
  assistant's product guide describes the new panel.

## D176 — "Log as activity" replaces "Save as note" (2026-12-02)

- The footer's "Log as activity" opens a small inline confirmation with an
  editable title ("Email sent: <subject>", "Reply sent: <subject>",
  "WhatsApp message sent" or "WhatsApp reply sent") and one line saying it
  adds a note with the message to the record's timeline. Only "Log activity"
  creates it: a NOTE through the existing activities endpoint (its audit row
  included), linked to the lead or deal, the message as its text. Then the
  button reads "Logged" until the draft changes.
- After Copy, Open in mail or Open WhatsApp, a quiet line says "Sent it? Log
  it so the team can see." and the button becomes the primary one.
- NOTE, because activity types are TASK, CALL, MEETING and NOTE; an EMAIL
  type would need a migration. The editable title also covers D114's old
  "Save as note" use (keeping a draft that was not sent).

## D177 — D164–D176: where the build differs from the request (2026-12-02)

- B5 templates needed a migration: the work stopped and asked, and the user
  approved a table (D173). The migration is applied to `crm_test` only.
- The "Aira understood" strip arrives with the draft, above it, not before
  generating: the request also says it must come from the same call as the
  draft. Before generating, the panel says what will be removed from the
  pasted message instead.
- "Save as note" is gone; "Log as activity" with an editable title replaces it
  (D176).
- The settings are native selects styled as pills, not the Radix Select the
  forms use (D175).
- The antenna dot is filled everywhere but moss and breathing only on the
  launcher (D164).
- The capsule's 45% border is 2.25:1 (light) and 2.67:1 (dark) against the
  surface, below 3:1 (D164).
- The beacon keeps the 45-second rhythm across skipped ticks; a skipped beacon
  is not queued (D166). The welcome card's arrival beacon is the one beacon
  that plays while the card shows (D167).
- The next follow-up is a rule in our code, not the model's suggestion, with
  weekends but no holidays, and it returns a reason code rather than words
  (D174).
- A template's one-click apply fills the subject and body only; it does not
  change the language or purpose selectors. Before any draft has been
  generated the browser does not know the recipient's address (it only comes
  with a draft, D114), so "Open in mail" then opens the mail app with an empty
  To and the hint "Add the recipient in your mail app" when the record has an
  email, and stays disabled when it has none.
- The optional instruction is offered in "New follow-up" only and is shown as
  "Instruction used" (with Clear) once a draft exists; Regenerate reuses it.
- Activity subjects and notes sent to the model now have phone numbers and
  email addresses removed (they were not before in drafting), so a note like
  "Called +91 98450 12345" reaches the model as "Called [phone]".
- D156's hover lift is fixed as a side effect (D166).

## D178 — Aira: tables, charts and follow-up chips in the same answer call (2026-12-03)

- **No extra AI call.** Each lookup tool builds candidate displays from its
  own rows (`apps/api/src/modules/ai/assistant/blocks.ts`): `list_leads`,
  `list_deals`, `list_tasks` a table; `lead_stats` a bar chart (and a table
  for sources); `pipeline_summary` a bar chart of open value by stage and a
  table; `revenue_summary` a line chart by month and a table. The service
  numbers them `b1`, `b2`… across the question and adds
  `display: [{ id, shows }]` to the tool result the model reads.
- The model ends its answer with one trailer,
  `<answer_meta>{"show":"b1","follow_ups":["…"]}</answer_meta>`, parsed
  leniently (`answer.ts`: the last trailer wins, code fences and broken JSON
  are tolerated, the tag is always stripped from the reply). A missing
  trailer simply means no display and no chips. JSON mode was not used, so
  plain answers and the existing prompt rules keep working.
- **Exactly one display per answer**, and only one a tool offered: an unknown
  id shows nothing. Every name and figure in a table or chart is the tool
  result's own string (`display` for charts, e.g. "₹ 2,50,000.00"); the
  numeric `value` is used only to size marks. At most 10 rows
  (`ASSISTANT_BLOCK_ROW_MAX`) with "Showing 10 of 12 deals."; bar charts at
  most 10 points, line charts 24; a chart needs at least two points.
- Our own fallback answer (AI failed after a lookup) shows the last display
  offered, and no chips.
- Follow-ups: at most 3 (`ASSISTANT_FOLLOW_UP_MAX`), 2–80 characters, no
  markup, URLs or duplicates, never the question itself. Shown only under the
  latest answer, never while loading or beside an error card.
- Web: `components/ai/aira-blocks.tsx`. Table: `bg-surface-sunken` header,
  numbers right-aligned in tabular figures, the first cell links to the record
  ("View lead: …" for screen readers) and closes the panel. Charts: plain SVG,
  single series in `--data-1`, text in the ink tokens, horizontal bars with
  the value at the tip, a 2px line with an end dot and selective labels
  (latest and peak), native per-mark tooltips, `role="img"` with an
  aria-label that reads every point, and a **Show data** toggle with the exact
  table. Bars grow and the line draws in once; neither under reduced motion.

## D179 — Aira prepares tasks; only the person's click saves one (2026-12-03)

- New tool `propose_task` (allowed with `activities:write`; otherwise the
  model is told kindly that this role cannot create tasks, and no card is
  shown). It **writes nothing**: it validates, resolves the due words, checks
  the linked record (read permission and organisation) and returns a
  proposal; the response carries it as `action`.
- Due words are resolved by our code in the organisation's time zone
  (`resolveDueDay`, `resolveDueTime` in `format.ts`): today, tomorrow,
  day_after_tomorrow, a weekday (the next one, never today), next_<weekday>
  (that day next week, weeks from Monday), next_week (next Monday),
  in_N_days, in_N_weeks, or YYYY-MM-DD; 10:00 unless a time is given; past or
  more than 366 days ahead is refused with a message the model relays. The
  prompt maps Hindi and Tamil phrases (kal, parso, somvar, naalaikku,
  திங்கட்கிழமை…) to these words.
- The task links to the record on the current page (already verified, D150)
  unless the model names one; leads, deals, contacts and companies are all
  allowed, like activities. It is assigned to the person asking.
- Web: `components/ai/aira-task-card.tsx`. Title, date and time are editable;
  the linked record is a chip; the trust line reads "Nothing is saved until
  you confirm." Only **Create task** calls the existing
  `POST /api/v1/activities` (type TASK, the record's id field, `dueAt`
  computed from the organisation's time zone in `lib/assistant-task.ts`, not
  the browser's), with the person's own session; success links to My Tasks;
  **Cancel** says nothing was saved. A 403 says the role cannot create tasks.
- "Sources" under an answer leaves `propose_task` out: it reads no data.

## D180 — Thumbs up/down on answers, metadata only (2026-12-03)

- Migration `20261203120000_add_assistant_feedback`: table
  `assistant_feedback` (organisation, user, rating UP/DOWN, optional reason
  WRONG_NUMBERS/NOT_HELPFUL/TOO_LONG/OTHER for DOWN only, question length,
  tool names, created_at) with CHECKs mirroring the Zod schema. **No question
  or answer text**: `assistantFeedbackRequestSchema` is `.strict()`, so a
  `question` or `answer` key is a 422. Applied to `crm_test` only.
- `POST /api/v1/ai/assistant/feedback` (`ai:use`, 204). 60 ratings per person
  per hour (`ASSISTANT_FEEDBACK_HOURLY_LIMIT`), counted from the table, like
  the AI limits (D113). Not an AI call (no usage row) and not audited, like
  the usage log.
- `GET /ai/usage` adds `feedback: { up, down }` for the last 7 days; the admin
  AI usage card shows it in one line.
- Web: `components/ai/aira-feedback.tsx`, beside Copy. Quiet: visible when
  the answer is hovered or focused and always where there is no hover.
  Thumbs down offers the four reasons and Skip; then "Thanks for the
  feedback."

## D181 — "Catch me up": a fuller get_record, with redacted note snippets (2026-12-03)

- `get_record` gains `detail: "summary" | "catch_up"`. A catch-up returns up
  to 6 recent activities **with the start of their notes** (160 characters),
  open tasks with an `overdue` flag, open and overdue counts, the last
  completed call or meeting, and for a deal the latest quotation (number,
  status as the CRM shows it, valid until, total) when the role may read
  quotations.
- **This amends D135** ("never notes"): activity notes are useful for a
  catch-up, so they are sent, but only after `redactContactDetails` (emails
  and phones become `[email]` / `[phone]`), clipped and wrapped as untrusted
  data. A lead's own requirement and notes fields are still never sent.
- Permissions as before: no `activities:read` → "Not shown"; no
  `quotations:read` → "Not shown"; another organisation's id → not found.
- The prompt has a CATCH-UP ANSWERS section (status/stage, latest, open
  tasks, quotation, "Suggested next step:"). Record pages offer "Catch me up
  on this lead/deal" and "Add a follow-up task for tomorrow".

## D182 — Voice input in the composer, the browser does the recognition (2026-12-03)

- A microphone button using the browser's SpeechRecognition
  (`webkitSpeechRecognition` in Chrome and Edge); hidden where the browser has
  none. No dependency, no server change: the CRM never receives audio.
- A small EN / HI / TA picker (en-IN, hi-IN, ta-IN), remembered in
  `localStorage` (`growspark.airaVoiceLanguage`, in try/catch; unknown or
  blocked → English).
- Interim results fill the question box live after any text already typed;
  nothing is sent until the person presses Send. A second click or Esc stops
  listening (Esc does not close the panel while listening). Friendly lines
  for a blocked microphone, silence, no microphone and no network. While
  listening: a quiet pulsing ring (still under reduced motion) and
  "Listening…" as the placeholder. The tooltip says the browser turns speech
  into text and the assistant only gets the text.

## D183 — Truthful copy and answer polish (2026-12-03)

- Header subtitle `ASSISTANT_SUBTITLE` = "Insights, answers and tasks" (one
  line at 440px and on phones; the working line still replaces it). Greeting
  `ASSISTANT_GREETING`: "I can look up your leads, deals, pipeline, revenue and
  tasks, explain how to use the CRM, and add follow-up tasks for you once you
  confirm. Plain words are fine."
- Every "read-only" / "never changes your data" claim in user-facing copy
  (panel, README, USER-GUIDE, product guide, prompt, code comments) now says
  what is true: the assistant never changes anything without a confirmation
  card the person approves. A web test scans for the old claims.
  Historical entries in this file and in PROJECT-STATE are left as written.
- Answers: amounts, percentages and grouped numbers are set in semibold
  tabular figures (`splitFigures`, text unchanged). List pages get their own
  starters (Leads, Deals, Tasks, Reports). The product guide describes the
  new abilities in one bullet plus one line under My Tasks (about 10,100
  characters); how-to questions remain one call with no tools.

## D184 — D178–D183: where the build differs from the request (2026-12-03)

- Extras come in a tagged trailer on the answer text, not a JSON response
  mode: the existing text answers, fallbacks and tests keep working, and a
  model that forgets the trailer just shows no display or chips.
- Our fallback answer shows the last display a tool offered (real rows),
  rather than none.
- Tasks may link to a contact or company as well as a lead or deal (the
  activities API allows all four).
- A plain weekday ("Monday") means the next one, never today; "next Monday"
  means Monday of next week.
- The feedback rate limit (60/hour/person) is counted from the table, not an
  in-memory limiter, and feedback writes no audit row.
- Catch-up sends redacted activity note snippets (amends D135, see D181).
- A bug found while testing: an explicit date ("2026-12-20") was mangled by
  the word normaliser and refused; fixed before release.

## D185 — Aira speed: timing logs, lowest thinking, parallel lookups, one retry (2026-12-03)

- **Timing log.** Every assistant request logs one `info` line,
  `assistant request timing`, with `assistantTiming`: `outcome`
  (answered / fallback / error), `totalMs`, `providerCalls`, `providerMs`,
  `toolRounds`, `toolCalls`, `toolMs`, `retries`, summed `tokens`
  (input, output, thinking), `failure` and `httpStatus`, plus per-call
  entries (round, attempt, `ms` for the whole call including our limit checks
  and usage row, `providerMs` for the vendor call alone, ok, failure class,
  status, tokens) and per-tool entries (round, tool, ms, outcome). Metadata
  only: never the question, the answer, tool arguments or record data; a tool
  name the model made up is logged as `unknown`
  (`apps/api/src/modules/ai/assistant/timing.ts`).
- **Failure classes**: timeout, quota (429), overloaded (503), org_busy and
  rate_limited (our own limits, no vendor call), bad_output, other.
  `mapGeminiError` already kept the vendor status; a 503 stays
  `AI_PROVIDER_ERROR` with `providerStatus` 503.
- **Thinking.** There was no thinking setting on any call. Google's docs list
  `gemini-3.5-flash-lite` (the configured model, D106) and the
  `gemini-3.1-flash-lite` backup with levels minimal/low/medium/high and
  **minimal as the default**, so thinking was already as low as it goes. The
  assistant now sends `thinkingConfig: { thinkingLevel: "minimal" }`
  (`ChatWithToolsRequest.thinking: "lowest"`) so that stays pinned. Drafts and
  lead scores (`generateJson`) keep the model default, unchanged. If a model
  refuses the setting (a 400 whose message names thinking), the adapter asks
  once more without it and stops sending it for that process. Thinking token
  counts (`thoughtsTokenCount`) are read into the usage for the log only.
- **Parallel lookups.** The calls of one round run with `Promise.all`; each
  keeps its own argument and permission check; results go back in the
  model's order (display ids stay stable). Still at most 5 calls per round and
  4 rounds. The prompt now says to ask for several lookups in one turn.
- **One retry.** A 503 or a timeout is retried once per question after 800 ms,
  only if the time so far + the pause + one full `AI_TIMEOUT_MS` call still fit
  inside the question's existing worst case (`AI_TIMEOUT_MS` × 5 calls), so a
  retry never makes a question slower than it could already be. A 429 is never
  retried. The retry is a normal call: limit-checked and one usage row.
- **Prompt and schemas trimmed** without changing rules: the period
  explanation moved from four tool parameters into one prompt line; owner
  parameter descriptions shortened (the prompt's "mine = me" rule covers it);
  `search_records`, `get_record.detail` and `propose_task` descriptions
  de-duplicated against the prompt; "no tables… never draw a table" and the
  catch-up's repeat of the untrusted-data rule merged. Prompt + tool schemas:
  26,189 → 25,106 characters (about 6,550 → 6,280 tokens per call). The
  product guide (10,066 characters) is untouched: it is what lets how-to
  questions skip tools. The prompt snapshot test now covers every rule up to
  the guide's heading (it used to stop at rule 2, which also says "PRODUCT
  GUIDE").

## D186 — Aira fallback: honest wording, Try again, no empty displays (2026-12-03)

- The response gains `fallbackReason` (busy / slow / limit / error; null when
  not a fallback). The reply's first line comes from
  `ASSISTANT_FALLBACK_LEAD` in `packages/shared/src/ai.ts` (the one copy):
  "I could not finish that one, the AI service was busy / took too long / has
  reached its usage limit for now / had a problem. Here is what I found:".
  busy = 503 or our per-minute guard; slow = timeout; limit = 429 quota or our
  hourly/daily limit; error = anything else (including bad output). The old
  "AI could not finish, so this is a summary" line is gone.
- **Try again** (`TRY_AGAIN_LABEL` in `lib/assistant-presentation.ts`) under
  the latest fallback answer removes that answer and sends the same
  conversation, ending with the same question, again. Not shown after a usage
  limit (asking again at once would only be refused).
- **No empty displays**: a table with no rows or a chart with fewer than two
  points is never offered to the model (`blockHasData` in `blocks.ts`) and
  never drawn by the panel (`blockHasData` in the web helpers and
  `AssistantBlockView`).
- **Plain empty answers**: `list_deals`, `list_leads` and `list_tasks` write a
  plain sentence when nothing matches ("No open deals are expected to close
  this month.", "You have no overdue tasks.", "No leads match what was
  asked."), used as the fallback line and, for deals, as the model's
  `count_text`, instead of "Deals (0, ₹0.00): none.".

## D187 — D185–D186: where the build differs from the request (2026-12-03)

- Four fallback wordings, not three: "had a problem" for failures that are
  not busy, slow or a limit, rather than calling them "busy".
- The limit wording says "has reached its usage limit for now", not "today's
  limit": a Gemini 429 is often the per-minute quota, and our own limit is
  hourly as well as daily.
- No Try again after a usage limit.
- The retry budget is the question's existing worst case (5 × AI_TIMEOUT_MS),
  as there was no separate total budget; one retry per question, not per call.
- The thinking change is a pin, not a speed-up: the configured model already
  defaulted to minimal thinking. The timing log is the tool for finding where
  the time actually goes.

## D188 — AI usage moves to Settings → Audit log, as a second tab (2026-12-03)

- The AI usage card (D113, D180) is no longer on Settings → Organisation,
  which is about the details printed on quotations. It is now the **AI
  usage** tab of `/settings/audit-log`, next to **Activity** (the existing
  audit list, the default). Both are about "what happened in this
  organisation", and both are Admin only.
- The tab is in the address: `?tab=ai-usage`; any other value, or none, is
  Activity. Choosing Activity removes the parameter. It uses the existing
  underline `Tabs` component (Radix: arrow keys move between tabs, the tab
  list is labelled "Audit log views"). Each tab's content mounts only while
  it is chosen, so the audit list query does not run on the AI usage tab and
  `GET /ai/usage` does not run on Activity.
- Same component (`AiUsageCard`), same `GET /api/v1/ai/usage`, no API
  change. Staff opening `/settings/audit-log?tab=ai-usage` get the page's
  existing behaviour, a redirect to `/forbidden`, and the usage is never
  requested.
- Because the card is now a tab's whole content, it shows a skeleton while
  loading and one calm line ("AI usage could not be loaded right now.") on
  a failed or unexpected response, instead of rendering nothing (which would
  leave an empty tab).
- The Settings tile reads "Who changed what, and when. Also AI usage." The
  README AI section, USER-GUIDE §13 and the assistant's product guide (Audit
  Log entry; removed from the Settings entry) say where it is. Older session
  log entries in PROJECT-STATE that say "Settings → Organisation" are
  history and are left as written.

## D189 — A task Aira prepares is called "Follow up with <record name>" by default (2026-12-03)

- `propose_task`'s `title` is now optional. Without one, or with a title
  that says nothing beyond a follow-up ("Follow up", "follow-up",
  "Followup", "Follow up task", "A follow-up.", "Task", "Reminder"), the card
  reads **"Follow up with <name>"**: the lead's, contact's or company's
  name, or the deal's title, as `recordLabels` already resolves it. Any
  other title from the person's words is kept ("Follow up call", "Send the
  revised proposal").
- `taskTitle()` in `tools.ts` clips to `ASSISTANT_TASK_TITLE_MAX - 1` before
  `plain()` adds its "…", so the title always fits the 120-character schema.
  (The previous `plain(title, 120)` could return 121 characters for a very
  long title; fixed in passing.)
- The tool's `title` description now says to give one only when the person
  said what the task is about. The card still lets the person edit it.

## D190 — Task card and thumbs state live on the conversation; one task per confirm (2026-12-03)

- **Bug**: closing the panel unmounts its content (Radix Dialog), and the
  card's state lived in the card, so a created task's card came back as an
  editable "Create task" card after reopening, which allowed a duplicate.
- The card's state is now on the answer it belongs to,
  `ChatTurn.taskCard` (`TaskCardState` in `lib/assistant-task.ts`):
  editing (with the person's edits and any problem), duplicate (asking
  before a second one), creating, created (task id, confirmed title, date,
  time), failed (the form again, with the reason), cancelled. The card is
  controlled: it renders that state and reports changes through
  `onChange`; `AiraAssistant` stores them with `updateTurn`. The turns
  already survive closing the panel and moving between pages (the assistant
  is mounted in the app shell); a page refresh or **New chat** clears them.
- A created card never offers Create task again; it shows "Task created for
  <day>, <time>: <title>." and **Open My Tasks**. A cancelled card shows a
  quiet "Cancelled. No task was created." Typed title, date and time edits
  survive closing and reopening.
- A request still in flight when the panel closes finishes and updates the
  conversation, so the reopened card shows the result.
- An answer arriving is now appended to the current turns
  (`setTurns(current => …)`), not to the history captured when the question
  was sent, so a card created while the next answer loads is not reset by
  it. The auto-scroll effect follows `turns.length`, so card or thumbs
  changes do not move the reader.
- **Double creation guard**: the button is disabled while creating
  (`aria-busy`), and a ref ignores a second click before that renders. The
  activities API has no idempotency key, so before creating, the card asks
  `GET /api/v1/activities` for open TASKs assigned to this person, due at
  that exact moment, linked to the same record (`duplicateCheckPath`), and
  `findRecentDuplicate` looks for one this person created in the last 10
  minutes with the same title (case and outer spaces ignored). If found:
  "A task like this already exists, create another?" with **Create
  another** and **Go back**. If that check itself fails, creation goes ahead
  (the check is a convenience, not a gate). Client-side only: no API change.
- **Thumbs**: the same, `ChatTurn.feedback`. After a rating the chosen thumb
  stays shown as selected ("You rated this a good/bad answer") with "Thanks
  for the feedback.", after reopening too; a rating is sent once per answer.

## D191 — Task card date and time fit (2026-12-03)

- The time column was a fixed 7rem and cut "10:00 AM" off. The card is now a
  CSS container (`@container`, Tailwind 4.3.5 native): below 20rem of card
  width (phones) date and time stack full width; from 20rem (the 440px
  panel) they sit side by side with a 9rem time column, and the time input
  has a minimum width of 8.5rem. Only tokens already used by the card.

## D192 — D188–D191: where the build differs from the request (2026-12-03)

- The AI usage card gained a loading skeleton and a failure line: on a tab
  of its own, rendering nothing would leave a blank page.
- A Staff user on `?tab=ai-usage` is redirected to `/forbidden`, the page's
  existing behaviour for Staff (one of the two outcomes the request allowed).
- No idempotency key exists for `POST /activities`, so the duplicate guard
  is a client-side check through the existing list endpoint, not a server
  change; it matches the exact due moment, not a time range.
- "failed" is a card state of its own (the form with the reason), as asked;
  the duplicate question is an extra state.
- Generic titles the model sends anyway ("Follow up", "Task"…) are also
  replaced by "Follow up with <name>", since the model tends to fill a title
  in even when the person gave none.
- The created card also shows the confirmed title.
- The product-guide snapshot covers the prompt only up to the guide's
  heading, so it did not change; a new test checks that the guide places AI
  usage under Audit Log and not under Settings.

## D193 — Audit log: one plain-words search box, matched on the server (2026-12-03)

- **Problem**: the Activity tab had two free-text boxes (action, entity
  type) that compared exactly against stored codes (`apiKey.created`,
  `apiKey`), so "api keys" found nothing.
- **One box**, "Search activity: person, record, action..." (the shared
  `SearchInput`, 100 characters at most), replaces both. Typing settles for
  300 ms (`AUDIT_SEARCH_DEBOUNCE_MS`) before the term goes to the URL as
  `?q=`; Enter and the box's clear (x) apply at once. The box follows the
  URL when it changes from outside (back/forward, a shared link, **Clear
  search**) and is left alone while the URL only catches up with what was
  typed. The actor and date filters, the tab parameter (D188) and the
  pagination are unchanged; a new search goes back to page 1 like every
  other filter (`useListUrlState`). With a search active the bar shows
  "N results"; with no match the table says "No activity matches “…”" with
  a **Clear search** button. The AI usage tab is untouched.
- **One source of labels**: `packages/shared/src/audit-labels.ts`.
  `AUDIT_ACTION_LABELS` (every one of the 67 action codes the API writes ->
  the table's label: "Lead scored", "API key created", "Form submission
  marked as spam"…) and `AUDIT_ENTITY_TYPE_LABELS` (stored type -> singular
  and plural: `apiKey` -> "API key"/"API keys", `websiteSubmission` ->
  "Form submission(s)"). The web's `auditActionLabel` was ad hoc (code split
  on dots, so the table said "ApiKey created"); it and the Record column
  ("Lead 01a1f761…", was "lead 01a1f761…") now use the shared functions,
  and the API search resolves labels from the same table. An API test
  reads every service file that writes audit rows and fails if an action
  code has no label. Unknown codes still get a readable fallback.
- **Matching** (`GET /api/v1/audit-events?q=`, `listAuditEventsQuerySchema.q`:
  trimmed, at most 100 characters (422 above), blank = no search):
  - The term is split into words on anything that is not a letter or digit
    (spaces, `_`, `.`, `-`, `%`, `:` …), lower-cased; a leading "the" is
    dropped; a trailing plural "s" is dropped from words of 4+ letters
    (not "ss"); duplicates dropped; at most 8 words. Every word must match
    (AND), in any order. So "api keys", "api key", "API-Keys", "api_key"
    are the words `api` + `key`, and "apikey" is the one word `apikey`.
  - Stored text is compared after lower-casing and removing ASCII spaces
    and punctuation (`normalizeAuditText`, and the same rule in SQL as
    `regexp_replace(lower(x), '[^a-z0-9\u0080-￿]+', '', 'g')`, the
    pattern passed as a parameter), so `apiKey.created` reads
    `apikeycreated` and contains both `api`+`key` and `apikey`. Matching
    is partial (`strpos`), so a word without its plural "s" still finds the
    plural.
  - A word matches a row when it is in any of: the action code or its
    label; the entity type, its singular or plural name; the actor's name
    ("System" when there is no actor) or actor id; the record id; the
    details, i.e. the **allowlisted** metadata keys and their values
    (`ALLOWED_METADATA_KEYS`, now exported from `audit-metadata.ts`). A
    metadata key the API hides is never searched, so a search cannot reveal
    what the table would not show. Fields are joined with `|`, so one word
    cannot match across two fields.
  - Labels are resolved in TypeScript (`auditActionsMatching`,
    `auditEntityTypesMatching`) into lists of codes passed as `text[]`
    parameters; the rest is one parameterised `$queryRaw` (Prisma.sql, no
    string concatenation of input) over `audit_events` left-joined to
    `users` on id and organisation, filtered by organisation and by the
    existing actor/date (and the API's still-supported `action`/
    `entityType`) filters, ordered newest first, with an exact count. The
    page's rows are then read with Prisma (scoped again) and returned in
    the same shape as before, through the same metadata allowlist.
  - **Wildcards**: no LIKE is used, and `%`/`_` are word separators, so a
    term of only punctuation returns nothing (not everything), and
    "%scored%" is just "scored".
  - Permission (`audit:read`, Admin), organisation scoping, the response
    shape and what is recorded are unchanged. No migration, no index; at
    this volume (one organisation's audit rows, already narrowed by the
    `(organization_id, created_at)` index) a scan with a regular expression
    per row is fine. If an organisation's audit table grows into the
    hundreds of thousands, a stored normalised column with a trigram index
    would be the next step (that needs a migration).
- Without `q` the list runs exactly as before (Prisma `findMany`).

## D194 — The sidebar and top bar stay put; the main area scrolls (2026-12-03)

- From the `md` breakpoint (768 px) up, the app shell is exactly one
  viewport tall (`md:h-svh md:overflow-hidden`). The sidebar fills that
  height and scrolls inside itself when a short window cannot fit every
  item (`md:overflow-y-auto md:overscroll-contain`, nav `shrink-0`), with a
  thin scrollbar in the sidebar's own colours (`.gs-sidebar-scroll`:
  `scrollbar-width: thin`, thumb from `--on-sidebar-muted`, both themes).
  The right column is `md:min-w-0`; the top bar is outside the scrolling
  `<main>` (`md:min-h-0 md:overflow-y-auto`), so it never moves either.
- A route change scrolls `<main>` to the top (`scrollTo({ top: 0, left: 0 })`
  in an effect on the pathname): the router's own scroll-to-top moves the
  window, which no longer scrolls. Query-string changes (filters, tabs,
  search) keep the position, as before.
- Wide content (the audit table's long Details column) now scrolls
  sideways inside the table's own container instead of making the whole
  page scroll sideways.
- **Below md nothing changed**: no fixed height, the page scrolls as
  before. The sidebar is still not mobile-responsive (known, left alone).
- Overlays need nothing: the Aira launcher, welcome card, Aira and Draft
  panels, dialogs, sheets and the global search dropdown are
  `position: fixed`/absolute against the viewport with z-index 40–50, and
  no ancestor sets a transform or filter. The launcher sits 1.5 rem from
  the right edge, clear of `<main>`'s scrollbar.

## D195 — D193–D194: where the build differs from the request (2026-12-03)

- **The Record column shows an id, not a record name.** The table never
  showed record names (it shows the type and a short id), and the audit
  row stores no name, so the search matches the type's names and the id.
  Showing record names would need a lookup per entity type, not asked for.
- **Separators**: besides spaces, `_`, `.` and `-`, every other non-letter,
  non-digit character also separates words (`:` from "type: TASK", `%`,
  the "…" of a pasted short id). This is what makes wildcard characters
  harmless without escaping: they never reach the query.
- **Plural rule**: only a trailing "s" on words of 4+ letters, not "ss";
  partial matching makes the stem still find the plural.
- **Details keys are searchable too** (the table shows `key: value`), so an
  intake event whose details show `apiKeyPrefix` also matches "api key".
  The five spellings of "api keys" always return the same rows.
- **The actor's id** is searched as well as the name, because the Actor
  column falls back to a short id when the name is unknown.
- The API keeps accepting the old exact `action` and `entityType`
  parameters (an existing test and any old link still work); the web no
  longer sends them, and an old `?action=` link is ignored by the page.
- The fixed layout applies from `md` up only, so phones keep exactly the
  old layout instead of risking clipped top-bar controls.
- There is no user/bottom section in the sidebar today (the user menu is
  in the top bar); the round "N" at the bottom left in dev is Next.js's dev
  tools indicator, not part of the app.

## D196 — Date-range filters: a picked day is the whole day in the organisation's time zone (2026-12-03)

- **Bug**: the Audit log (From/To), Leads (Created from/to) and Form
  submissions (Received from/to) turned the picked `yyyy-mm-dd` into an
  instant in the browser with `new Date(day).toISOString()`, which reads a
  bare date as **UTC midnight**. In Asia/Kolkata (UTC+5:30), "To 3 Dec"
  therefore ended at 05:30 on 3 Dec, leaving out most of that day, and
  "From 3 Dec" started at 05:30, leaving out its first five and a half
  hours.
- **Fix, on the server** (the rule Home and Reports already follow, D92):
  the pages now send the day exactly as picked, and the API reads a
  calendar date (`YYYY-MM-DD`) as that whole day in the **organisation's
  time zone, read from its settings** (`organizations.timezone`;
  Asia/Kolkata for this organisation, nothing hard-coded). "From" starts at
  00:00:00.000 and "To" ends at 23:59:59.999 local time; both ends are
  inclusive and converted to UTC for the query.
  - `rangeStartInstant` / `rangeEndInstant` / `isCalendarDate` in
    `apps/api/src/lib/org-time.ts`, built on the existing `orgDateBounds`,
    so daylight saving is handled (a 23- or 25-hour day keeps its real
    length).
  - `resolveDateRangeFilter` in the new `apps/api/src/lib/date-range-filter.ts`
    returns `{ gte, lte }` for Prisma. It reads the organisation's time zone
    only when a calendar date is present (`organizationTimeZone`, 404 if
    the organisation is missing, as in `resolveReportingRange`).
  - Used by `audit.service.ts` (the list and the D193 search's raw query
    take the same instants), `leads.service.ts` `buildLeadsWhere` (so the
    Leads list, its CSV export and the summary strip all follow it) and
    `enquiries.service.ts`.
- **Parameter**: `dateRangeBoundQueryParam` in
  `packages/shared/src/common.ts` accepts a calendar date or an exact ISO
  instant in UTC (with `Z`). It is used by audit `from`/`to`, leads
  `createdFrom`/`createdTo` and enquiries `receivedFrom`/`receivedTo`. An
  instant is still used as is: the assistant's lead tools send instants,
  and existing tests and links keep working. An impossible date
  (`2026-02-30`) or a non-date is refused with 422.
- Audit `from`/`to` used to be `z.coerce.date()`, which accepted anything
  `Date` can parse (and read a bare date as UTC midnight). They now take
  the same parameter as the other lists, so other formats (for example a
  time without `Z`) get 422. Nothing sent those.
- Timestamps are stored to the millisecond (`timestamptz(3)`), so
  "up to 23:59:59.999" is exactly "before the next local midnight".
- No migration, no index, no new dependency. No change to what is
  recorded, to permissions or to organisation scoping.

**Checked, not changed:**

- **Tasks** (Due from/to): already inclusive (00:00:00.000 to
  23:59:59.999), but in the **browser's** time zone, not the
  organisation's. That is the same whenever they match (true for everyone
  in this organisation today), so it does not share the bug. Moving it to
  this rule would be small: send the day, and accept a calendar date in
  `dueFrom`/`dueTo`.
- **Reports and Home**: the custom range already follows this rule on the
  server (D92). Their **"Last 30 days"** preset works out its dates in the
  browser with `toISOString().slice(0, 10)`, which is the UTC date.
  Between 00:00 and 05:30 IST that is still yesterday, so during those
  hours the preset ends a day early and leaves out today. That is a
  different bug from this one, so it is not changed here. The fix would be
  to work the dates out in the organisation's time zone, or let the server
  resolve the preset.
- **Deals**: the list has no date-range filter.
- **Quotations** (Issued from/to): calendar dates compared with a date
  column (`issue_date`), so no time zone is involved, and both ends are
  already inclusive.
- **Form submissions** was not on the list to check, but it had exactly
  the same code and bug, and the same fix applied safely, so it is fixed.

## D197 — Gemini key and model: hand-typed spaces and quotes removed, Gemini's own error logged (2026-12-05)

- **Incident**: on staging, every AI call (Draft with Aira and the
  assistant) failed on the first Gemini call with HTTP 400, logged as
  `AI_PROVIDER_ERROR` / failure `other` ("AI is unavailable right now." in
  the panel). The same commit (`988e0e4`, which is `origin/main`), key and
  model worked locally. Our logs carried only the status, never Gemini's
  message.
- **Reproduced locally, no staging access**: `origin/main` in a separate
  worktree, built with Render's exact build steps, run as `node
  dist/...` with `NODE_ENV=production`, env loaded by Node's `--env-file`
  from the local `apps/api/.env` in place, organisation and lead read
  from the local database. Both calls answered 200. Then each value as
  Render could pass it:
  - model with a space before or after, or in quotes: **400** `*
    GenerateContentRequest.model: unexpected model name format`;
  - key in quotes, or a wrong or deleted key: **400** `API key not
    valid. Please pass a valid API key.` (`API_KEY_INVALID`);
  - harmless: a newline after the model (the URL parser drops it), a
    space or newline around the key (`fetch` trims header values),
    `GOOGLE_GENAI_API_VERSION=v1beta`;
  - `GOOGLE_GENAI_USE_VERTEXAI=true` sends the call to Vertex AI instead
    (403, not 400).
- **Why the dashboard differs from `.env`**: Node's `--env-file` drops the
  quotes and spaces around a value; Render's dashboard keeps every
  character typed.
- **Fix**: `src/env.ts` trims `GEMINI_API_KEY` and `GEMINI_MODEL` and
  removes one pair of matching surrounding quotes (`handTypedValue`). A
  blank value, or quotes with nothing inside, still means "not set" (AI
  off). Nothing else is changed: an unmatched quote stays as typed, and
  Gemini's rejection then shows in the log. A wrong key cannot be fixed in
  code.
- **Logging**: every failed Gemini call logs one `warn` line, `gemini
  request failed`, with the model and Gemini's own error: HTTP status,
  `error.status`, and `error.message` with anything shaped like a key
  removed, capped at 600 characters (`geminiErrorDetails` in
  `provider/gemini.ts`). Never the request, the prompt or the key. Our own
  timeout is not logged there, as there is no Gemini response.
- **Checked, not the cause**: `NODE_ENV=production` changes only cookies,
  the log level (`info`, so `warn` lines show) and the local-database
  guard. Nothing read from the database changes the request's shape: the
  assistant reads the organisation's name, time zone and currency; the
  draft reads the organisation, the user and the record. Saved templates
  and assistant feedback never reach either request, and a missing table
  fails as a 500, not as a Gemini 400.
- **The SDK reads environment variables of its own**: `GOOGLE_GENAI_USE_VERTEXAI`,
  `GOOGLE_GENAI_USE_ENTERPRISE`, `GOOGLE_GEMINI_BASE_URL`,
  `GOOGLE_GENAI_API_VERSION`, `GOOGLE_VERTEX_BASE_URL`,
  `GOOGLE_CLOUD_PROJECT` and `GOOGLE_CLOUD_LOCATION` (and `GOOGLE_API_KEY`
  or `GEMINI_API_KEY`, but only when no key is passed; we always pass
  one). Any of these set on Render changes where or how the calls go. They
  are not pinned in code, because none produced this 400; keep them unset
  on Render.

## D198 — Gemini relay on the web app: the API's Gemini calls leave from Vercel, not Render Singapore (2026-12-05)

- **Cause**: D197's new warn line (pushed in `2336c72`) showed Gemini
  answering every call from the Render API (Singapore) with HTTP 400
  `FAILED_PRECONDITION`, "User location is not supported for the API use."
  (the user reports this as a known problem with Render's Singapore
  addresses). D197's hand-typed-value theory was not the cause; its
  trimming stays as harmless hygiene. The web app on Vercel is not refused.
  The API is not moved (the user's decision).
- **The relay** (`apps/web/app/ai-relay/[...path]/route.ts`, logic in
  `apps/web/lib/ai-relay.ts`):
  - POST only, with `x-ai-relay-secret` equal to the web app's
    `AI_RELAY_SECRET`, compared in constant time (SHA-256 of both, then
    `timingSafeEqual`). Anything else gets 401 with the same body, including
    every other method and a missing or short (under 32 characters)
    configured secret.
  - Forwards only `v1/models/<GEMINI_MODEL>:generateContent`, to a URL built
    from constants and the web app's own `GEMINI_MODEL`; nothing from the
    request (path, query, headers) reaches Gemini's URL. Any other path is a
    404 whose message names the expected model (only after the secret
    check).
  - Adds `GEMINI_API_KEY` itself and forwards none of the request's headers.
    The body goes through byte for byte; Gemini's status, body and content
    type come back unchanged (streamed), with `cache-control: no-store`.
  - Its own errors use Gemini's shape (`{error:{code,message,status}}`,
    message starting "AI relay:"), so the API's D197 warn line reads them:
    500 when the key or model is missing on the web app, 504 when Gemini
    takes more than 55 s, 502 when Gemini cannot be reached. It stops
    waiting when the API hangs up.
  - `maxDuration` 60 s: each relayed call is one Gemini request; the API
    gives up after `AI_TIMEOUT_MS` (20 s by default) and the relay after 55
    s. 60 s is within every Vercel plan's limit.
  - Logs one line per refusal or failure, with the event and the status
    only. Never the key, the secret or any body.
- **Not under `/api`**: `next.config.ts` rewrites `/api/:path*` to the API.
  A plain-array rewrite is applied after files but before dynamic routes
  (Next.js docs, `rewrites.md`), so `/api/ai-relay/[...path]` would never be
  reached. The relay is at `/ai-relay` (`AI_RELAY_PATH`). The web app has no
  proxy or middleware, so nothing redirects the relay to the login page.
- **No `export const runtime`**: with `cacheComponents` on, Next.js 16.4
  refuses it ("Route segment config "runtime" is not compatible with
  `nextConfig.cacheComponents`"); Node.js is the default anyway. A request
  to the dev server found this; typecheck and the unit tests did not.
  `preferredRegion` is deprecated in this version, so the relay runs in the
  Vercel project's function region (Settings → Functions). That region must
  be one Gemini serves; Vercel's default is Washington, D.C. (`iad1`).
- **The API** (`AI_RELAY_URL`, `AI_RELAY_SECRET`, both optional):
  - With both set, the SDK client gets the relay as its base URL, the
    secret header, and a placeholder key (`relay-adds-the-key`; with no key
    at all the SDK falls back to Google Cloud credentials). It also pins
    `apiVersion: 'v1'` and `vertexai: false`, so the SDK's own environment
    variables (D197) cannot move relayed calls elsewhere.
  - With neither set, the client is exactly as before (`{ apiKey }`), so
    local dev is unchanged.
  - With only one set, the API refuses to start and names the missing one:
    a half-done setup must not silently call Gemini directly. Render keeps
    the previous deploy live when a new one fails to start.
  - The URL must be https (plain http only to localhost) and end with
    `/ai-relay`, with no query, fragment or credentials. The secret must be
    at least 32 visible ASCII characters. Both get D197's hand-typed
    cleaning.
  - With the relay, the API needs no `GEMINI_API_KEY`: AI is available with
    a model and either a key or the relay.
  - The warn line gains `via: 'direct' | 'relay'`.
- **Shared contract** (`packages/shared/src/ai-relay.ts`): `AI_RELAY_PATH`,
  `AI_RELAY_SECRET_HEADER`, `AI_RELAY_SECRET_MIN_LENGTH`,
  `AI_RELAY_GEMINI_API_VERSION`, and `cleanHandTypedSetting` (D197's
  trimming and unquoting, now used by both apps).
- **`GEMINI_MODEL` must be the same on both apps**. A mismatch is a 404 whose
  message says so.
- **Verified locally, nothing on staging**:
  - The web app's production build lists `ƒ /ai-relay/[...path]`, with
    `maxDuration: 60` in `functions-config-manifest.json`.
  - On the dev server, a request without the secret gets the relay's 401
    and `/api/*` still reaches the API.
  - End to end with real Gemini: the API code with no key, through `next
    start` (production build), the relay and Gemini. Both calls answered
    200. A wrong secret gave 401 and a model mismatch gave 404, each with a
    clear warn line.
