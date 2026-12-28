/** Optionaler lokaler Mutationstest (GSPP-859), gestartet über `npm run test:mutation`. */
export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  vitest: { configFile: 'scripts/vitest.mutation.config.ts' },
  mutate: ['src/domain/oscalDiagnostics.ts'],
  concurrency: 1,
  coverageAnalysis: 'perTest',
  reporters: ['json'],
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
};
