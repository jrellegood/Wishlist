import { useState, useEffect, useMemo, useCallback } from 'react';
import type { Gift, GiftInput, FilterState } from '../types';
import { request } from '../api';
import { filterAndSortGifts } from '../lib/gifts';

export function useGifts() {
  const [gifts, setGifts] = useState<Gift[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>({
    category: 'all',
    sortBy: 'priority',
    hidePurchased: false,
  });

  useEffect(() => {
    const controller = new AbortController();
    request<{ gifts: Gift[] }>('/api/gifts', { signal: controller.signal })
      .then(data => setGifts(data.gifts))
      .catch(err => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'An error occurred');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const markPurchased = useCallback((giftId: string) => {
    setGifts(prev =>
      prev.map(g => (g.id === giftId ? { ...g, purchased: true, purchasedAt: new Date().toISOString() } : g)),
    );
  }, []);

  const createGift = useCallback(async (input: GiftInput, adminCode: string) => {
    const { gift } = await request<{ gift: Gift }>('/api/admin/gifts', { method: 'POST', body: input, adminCode });
    setGifts(prev => [...prev, gift]);
  }, []);

  const updateGift = useCallback(async (id: string, input: GiftInput, adminCode: string) => {
    const { gift } = await request<{ gift: Gift }>(`/api/admin/gifts/${id}`, { method: 'PUT', body: input, adminCode });
    setGifts(prev => prev.map(g => (g.id === id ? gift : g)));
  }, []);

  const deleteGift = useCallback(async (id: string, adminCode: string) => {
    await request(`/api/admin/gifts/${id}`, { method: 'DELETE', adminCode });
    setGifts(prev => prev.filter(g => g.id !== id));
  }, []);

  const filteredAndSortedGifts = useMemo(() => filterAndSortGifts(gifts, filters), [gifts, filters]);

  return {
    gifts: filteredAndSortedGifts,
    loading,
    error,
    filters,
    setFilters,
    markPurchased,
    createGift,
    updateGift,
    deleteGift,
  };
}
