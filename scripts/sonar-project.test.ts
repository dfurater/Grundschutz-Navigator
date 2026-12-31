import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('limits declaration exclusions to coverage and preserves analysis and CPD scope', () => {
  const properties = readFileSync('sonar-project.properties', 'utf8');
  const exclusions = properties
    .split(/\r?\n/)
    .filter((line) => /^\s*sonar\.(?:coverage\.|cpd\.)?exclusions(?:[\s=:]|$)/.test(line));
  expect(exclusions).toEqual([
    'sonar.exclusions=public/**,**/*.png',
    'sonar.cpd.exclusions=scripts/review-policy.rules.mjs',
    'sonar.coverage.exclusions=scripts/**,*.config.*,src/**/*.test.*,src/**/*.d.ts,src/**/*.d.mts,src/main.tsx,src/test/browser/**,src/test-setup.ts',
  ]);
});
