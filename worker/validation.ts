import { z } from 'zod';
import { CATEGORIES, PRIORITIES } from '../shared/constants';

/** The single definition of an acceptable link: an absolute http(s) URL. Also used by the enricher. */
export function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

const httpUrl = z.string().trim().max(2048).refine(isHttpUrl, 'Must be a valid http(s) URL');

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform(v => (v ? v : null));

export const linkInput = z.object({
  id: z.number().int().positive().optional(),
  url: httpUrl,
  store: optionalText(100),
});

export const giftInput = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200),
  description: optionalText(2000),
  category: z.enum(CATEGORIES).default('other'),
  priority: z.enum(PRIORITIES).default('medium'),
  priceRange: optionalText(100),
  purchased: z.boolean().optional(),
  links: z.array(linkInput).max(20).default([]),
});

export const purchaseInput = z.object({
  giftId: z.string().min(1).max(100),
  purchaseCode: z.string().min(1).max(200),
});

export type GiftInput = z.infer<typeof giftInput>;
