import { defineConfig } from 'vitest/config';

// Der Doku-Guard läuft ohne Katalog und damit ohne das globale Produkt-Setup.
export default defineConfig({
  test: { include: ['scripts/architecture-tree.test.ts', 'scripts/eslintScopeDocs.test.ts'] },
});
