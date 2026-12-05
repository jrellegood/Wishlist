import { pruneFailures } from './auth';
import type { Env } from './env';
import { ogBinds, type Enricher } from './enrich';

const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
// Workers cap outbound subrequests per invocation (50 on the free plan); each enrich may use 2.
const MAX_LINKS_PER_RUN = 20;
const CONCURRENCY = 5;

/** Run `fn` over `items` with at most `limit` in flight, preserving order. */
async function mapConcurrent<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

/** Re-enrich stale links and prune old throttle rows. Runs from the cron trigger. */
export async function runScheduled(env: Env, enrich: Enricher, now = Date.now()) {
  const cutoff = new Date(now - STALE_AFTER_MS).toISOString();
  const { results } = await env.DB
    .prepare(
      `SELECT id, url FROM gift_links
       WHERE enriched_at IS NULL OR enriched_at < ?1
       ORDER BY enriched_at IS NOT NULL, enriched_at
       LIMIT ?2`,
    )
    .bind(cutoff, MAX_LINKS_PER_RUN)
    .all<{ id: number; url: string }>();

  const ts = new Date(now).toISOString();
  const enrichedAll = await mapConcurrent(results, CONCURRENCY, link => enrich(link.url));

  // COALESCE: never overwrite existing good data with nulls. enriched_at always advances so a
  // permanently-broken URL isn't retried every day. One batch = one round trip.
  await env.DB.batch(
    results.map((link, i) =>
      env.DB
        .prepare(
          `UPDATE gift_links SET
             og_title = COALESCE(?2, og_title), og_image = COALESCE(?3, og_image),
             og_price = COALESCE(?4, og_price), og_brand = COALESCE(?5, og_brand),
             enriched_at = ?6
           WHERE id = ?1`,
        )
        .bind(link.id, ...ogBinds(enrichedAll[i] ?? null), ts),
    ),
  );
  const enriched = enrichedAll.filter(Boolean).length;
  const failed = enrichedAll.length - enriched;

  await pruneFailures(env.DB, now);
  return { enriched, failed };
}
