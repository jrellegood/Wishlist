import type { Context, MiddlewareHandler } from 'hono';
import type { Env } from './env';

const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;

export type Scope = 'admin' | 'purchase';

/** Constant-time string comparison (hashes first so length doesn't leak). */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

export function clientIp(c: Context): string {
  return c.req.header('cf-connecting-ip') ?? 'unknown';
}

export async function isThrottled(db: D1Database, scope: Scope, actor: string, now = Date.now()) {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM auth_failures WHERE scope = ?1 AND actor = ?2 AND ts > ?3')
    .bind(scope, actor, now - WINDOW_MS)
    .first<{ n: number }>();
  return (row?.n ?? 0) >= MAX_FAILURES;
}

export async function recordFailure(db: D1Database, scope: Scope, actor: string, now = Date.now()) {
  await db
    .prepare('INSERT INTO auth_failures (scope, actor, ts) VALUES (?1, ?2, ?3)')
    .bind(scope, actor, now)
    .run();
}

export async function pruneFailures(db: D1Database, now = Date.now()) {
  await db.prepare('DELETE FROM auth_failures WHERE ts < ?1').bind(now - WINDOW_MS).run();
}

/**
 * Checks `submitted` against `expected`, with per-IP throttling of failures.
 * Fails closed when the secret is not configured.
 * Returns 'ok' | 'invalid' | 'throttled'.
 */
export async function checkCode(
  c: Context<{ Bindings: Env }>,
  scope: Scope,
  submitted: string,
  expected: string | undefined,
): Promise<'ok' | 'invalid' | 'throttled'> {
  const actor = clientIp(c);
  if (await isThrottled(c.env.DB, scope, actor)) return 'throttled';
  if (!expected || !submitted || !(await safeEqual(submitted, expected))) {
    await recordFailure(c.env.DB, scope, actor);
    return 'invalid';
  }
  return 'ok';
}

export const requireAdmin: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const header = c.req.header('authorization') ?? '';
  const submitted = header.startsWith('Bearer ') ? header.slice(7) : '';
  const result = await checkCode(c, 'admin', submitted, c.env.ADMIN_CODE);
  if (result === 'throttled') return c.json({ error: 'Too many attempts. Try again later.' }, 429);
  if (result === 'invalid') return c.json({ error: 'Unauthorized' }, 401);
  await next();
};
