import { Hono } from 'hono';
import type { ZodType } from 'zod';
import { checkCode, requireAdmin } from './auth';
import { getGift, listGifts } from './db';
import type { Env } from './env';
import { createEnricher, type Enricher } from './enrich';
import { giftInput, purchaseInput, type GiftInput } from './validation';

export interface AppDeps {
  enrich: Enricher;
}

type App = Hono<{ Bindings: Env }>;

async function parse<T>(schema: ZodType<T>, req: Request): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const body = await req.json().catch(() => undefined);
  const result = schema.safeParse(body);
  if (result.success) return { ok: true, data: result.data };
  return { ok: false, error: result.error.issues[0]?.message ?? 'Invalid request' };
}

const now = () => new Date().toISOString();

/** Enrich all new links concurrently; a failed enrichment just leaves the OG fields null. */
async function linkInserts(db: D1Database, enrich: Enricher, giftId: string, links: GiftInput['links']) {
  const enriched = await Promise.all(links.map(l => enrich(l.url, 5000)));
  const ts = now();
  return links.map((l, i) =>
    db
      .prepare(
        `INSERT INTO gift_links (gift_id, url, store, og_title, og_image, og_price, og_brand, enriched_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      )
      .bind(giftId, l.url, l.store, enriched[i]?.ogTitle ?? null, enriched[i]?.ogImage ?? null,
        enriched[i]?.ogPrice ?? null, enriched[i]?.ogBrand ?? null, ts),
  );
}

export function createApp(deps: AppDeps = { enrich: createEnricher() }): App {
  const app: App = new Hono<{ Bindings: Env }>();

  // ---- Public ----------------------------------------------------------------

  app.get('/api/gifts', async c => {
    c.header('Cache-Control', 'no-store');
    return c.json({ gifts: await listGifts(c.env.DB) });
  });

  app.post('/api/mark-purchased', async c => {
    const parsed = await parse(purchaseInput, c.req.raw);
    if (!parsed.ok) return c.json({ error: 'giftId and purchaseCode are required' }, 400);
    const { giftId, purchaseCode } = parsed.data;

    const auth = await checkCode(c, 'purchase', purchaseCode, c.env.PURCHASE_CODE);
    if (auth === 'throttled') return c.json({ error: 'Too many attempts. Try again later.' }, 429);
    if (auth === 'invalid') return c.json({ error: 'Invalid purchase code' }, 401);

    // Atomic: only flips if it is still unpurchased, so two guests can't both "win".
    const res = await c.env.DB
      .prepare('UPDATE gifts SET purchased = 1, purchased_at = ?1 WHERE id = ?2 AND purchased = 0')
      .bind(now(), giftId)
      .run();
    if (res.meta.changes === 1) return c.json({ success: true });

    const exists = await c.env.DB.prepare('SELECT 1 FROM gifts WHERE id = ?1').bind(giftId).first();
    return exists
      ? c.json({ error: 'Gift is already marked as purchased' }, 409)
      : c.json({ error: 'Gift not found' }, 404);
  });

  // ---- Admin -----------------------------------------------------------------

  app.use('/api/admin/*', requireAdmin);

  app.post('/api/admin/verify', c => c.json({ ok: true }));

  app.post('/api/admin/gifts', async c => {
    const parsed = await parse(giftInput, c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const g = parsed.data;

    const id = `gift-${crypto.randomUUID().slice(0, 8)}`;
    const db = c.env.DB;
    const links = await linkInserts(db, deps.enrich, id, g.links);
    // One transaction: the gift and all of its links, or nothing.
    await db.batch([
      db
        .prepare(
          'INSERT INTO gifts (id, title, description, category, priority, price_range) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
        )
        .bind(id, g.title, g.description, g.category, g.priority, g.priceRange),
      ...links,
    ]);
    return c.json({ gift: await getGift(db, id) }, 201);
  });

  app.put('/api/admin/gifts/:id', async c => {
    const id = c.req.param('id');
    const db = c.env.DB;
    if (!(await db.prepare('SELECT 1 FROM gifts WHERE id = ?1').bind(id).first())) {
      return c.json({ error: 'Gift not found' }, 404);
    }
    const parsed = await parse(giftInput, c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const g = parsed.data;

    // Links with an id are kept; links absent from the payload are removed; links without an id are new.
    const keptIds = g.links.flatMap(l => (l.id != null ? [l.id] : []));
    const newLinks = await linkInserts(db, deps.enrich, id, g.links.filter(l => l.id == null));
    const purchased = typeof g.purchased === 'boolean' ? (g.purchased ? 1 : 0) : null;

    await db.batch([
      db
        .prepare(
          `UPDATE gifts SET title = ?2, description = ?3, category = ?4, priority = ?5, price_range = ?6,
             purchased = COALESCE(?7, purchased),
             purchased_at = CASE WHEN ?7 IS NULL THEN purchased_at WHEN ?7 = 1 THEN ?8 ELSE NULL END
           WHERE id = ?1`,
        )
        .bind(id, g.title, g.description, g.category, g.priority, g.priceRange, purchased, now()),
      db
        .prepare('DELETE FROM gift_links WHERE gift_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))')
        .bind(id, JSON.stringify(keptIds)),
      ...newLinks,
    ]);
    return c.json({ gift: await getGift(db, id) });
  });

  app.delete('/api/admin/gifts/:id', async c => {
    // gift_links rows go with it via ON DELETE CASCADE
    const res = await c.env.DB.prepare('DELETE FROM gifts WHERE id = ?1').bind(c.req.param('id')).run();
    return res.meta.changes === 0 ? c.json({ error: 'Gift not found' }, 404) : c.json({ ok: true });
  });

  app.delete('/api/admin/gift-links/:id', async c => {
    const linkId = Number(c.req.param('id'));
    if (!Number.isInteger(linkId) || linkId <= 0) return c.json({ error: 'Missing or invalid link id' }, 400);
    await c.env.DB.prepare('DELETE FROM gift_links WHERE id = ?1').bind(linkId).run();
    return c.json({ ok: true });
  });

  // ---- Fallbacks -------------------------------------------------------------

  app.notFound(c => c.json({ error: 'Not found' }, 404));
  app.onError((err, c) => {
    console.error('Unhandled error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  return app;
}
