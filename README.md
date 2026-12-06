# Wishlist

A personal wishlist. Anyone can view it; guests who know a shared **purchase code** can anonymously mark an item as bought; the owner unlocks an **admin code** to add, edit and remove items. Product links are auto-enriched with title/image/price.

**Stack:** React + Vite + Tailwind → one Cloudflare Worker (Hono) serving both the static site and `/api/*` → Cloudflare D1 (SQLite). Daily cron refreshes link metadata. No servers, no pausing databases.

## Local development

```bash
npm ci
cp .dev.vars.example .dev.vars     # local secrets (gitignored)
npm run db:migrate:local           # create the local D1 database
npm run dev                        # site + Worker + D1 on http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm run check` | lint + typecheck + tests (what CI runs) |
| `npm test` / `npm run test:watch` | Worker tests run in the real `workerd` runtime with a real (local) D1; frontend logic tests in Node |
| `npm run lint` / `npm run format` | ESLint / Prettier |
| `npm run build` | typecheck + production build into `dist/` |

## First deploy

```bash
npx wrangler login
npx wrangler d1 create wishlist          # copy the database_id into wrangler.jsonc
npm run db:migrate:remote
npx wrangler secret put ADMIN_CODE       # prompts for the value
npx wrangler secret put PURCHASE_CODE
npm run deploy
```

Or connect the GitHub repo in the Cloudflare dashboard (Workers → Create → Import repository) with build command `npm run build` and deploy command `npx wrangler deploy`; CI (`.github/workflows/ci.yml`) runs checks on every PR either way.

Use long random codes (e.g. `openssl rand -base64 18`). Failed attempts are throttled per IP (10 per 15 minutes).

## Migrating existing data (from the old Vercel/Supabase deployment)

```bash
curl https://<old-site>/api/gifts > gifts.json
node scripts/export-seed.mjs gifts.json > seed.sql
npx wrangler d1 execute wishlist --remote --file seed.sql
```

Ids, purchased state and enriched link metadata are preserved.

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — how it's built and why
- [CLAUDE.md](CLAUDE.md) — rules for contributors/agents

## Schema changes

Add a new numbered file in `migrations/` (never edit an applied one), then `npm run db:migrate:local` / `db:migrate:remote`.
