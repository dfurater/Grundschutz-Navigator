/** Optionaler lokaler Mutationstest (GSPP-859), gestartet über `npm run test:mutation`. */
export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  vitest: { configFile: 'scripts/vitest.mutation.config.ts' },
  mutate: ['src/domain/oscalDiagnostics.ts'],
  // Die Sandbox erhält nur die Dateien, die dieser Lauf braucht.
  ignorePatterns: [
    '**',
    '!src/domain/oscalDiagnostics.ts',
    '!src/domain/oscalDiagnostics.test.ts',
    '!scripts/vitest.mutation.config.ts',
    '!package.json',
    '!tsconfig.json',
    '!tsconfig.app.json',
    '!tsconfig.node.json',
  ],
  concurrency: 1,
  coverageAnalysis: 'perTest',
  reporters: ['json'],
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  // `.stryker-tmp/` selbst legt `mutation-test.mjs` als Laufsperre an.
  tempDirName: '.stryker-tmp/sandbox',
  cleanTempDir: 'always',
};
