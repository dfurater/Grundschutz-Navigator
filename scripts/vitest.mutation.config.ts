import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/** Isolierte Node-Konfiguration des optionalen Mutationstests (GSPP-859). */
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['src/domain/oscalDiagnostics.test.ts'],
  },
});
