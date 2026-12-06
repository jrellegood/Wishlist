import { isHttpUrl } from './validation';

export interface OgData {
  ogTitle: string | null;
  ogImage: string | null;
  ogPrice: string | null;
  ogBrand: string | null;
}

/** OG fields as bind parameters, in column order (title, image, price, brand); all null when enrichment failed. */
export const ogBinds = (d: OgData | null) => [d?.ogTitle ?? null, d?.ogImage ?? null, d?.ogPrice ?? null, d?.ogBrand ?? null] as const;

export type Enricher = (url: string, timeoutMs?: number) => Promise<OgData | null>;
type Fetcher = typeof fetch;

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

/** Pull Product fields out of parsed JSON-LD (handles arrays and @graph). */
export function productFromJsonLd(raw: unknown): Partial<OgData> {
  const flat: Record<string, unknown>[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      flat.push(node as Record<string, unknown>);
      walk((node as Record<string, unknown>)['@graph']);
    }
  };
  walk(raw);
  const product = flat.find(n => {
    const t = n['@type'];
    return t === 'Product' || (Array.isArray(t) && t.includes('Product'));
  });
  if (!product) return {};

  const name = (v: unknown): string | null =>
    typeof v === 'string' ? v : v && typeof v === 'object' && 'name' in v ? String((v as { name: unknown }).name) : null;
  const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
  const image = first(product.image);
  const offer = first(product.offers) as Record<string, unknown> | undefined;

  return {
    ogTitle: name(product.name),
    ogImage: typeof image === 'string' ? image : ((image as { url?: string } | undefined)?.url ?? null),
    ogPrice: offer?.price != null ? String(offer.price) : null,
    ogBrand: name(product.brand) ?? name(product.author),
  };
}

async function scrape(url: string, timeoutMs: number, doFetch: Fetcher): Promise<OgData | null> {
  let res: Response;
  try {
    res = await doFetch(url, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  } catch {
    return null;
  }
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null;

  const meta = new Map<string, string>();
  const jsonLd: string[] = [];
  let buf = '';

  const rewriter = new HTMLRewriter()
    .on('meta', {
      element(el) {
        const key = el.getAttribute('property') ?? el.getAttribute('name');
        const content = el.getAttribute('content');
        if (key && content && !meta.has(key)) meta.set(key, content);
      },
    })
    .on('script[type="application/ld+json"]', {
      text(t) {
        buf += t.text;
        if (t.lastInTextNode) {
          jsonLd.push(buf);
          buf = '';
        }
      },
    });

  try {
    await rewriter.transform(res).arrayBuffer(); // drain to run handlers
  } catch {
    return null;
  }

  let ogTitle = meta.get('og:title') ?? null;
  let ogImage = meta.get('og:image') ?? null;
  let ogPrice = meta.get('product:price:amount') ?? meta.get('og:price:amount') ?? meta.get('og:price') ?? null;
  let ogBrand = meta.get('og:brand') ?? meta.get('og:site_name') ?? null;

  if (!ogTitle || !ogImage || !ogPrice) {
    for (const text of jsonLd) {
      try {
        const p = productFromJsonLd(JSON.parse(text));
        ogTitle ??= p.ogTitle ?? null;
        ogImage ??= p.ogImage ?? null;
        ogPrice ??= p.ogPrice ?? null;
        ogBrand ??= p.ogBrand ?? null;
      } catch {
        // malformed JSON-LD: skip
      }
    }
  }

  if (!ogTitle && !ogImage) return null;
  return { ogTitle, ogImage, ogPrice, ogBrand };
}

async function microlink(url: string, timeoutMs: number, doFetch: Fetcher): Promise<OgData | null> {
  try {
    const res = await doFetch(`https://api.microlink.io?url=${encodeURIComponent(url)}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { status?: string; data?: Record<string, any> };
    if (json.status !== 'success' || !json.data) return null;
    const d = json.data;
    const ogTitle: string | null = d.title ?? null;
    const ogImage: string | null = d.image?.url ?? null;
    if (!ogTitle && !ogImage) return null;
    return { ogTitle, ogImage, ogPrice: d.price?.amount ?? null, ogBrand: d.publisher ?? null };
  } catch {
    return null;
  }
}

/** Never throws: returns null when nothing could be fetched. */
export function createEnricher(doFetch: Fetcher = fetch): Enricher {
  return async (url, timeoutMs = 8000) => {
    if (!isHttpUrl(url)) return null;
    return (await scrape(url, timeoutMs, doFetch)) ?? (await microlink(url, timeoutMs, doFetch));
  };
}
