# Architecture

A personal wishlist: anyone can view it, guests holding a shared **purchase code** can anonymously mark items bought, and the owner (holding the **admin code**) manages the list. Product links are enriched with title/image/price metadata.

## Shape

```
browser ──▶ Cloudflare Worker ──▶ static assets (React build, SPA fallback)      for everything except /api/*
                 │
                 └─ /api/* (Hono) ──▶ D1 (SQLite)
cron (daily) ──▶ scheduled(): re-enrich stale links, prune throttle rows
```

```
worker/        Worker runtime code (NOT Node)
  index.ts        fetch + scheduled entry points; no logic
  app.ts          createApp({ enrich }): routes, error mapping
  auth.ts         constant-time code check, per-IP failure throttling, requireAdmin
  validation.ts   zod schemas — the ONLY place request bodies are interpreted
  db.ts           row types, snake_case→camelCase shaping, list/get queries
  enrich.ts       OpenGraph / JSON-LD scraping (HTMLRewriter) + Microlink fallback; never throws
  cron.ts         scheduled enrichment (bounded per run)
shared/        Constants used by both worker and frontend (categories, priorities)
src/           React frontend; src/api.ts is the only place that calls fetch
migrations/    Numbered, append-only D1 migrations
test/          Vitest in workerd against a real local D1
```

`wrangler.jsonc` sets `assets.run_worker_first: ["/api/*"]`, so only API calls invoke the Worker; page loads are served from the asset store.

## Request lifecycle (API)

1. Public routes (`GET /api/gifts`, `POST /api/mark-purchased`) or `/api/admin/*` behind `requireAdmin`.
2. **Auth**: codes are compared in constant time. Every failure is recorded per client IP; after 10 failures in 15 minutes that IP gets `429` (even with the right code). An unset secret never authenticates.
3. **Validation**: zod parses the body into typed values; invalid input is `400` before anything is written. Only `http(s)` links are accepted.
4. **Writes** that touch several rows (gift + links) run as one `db.batch()` — a D1 transaction.
5. Unhandled errors become a generic `500` JSON response (details only in logs).

### Key decisions

- **Purchases are atomic**: `UPDATE … WHERE purchased = 0`; the loser gets `409`. Two guests can't both succeed.
- **Link diffing on update**: links with an `id` are kept, absent ones removed, id-less ones inserted (and enriched). Payload ids that don't belong to the gift are ignored.
- **No HTTP enrichment endpoint**: enrichment runs from the cron `scheduled()` handler (and inline on create/update), so there is nothing extra to authenticate or abuse. Cron work is capped (20 links/run) to stay within subrequest limits; `COALESCE` never overwrites good metadata with nulls.
- **Enricher is injected** (`createApp({ enrich })`) so tests never touch the network.
- **Why D1**: lives next to the code, never pauses for inactivity, free tier is ample for this data size.

## Database & migrations

New numbered file in `migrations/` for every schema change (never edit an applied one); `npm run db:migrate:local` / `db:migrate:remote`. D1 stores booleans as 0/1 and timestamps as ISO strings; `shapeGift` converts. Category/priority are enforced by `CHECK` constraints as well as zod.

## Security model

Secrets (`ADMIN_CODE`, `PURCHASE_CODE`) live in Cloudflare secrets / `.dev.vars`, never in git or the bundle. The admin code is kept in `localStorage` in the browser (acceptable for a personal site; revisit if there are ever multiple admins). Static responses carry security headers from `public/_headers`.

## Engineering conventions (shared with the Reader project)

These apply to both repositories so they feel the same to work in:

- One Worker, Hono routes, zod validation, D1 with numbered migrations.
- `createApp()` factory; entry file only wires handlers.
- Secrets fail closed; code checks are constant-time and throttled per IP.
- Tests run in `workerd` against a real local D1 — hermetic, no network, no manually started servers. Outbound HTTP in tests is faked or blocked.
- `npm run check` = lint + typecheck + tests; CI runs exactly that (plus build).
- Append-only migrations; API response shapes only grow.
- Docs live next to the code: `README.md` (use), `CLAUDE.md` (agent guidance), this file (design).
