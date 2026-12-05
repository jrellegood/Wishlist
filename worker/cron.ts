import { pruneFailures } from './auth';
import type { Env } from './env';
import type { Enricher } from './enrich';

const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
// Workers cap outbound subrequests per invocation (50 on the free plan); each enrich may use 2.
const MAX_LINKS_PER_RUN = 20;
const CONCURRENCY = 5;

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

  let enriched = 0;
  let failed = 0;
  for (let i = 0; i < results.length; i += CONCURRENCY) {
    await Promise.all(
      results.slice(i, i + CONCURRENCY).map(async link => {
        const data = await enrich(link.url);
        // COALESCE: never overwrite existing good data with nulls. enriched_at always advances so a
        // permanently-broken URL isn't retried every day.
        await env.DB
          .prepare(
            `UPDATE gift_links SET
               og_title = COALESCE(?2, og_title), og_image = COALESCE(?3, og_image),
               og_price = COALESCE(?4, og_price), og_brand = COALESCE(?5, og_brand),
               enriched_at = ?6
             WHERE id = ?1`,
          )
          .bind(link.id, data?.ogTitle ?? null, data?.ogImage ?? null, data?.ogPrice ?? null,
            data?.ogBrand ?? null, new Date(now).toISOString())
          .run();
        if (data) enriched++;
        else failed++;
      }),
    );
  }

  await pruneFailures(env.DB, now);
  return { enriched, failed };
}
