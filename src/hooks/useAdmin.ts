import { useState, useCallback } from 'react';
import { request } from '../api';

const STORAGE_KEY = 'wishlist_admin_code';

export function useAdmin() {
  const [adminCode, setAdminCode] = useState<string | null>(() => localStorage.getItem(STORAGE_KEY));

  const isAdmin = adminCode !== null;

  const unlockAdmin = useCallback(async (code: string): Promise<boolean> => {
    try {
      await request('/api/admin/verify', { method: 'POST', adminCode: code });
    } catch {
      return false;
    }
    localStorage.setItem(STORAGE_KEY, code);
    setAdminCode(code);
    return true;
  }, []);

  const lockAdmin = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setAdminCode(null);
  }, []);

  return { isAdmin, adminCode, unlockAdmin, lockAdmin };
}
