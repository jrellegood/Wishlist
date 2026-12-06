import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';

// `npm run dev` runs the React app AND the Worker + a local D1 database in one process.
export default defineConfig({
  plugins: [react(), cloudflare()],
});
