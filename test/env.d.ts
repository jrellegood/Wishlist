declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    ADMIN_CODE: string;
    PURCHASE_CODE: string;
    TEST_MIGRATIONS: import('cloudflare:test').D1Migration[];
  }
}
