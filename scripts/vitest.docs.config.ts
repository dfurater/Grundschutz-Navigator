import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Der Doku-Guard läuft ohne Katalog und damit ohne das globale Produkt-Setup.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) },
  },
  test: {
    include: [
      'scripts/architecture-tree.test.ts',
      'scripts/eslintScopeDocs.test.ts',
      'src/domain/projectProps.contract.node.test.ts',
    ],
  },
});
