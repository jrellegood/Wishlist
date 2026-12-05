import { createApp } from './app';
import { runScheduled } from './cron';
import type { Env } from './env';
import { createEnricher } from './enrich';

const enrich = createEnricher();
const app = createApp({ enrich });

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      runScheduled(env, enrich).then(r => console.log('Scheduled enrichment finished', r)),
    );
  },
} satisfies ExportedHandler<Env>;
