import { env } from 'cloudflare:workers';
import { createApp } from '../worker/app';
import type { Enricher, OgData } from '../worker/enrich';

export const ADMIN = { Authorization: `Bearer ${env.ADMIN_CODE}` };

export const fakeOg = (n: string): OgData => ({
  ogTitle: `Title ${n}`,
  ogImage: `https://img.example/${n}.jpg`,
  ogPrice: '19.99',
  ogBrand: 'Acme',
});

export const okEnricher: Enricher = async url => fakeOg(new URL(url).hostname);
export const failingEnricher: Enricher = async () => null;

export async function resetDb() {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM gift_links'),
    env.DB.prepare('DELETE FROM gifts'),
    env.DB.prepare('DELETE FROM auth_failures'),
  ]);
}

export function client(enrich: Enricher = okEnricher, bindings = env, ip = '1.1.1.1') {
  const app = createApp({ enrich });
  return (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const { json, ...rest } = init;
    const headers = new Headers(rest.headers);
    headers.set('cf-connecting-ip', ip);
    if (json !== undefined) headers.set('content-type', 'application/json');
    return app.request(path, { ...rest, headers, body: json !== undefined ? JSON.stringify(json) : rest.body }, bindings);
  };
}

export async function seedGift(id = 'gift-1', extra: Partial<{ purchased: number }> = {}) {
  await env.DB.prepare('INSERT INTO gifts (id, title, purchased) VALUES (?1, ?2, ?3)')
    .bind(id, `Gift ${id}`, extra.purchased ?? 0)
    .run();
}
