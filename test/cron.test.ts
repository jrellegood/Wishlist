import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { recordFailure } from '../worker/auth';
import { runScheduled } from '../worker/cron';
import { failingEnricher, okEnricher, resetDb, seedGift } from './helpers';

const NOW = Date.parse('2026-12-05T06:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

async function addLink(url: string, enrichedAt: string | null, title: string | null = null) {
  await env.DB.prepare('INSERT INTO gift_links (gift_id, url, og_title, enriched_at) VALUES (?1, ?2, ?3, ?4)')
    .bind('g', url, title, enrichedAt).run();
}
const row = (url: string) =>
  env.DB.prepare('SELECT og_title, og_image, enriched_at FROM gift_links WHERE url = ?1').bind(url).first<any>();

beforeEach(async () => {
  await resetDb();
  await seedGift('g');
});

describe('runScheduled', () => {
  it('enriches never-enriched and stale links, skips fresh ones', async () => {
    await addLink('https://never.example', null);
    await addLink('https://stale.example', daysAgo(10));
    await addLink('https://fresh.example', daysAgo(1));

    const result = await runScheduled(env, okEnricher, NOW);
    expect(result).toEqual({ enriched: 2, failed: 0 });
    expect((await row('https://never.example')).og_title).toBe('Title never.example');
    expect((await row('https://stale.example')).enriched_at).toBe(new Date(NOW).toISOString());
    expect((await row('https://fresh.example')).og_title).toBeNull();
  });

  it('never overwrites good data with nulls, but still advances enriched_at', async () => {
    await addLink('https://keep.example', daysAgo(10), 'Existing title');
    const result = await runScheduled(env, failingEnricher, NOW);
    expect(result).toEqual({ enriched: 0, failed: 1 });
    expect(await row('https://keep.example')).toMatchObject({
      og_title: 'Existing title',
      enriched_at: new Date(NOW).toISOString(),
    });
  });

  it('caps work per run and prunes old throttle rows', async () => {
    for (let i = 0; i < 25; i++) await addLink(`https://l${i}.example`, null);
    await recordFailure(env.DB, 'admin', '1.1.1.1', NOW - 3_600_000 * 5);
    await recordFailure(env.DB, 'admin', '1.1.1.1', NOW - 1000);

    const result = await runScheduled(env, okEnricher, NOW);
    expect(result.enriched).toBe(20);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM auth_failures').first<{ n: number }>())?.n).toBe(1);
  });
});
