# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repository. See README.md for setup/deploy and docs/ARCHITECTURE.md for design rationale.

## Commands

```bash
npm run dev                # Vite + Worker + local D1 in one process (needs .dev.vars and db:migrate:local)
npm run check              # lint + typecheck (tsc -b, all three projects) + tests  — run before finishing
npm test                   # vitest: "worker" project (workerd + D1) and "web" project (Node)
npm run build              # tsc -b && vite build → dist/client (site) + dist/wishlist (Worker)
npm run db:migrate:local   # apply migrations/ to the local D1
```

## Architecture

One Cloudflare Worker serves everything. `wrangler.jsonc` sets `assets.run_worker_first: ["/api/*"]`, so only API calls invoke the Worker; the React build is served from the asset store with SPA fallback.

```
worker/    Hono app (Worker runtime — NOT Node). index.ts = fetch + scheduled entrypoints
  app.ts        routes; createApp({ enrich }) takes the enricher as a dependency so tests can fake it
  auth.ts       constant-time code check, per-IP failure throttling (auth_failures table), requireAdmin
  validation.ts zod schemas (the only place request bodies are interpreted)
  db.ts         row types, snake_case → camelCase shaping, list/get queries
  enrich.ts     OG/JSON-LD scraping via HTMLRewriter, Microlink fallback. Never throws.
  cron.ts       daily: re-enrich stale links (≤20/run), prune throttle rows
shared/    constants imported by both worker and src (categories, priorities)
src/       React frontend; src/api.ts is the only place that calls fetch
migrations/  D1 SQL migrations (numbered, append-only)
test/      Worker tests (vitest + @cloudflare/vitest-plugin); src/**/*.test.ts for frontend logic
```

TypeScript is split into three projects (`tsconfig.app.json`, `tsconfig.worker.json`, `tsconfig.node.json`) because the DOM and Workers type libs conflict. `tsc -b` checks all of them.

### API

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/gifts` | none | Public list (gifts + links) |
| `POST /api/mark-purchased` | `PURCHASE_CODE` in body | Atomic `UPDATE … WHERE purchased = 0`; 409 if already bought |
| `POST /api/admin/verify` | `ADMIN_CODE` Bearer | Validate admin code |
| `POST /api/admin/gifts` | admin | Create gift + enrich links (one D1 batch/transaction) |
| `PUT/DELETE /api/admin/gifts/:id` | admin | Update (diffs links by id) / delete (links cascade) |
| `DELETE /api/admin/gift-links/:id` | admin | Delete one link |

There is deliberately **no HTTP endpoint for enrichment** — the cron `scheduled()` handler does it, so there's nothing to authenticate or abuse.

### Rules of thumb

- Secrets (`ADMIN_CODE`, `PURCHASE_CODE`) live in Cloudflare secrets / `.dev.vars`; never in the frontend bundle or git. Code checks fail closed when a secret is unset.
- Validate with zod in `worker/validation.ts`; DB `CHECK` constraints are the backstop.
- Multi-statement writes go through `db.batch([...])` (atomic).
- New behaviour needs a test in `test/`. Use `client()` from `test/helpers.ts` with a fake enricher; never hit the real network in tests.
- D1 stores booleans as 0/1 and timestamps as ISO strings; `shapeGift` converts.
