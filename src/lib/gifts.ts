import type { FilterState, Gift } from '../types';

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

/** Filter, then sort. Purchased gifts always sink to the bottom. Does not mutate the input. */
export function filterAndSortGifts(gifts: Gift[], filters: FilterState): Gift[] {
  return gifts
    .filter(g => filters.category === 'all' || g.category === filters.category)
    .filter(g => !filters.hidePurchased || !g.purchased)
    .sort((a, b) => {
      if (a.purchased !== b.purchased) return a.purchased ? 1 : -1;
      switch (filters.sortBy) {
        case 'priority':
          return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
        case 'category':
          return a.category.localeCompare(b.category);
        case 'title':
          return a.title.localeCompare(b.title);
      }
    });
}
