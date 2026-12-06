#!/usr/bin/env node
// Turn a gifts JSON export into SQL for D1.
//
//   curl https://<old-site>/api/gifts > gifts.json     (or any {"gifts":[...]} file)
//   node scripts/export-seed.mjs gifts.json > seed.sql
//   npx wrangler d1 execute wishlist --remote --file seed.sql
//
// Preserves ids, purchase state and already-enriched link metadata.
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('usage: node scripts/export-seed.mjs <gifts.json>');
  process.exit(1);
}

const { gifts } = JSON.parse(readFileSync(file, 'utf8'));
const q = v => (v == null || v === '' ? 'NULL' : `'${String(v).replaceAll("'", "''")}'`);

const out = [];
for (const g of gifts) {
  out.push(
    `INSERT OR REPLACE INTO gifts (id, title, description, category, priority, price_range, purchased, purchased_at) VALUES (` +
      [q(g.id), q(g.title), q(g.description), q(g.category ?? 'other'), q(g.priority ?? 'medium'), q(g.priceRange),
        g.purchased ? 1 : 0, q(g.purchasedAt)].join(', ') + ');',
  );
  for (const l of g.links ?? []) {
    out.push(
      `INSERT INTO gift_links (gift_id, url, store, og_title, og_image, og_price, og_brand, enriched_at) VALUES (` +
        [q(g.id), q(l.url), q(l.store), q(l.ogTitle), q(l.ogImage), q(l.ogPrice), q(l.ogBrand), q(l.enrichedAt)].join(', ') + ');',
    );
  }
}
console.log(out.join('\n'));
