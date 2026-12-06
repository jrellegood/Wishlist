import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, client, failingEnricher, resetDb, seedGift } from './helpers';

beforeEach(resetDb);

describe('GET /api/gifts', () => {
  it('returns an empty list', async () => {
    const res = await client()('/api/gifts');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ gifts: [] });
  });

  it('returns gifts with camelCase fields and their links, without N+1 mixing', async () => {
    const api = client();
    await api('/api/admin/gifts', {
      method: 'POST', headers: ADMIN,
      json: { title: 'A', links: [{ url: 'https://a.example/x', store: 'A' }] },
    });
    await api('/api/admin/gifts', { method: 'POST', headers: ADMIN, json: { title: 'B' } });

    const { gifts } = (await (await api('/api/gifts')).json()) as { gifts: any[] };
    expect(gifts.map(g => g.title)).toEqual(['A', 'B']);
    expect(gifts[0]).toMatchObject({ priceRange: null, purchased: false, purchasedAt: null });
    expect(gifts[0].links).toHaveLength(1);
    expect(gifts[0].links[0]).toMatchObject({ url: 'https://a.example/x', ogTitle: 'Title a.example' });
    expect(gifts[1].links).toEqual([]);
  });
});

describe('admin auth', () => {
  it.each([
    ['no header', {}],
    ['wrong code', { Authorization: 'Bearer nope' }],
    ['wrong scheme', { Authorization: `Basic ${env.ADMIN_CODE}` }],
  ])('rejects %s', async (_n, headers) => {
    const res = await client()('/api/admin/verify', { method: 'POST', headers });
    expect(res.status).toBe(401);
  });

  it('accepts the right code', async () => {
    expect((await client()('/api/admin/verify', { method: 'POST', headers: ADMIN })).status).toBe(200);
  });

  it('fails closed if ADMIN_CODE is not configured', async () => {
    const api = client(undefined, { ...env, ADMIN_CODE: '' });
    const res = await api('/api/admin/verify', { method: 'POST', headers: { Authorization: 'Bearer ' } });
    expect(res.status).toBe(401);
  });

  it('throttles an IP after repeated failures, even for the correct code', async () => {
    const api = client();
    for (let i = 0; i < 10; i++) {
      expect((await api('/api/admin/verify', { method: 'POST', headers: { Authorization: 'Bearer bad' } })).status).toBe(401);
    }
    expect((await api('/api/admin/verify', { method: 'POST', headers: ADMIN })).status).toBe(429);
    // other IPs are unaffected
    const other = client(undefined, env, '9.9.9.9');
    expect((await other('/api/admin/verify', { method: 'POST', headers: ADMIN })).status).toBe(200);
  });
});

describe('POST /api/admin/gifts', () => {
  it('creates a gift with enriched links', async () => {
    const res = await client()('/api/admin/gifts', {
      method: 'POST', headers: ADMIN,
      json: { title: '  Headphones ', category: 'tech', priority: 'high', priceRange: '$100', links: [{ url: 'https://shop.example/h', store: 'Shop' }] },
    });
    expect(res.status).toBe(201);
    const { gift } = (await res.json()) as any;
    expect(gift).toMatchObject({ title: 'Headphones', category: 'tech', priority: 'high', priceRange: '$100' });
    expect(gift.id).toMatch(/^gift-[0-9a-f]{8}$/);
    expect(gift.links[0]).toMatchObject({ store: 'Shop', ogImage: 'https://img.example/shop.example.jpg' });
  });

  it('still saves links when enrichment fails', async () => {
    const res = await client(failingEnricher)('/api/admin/gifts', {
      method: 'POST', headers: ADMIN, json: { title: 'X', links: [{ url: 'https://x.example' }] },
    });
    const { gift } = (await res.json()) as any;
    expect(gift.links[0]).toMatchObject({ url: 'https://x.example', ogTitle: null });
  });

  it.each([
    ['empty title', { title: '  ' }],
    ['bad category', { title: 'x', category: 'weapons' }],
    ['bad priority', { title: 'x', priority: 'urgent' }],
    ['javascript: link', { title: 'x', links: [{ url: 'javascript:alert(1)' }] }],
    ['too many links', { title: 'x', links: Array.from({ length: 21 }, () => ({ url: 'https://a.example' })) }],
  ])('rejects %s with 400 and writes nothing', async (_n, body) => {
    const res = await client()('/api/admin/gifts', { method: 'POST', headers: ADMIN, json: body });
    expect(res.status).toBe(400);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM gifts').first<{ n: number }>())?.n).toBe(0);
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await client()('/api/admin/gifts', { method: 'POST', headers: { ...ADMIN, 'content-type': 'application/json' }, body: '{nope' });
    expect(res.status).toBe(400);
  });
});

