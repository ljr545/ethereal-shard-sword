import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: process.env.VITE_BASE || '/',
  server: {
    port: 5173,
    open: false,
    watch: {
      ignored: ['**/portfolio/**', '**/renders/**', '**/pipeline/**', '**/blender_export/**'],
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
  },
});
