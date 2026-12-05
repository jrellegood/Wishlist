export interface Env {
  DB: D1Database;
  /** Secret: full admin access. */
  ADMIN_CODE: string;
  /** Secret: lets guests mark gifts as purchased. */
  PURCHASE_CODE: string;
  ASSETS?: Fetcher;
}
