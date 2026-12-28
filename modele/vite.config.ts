import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  // Unit tests run in plain Node: the Cloudflare plugin is only needed to serve and build the application.
  plugins: mode === 'test' ? [react()] : [react(), cloudflare()],
  test: { include: ['src/**/*.test.{ts,tsx}', 'worker/**/*.test.ts'] },
}));
