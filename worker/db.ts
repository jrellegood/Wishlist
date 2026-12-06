export interface GiftRow {
  id: string;
  title: string;
  description: string | null;
  category: string;
  priority: string;
  price_range: string | null;
  purchased: number;
  purchased_at: string | null;
}

export interface LinkRow {
  id: number;
  gift_id: string;
  url: string;
  store: string | null;
  og_title: string | null;
  og_image: string | null;
  og_price: string | null;
  og_brand: string | null;
  enriched_at: string | null;
}

export function shapeGift(gift: GiftRow, links: LinkRow[]) {
  return {
    id: gift.id,
    title: gift.title,
    description: gift.description,
    category: gift.category,
    priority: gift.priority,
    priceRange: gift.price_range,
    purchased: gift.purchased === 1,
    purchasedAt: gift.purchased_at,
    links: links.map(l => ({
      id: l.id,
      url: l.url,
      store: l.store,
      ogTitle: l.og_title,
      ogImage: l.og_image,
      ogPrice: l.og_price,
      ogBrand: l.og_brand,
      enrichedAt: l.enriched_at,
    })),
  };
}

const GIFT_COLS = 'id, title, description, category, priority, price_range, purchased, purchased_at';
const LINK_COLS = 'id, gift_id, url, store, og_title, og_image, og_price, og_brand, enriched_at';

/** Statements that read one gift and its links; run in a batch, then pass the results to `gotGift`. */
export function giftStatements(db: D1Database, id: string) {
  return [
    db.prepare(`SELECT ${GIFT_COLS} FROM gifts WHERE id = ?1`).bind(id),
    db.prepare(`SELECT ${LINK_COLS} FROM gift_links WHERE gift_id = ?1 ORDER BY id`).bind(id),
  ];
}

export function gotGift([gift, links]: D1Result<unknown>[]) {
  const row = gift?.results[0] as GiftRow | undefined;
  return row ? shapeGift(row, (links?.results ?? []) as LinkRow[]) : null;
}

/** Two queries total (not N+1): all gifts, then all their links. */
export async function listGifts(db: D1Database) {
  const [gifts, links] = await db.batch<GiftRow | LinkRow>([
    db.prepare(`SELECT ${GIFT_COLS} FROM gifts ORDER BY created_at, id`),
    db.prepare(`SELECT ${LINK_COLS} FROM gift_links ORDER BY id`),
  ]);
  const byGift = new Map<string, LinkRow[]>();
  for (const l of (links?.results ?? []) as LinkRow[]) {
    const arr = byGift.get(l.gift_id) ?? [];
    arr.push(l);
    byGift.set(l.gift_id, arr);
  }
  return ((gifts?.results ?? []) as GiftRow[]).map(g => shapeGift(g, byGift.get(g.id) ?? []));
}
