import { env } from 'cloudflare:workers';
import { applyD1Migrations } from 'cloudflare:test';

// Applied once per test file; tests clean tables in beforeEach.
await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: never[] }).TEST_MIGRATIONS);
