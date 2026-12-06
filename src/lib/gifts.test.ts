import { describe, expect, it } from 'vitest';
import type { FilterState, Gift } from '../types';
import { filterAndSortGifts } from './gifts';

const gift = (over: Partial<Gift>): Gift => ({
  id: over.title ?? 'x', title: 'x', description: '', category: 'other', priority: 'medium',
  priceRange: '', purchased: false, purchasedAt: null, links: [], ...over,
});
const base: FilterState = { category: 'all', sortBy: 'priority', hidePurchased: false };
const titles = (gs: Gift[]) => gs.map(g => g.title);

const gifts = [
  gift({ title: 'b-low', priority: 'low', category: 'tech' }),
  gift({ title: 'a-high', priority: 'high', category: 'home' }),
  gift({ title: 'c-bought', priority: 'high', category: 'tech', purchased: true }),
  gift({ title: 'd-med', priority: 'medium', category: 'tech' }),
];

describe('filterAndSortGifts', () => {
  it('sorts by priority with purchased last', () => {
    expect(titles(filterAndSortGifts(gifts, base))).toEqual(['a-high', 'd-med', 'b-low', 'c-bought']);
  });
  it('sorts by title and category', () => {
    expect(titles(filterAndSortGifts(gifts, { ...base, sortBy: 'title' }))).toEqual(['a-high', 'b-low', 'd-med', 'c-bought']);
    expect(titles(filterAndSortGifts(gifts, { ...base, sortBy: 'category' }))[0]).toBe('a-high');
  });
  it('filters by category and hides purchased', () => {
    expect(titles(filterAndSortGifts(gifts, { ...base, category: 'tech' }))).toEqual(['d-med', 'b-low', 'c-bought']);
    expect(titles(filterAndSortGifts(gifts, { ...base, hidePurchased: true }))).not.toContain('c-bought');
  });
  it('does not mutate its input', () => {
    const copy = [...gifts];
    filterAndSortGifts(gifts, base);
    expect(gifts).toEqual(copy);
  });
});
