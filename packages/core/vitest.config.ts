import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // node:sqlite is a newer Node builtin Vite 5 doesn't auto-externalize.
    server: { deps: { external: [/node:sqlite/] } },
  },
  ssr: { external: ['node:sqlite'] },
});
