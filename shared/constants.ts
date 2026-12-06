// Single source of truth for enums shared by the Worker (validation) and the frontend (types).
export const CATEGORIES = ['tech', 'home', 'games', 'clothing', 'books', 'fitness', 'other'] as const;
export const PRIORITIES = ['high', 'medium', 'low'] as const;
