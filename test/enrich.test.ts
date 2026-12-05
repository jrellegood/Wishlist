import { describe, expect, it } from 'vitest';
import { createEnricher, productFromJsonLd } from '../worker/enrich';

const html = (head: string) => new Response(`<html><head>${head}</head><body></body></html>`, { headers: { 'content-type': 'text/html' } });
const fetcher = (map: Record<string, () => Response>) =>
  (async (input: RequestInfo | URL) => {
    const url = String(input);
    const make = Object.entries(map).find(([k]) => url.startsWith(k))?.[1];
    if (!make) throw new Error(`unexpected fetch ${url}`);
    return make();
  }) as typeof fetch;

describe('createEnricher', () => {
  it('reads OpenGraph tags', async () => {
    const enrich = createEnricher(fetcher({
      'https://shop.example': () => html(`
        <meta property="og:title" content="Cool Thing">
        <meta property="og:image" content="https://img/x.png">
        <meta property="product:price:amount" content="42.00">
        <meta property="og:site_name" content="Shop">`),
    }));
    expect(await enrich('https://shop.example/p')).toEqual({
      ogTitle: 'Cool Thing', ogImage: 'https://img/x.png', ogPrice: '42.00', ogBrand: 'Shop',
    });
  });

  it('falls back to JSON-LD Product data', async () => {
    const ld = JSON.stringify({ '@graph': [{ '@type': 'Product', name: 'LD Thing', image: ['https://i/1.png'], brand: { name: 'Brand' }, offers: [{ price: 9.5 }] }] });
    const enrich = createEnricher(fetcher({ 'https://ld.example': () => html(`<script type="application/ld+json">${ld}</script>`) }));
    expect(await enrich('https://ld.example')).toEqual({ ogTitle: 'LD Thing', ogImage: 'https://i/1.png', ogPrice: '9.5', ogBrand: 'Brand' });
  });

  it('falls back to Microlink when the page has no usable metadata', async () => {
    const enrich = createEnricher(fetcher({
      'https://bare.example': () => html(''),
      'https://api.microlink.io': () => Response.json({ status: 'success', data: { title: 'ML', image: { url: 'https://ml/i.png' }, publisher: 'Pub' } }),
    }));
    expect(await enrich('https://bare.example')).toEqual({ ogTitle: 'ML', ogImage: 'https://ml/i.png', ogPrice: null, ogBrand: 'Pub' });
  });

  it('returns null (never throws) on network errors, non-HTML and non-http URLs', async () => {
    const boom = (async () => { throw new Error('network'); }) as typeof fetch;
    expect(await createEnricher(boom)('https://down.example')).toBeNull();
    expect(await createEnricher(boom)('ftp://x.example')).toBeNull();
    expect(await createEnricher(boom)('javascript:alert(1)')).toBeNull();
    const json = fetcher({
      'https://api.example': () => Response.json({}),
      'https://api.microlink.io': () => new Response('nope', { status: 500 }),
    });
    expect(await createEnricher(json)('https://api.example')).toBeNull();
  });
});

describe('productFromJsonLd', () => {
  it('handles arrays, @type arrays and author fallback', () => {
    expect(productFromJsonLd([{ '@type': ['Thing', 'Product'], name: 'N', author: { name: 'A' } }])).toMatchObject({ ogTitle: 'N', ogBrand: 'A' });
    expect(productFromJsonLd({ '@type': 'Article' })).toEqual({});
  });
});