describe('PUT/DELETE /api/admin/gifts/:id', () => {
  async function create() {
    const api = client();
    const res = await api('/api/admin/gifts', {
      method: 'POST', headers: ADMIN,
      json: { title: 'Orig', links: [{ url: 'https://one.example' }, { url: 'https://two.example' }] },
    });
    return { api, gift: ((await res.json()) as any).gift };
  }

  it('updates fields and diffs links: keep, remove, add', async () => {
    const { api, gift } = await create();
    const [one] = gift.links;
    const res = await api(`/api/admin/gifts/${gift.id}`, {
      method: 'PUT', headers: ADMIN,
      json: { title: 'New', links: [{ id: one.id, url: one.url }, { url: 'https://three.example' }] },
    });
    expect(res.status).toBe(200);
    const updated = ((await res.json()) as any).gift;
    expect(updated.title).toBe('New');
    expect(updated.links.map((l: any) => l.url)).toEqual(['https://one.example', 'https://three.example']);
    expect(updated.links[0].id).toBe(one.id); // kept link is not re-created
  });

  it('removes all links when none are sent', async () => {
    const { api, gift } = await create();
    const res = await api(`/api/admin/gifts/${gift.id}`, { method: 'PUT', headers: ADMIN, json: { title: 'T' } });
    expect(((await res.json()) as any).gift.links).toEqual([]);
  });

  it("does not let a payload touch another gift's links", async () => {
    const { api, gift } = await create();
    const other = ((await (await api('/api/admin/gifts', { method: 'POST', headers: ADMIN, json: { title: 'O', links: [{ url: 'https://o.example' }] } })).json()) as any).gift;
    await api(`/api/admin/gifts/${gift.id}`, { method: 'PUT', headers: ADMIN, json: { title: 'T', links: [{ id: other.links[0].id, url: 'https://o.example' }] } });
    const after = (await (await api('/api/gifts')).json()) as any;
    expect(after.gifts.find((g: any) => g.id === other.id).links).toHaveLength(1);
  });

  it('can toggle purchased, setting/clearing purchasedAt; omitted leaves it alone', async () => {
    const { api, gift } = await create();
    const put = async (body: object) => ((await (await api(`/api/admin/gifts/${gift.id}`, { method: 'PUT', headers: ADMIN, json: { title: 'T', ...body } })).json()) as any).gift;
    const on = await put({ purchased: true });
    expect(on.purchased).toBe(true);
    expect(on.purchasedAt).toBeTruthy();
    expect((await put({})).purchased).toBe(true);
    const off = await put({ purchased: false });
    expect(off).toMatchObject({ purchased: false, purchasedAt: null });
  });

  it('404s for unknown gifts and requires auth', async () => {
    const api = client();
    expect((await api('/api/admin/gifts/nope', { method: 'PUT', headers: ADMIN, json: { title: 'T' } })).status).toBe(404);
    expect((await api('/api/admin/gifts/nope', { method: 'DELETE', headers: ADMIN })).status).toBe(404);
    expect((await api('/api/admin/gifts/nope', { method: 'DELETE' })).status).toBe(401);
  });

  it('delete cascades to links', async () => {
    const { api, gift } = await create();
    expect((await api(`/api/admin/gifts/${gift.id}`, { method: 'DELETE', headers: ADMIN })).status).toBe(200);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM gift_links').first<{ n: number }>())?.n).toBe(0);
  });

  it('deletes a single link, validating the id', async () => {
    const { api, gift } = await create();
    expect((await api('/api/admin/gift-links/abc', { method: 'DELETE', headers: ADMIN })).status).toBe(400);
    expect((await api(`/api/admin/gift-links/${gift.links[0].id}`, { method: 'DELETE', headers: ADMIN })).status).toBe(200);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM gift_links').first<{ n: number }>())?.n).toBe(1);
  });
});

describe('POST /api/mark-purchased', () => {
  const body = (giftId: string, purchaseCode = env.PURCHASE_CODE) => ({ method: 'POST', json: { giftId, purchaseCode } });

  it('marks a gift purchased with the right code', async () => {
    await seedGift();
    const api = client();
    expect((await api('/api/mark-purchased', body('gift-1'))).status).toBe(200);
    const { gifts } = (await (await api('/api/gifts')).json()) as any;
    expect(gifts[0]).toMatchObject({ purchased: true });
    expect(gifts[0].purchasedAt).toBeTruthy();
  });

  it('400 on missing fields, 401 on wrong code, 404 unknown gift, 409 already purchased', async () => {
    await seedGift();
    const api = client();
    expect((await api('/api/mark-purchased', { method: 'POST', json: {} })).status).toBe(400);
    expect((await api('/api/mark-purchased', body('gift-1', 'wrong'))).status).toBe(401);
    expect((await api('/api/mark-purchased', body('missing'))).status).toBe(404);
    await api('/api/mark-purchased', body('gift-1'));
    expect((await api('/api/mark-purchased', body('gift-1'))).status).toBe(409);
  });

  it('the admin code is not a purchase code (separate secrets)', async () => {
    await seedGift();
    expect((await client()('/api/mark-purchased', body('gift-1', env.ADMIN_CODE))).status).toBe(401);
  });

  it('is atomic: concurrent attempts yield exactly one success', async () => {
    await seedGift();
    const api = client();
    const statuses = (await Promise.all(Array.from({ length: 5 }, () => api('/api/mark-purchased', body('gift-1'))))).map(r => r.status);
    expect(statuses.filter(s => s === 200)).toHaveLength(1);
    expect(statuses.filter(s => s === 409)).toHaveLength(4);
  });

  it('throttles brute-force guessing and fails closed without a configured code', async () => {
    await seedGift();
    const api = client();
    for (let i = 0; i < 10; i++) await api('/api/mark-purchased', body('gift-1', `guess${i}`));
    expect((await api('/api/mark-purchased', body('gift-1'))).status).toBe(429);

    await resetDb();
    await seedGift();
    const unset = client(undefined, { ...env, PURCHASE_CODE: '' });
    expect((await unset('/api/mark-purchased', body('gift-1', 'anything'))).status).toBe(401);
  });
});

describe('misc', () => {
  it('unknown API routes return JSON 404', async () => {
    const res = await client()('/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });
});
