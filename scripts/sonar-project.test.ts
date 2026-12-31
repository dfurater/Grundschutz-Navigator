import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('limits declaration exclusions to coverage and preserves analysis and CPD scope', () => {
  const properties = readFileSync('sonar-project.properties', 'utf8');
  const entries = properties.split(/[\r\n]/).filter((line) => !/^[ \t\f]*[#!]/.test(line));
  // Escapes and continuations can hide a second assignment from the line filter.
  for (const entry of entries) expect(entry).not.toContain('\\');

  const exclusions = entries
    .filter((line) => /^\s*sonar\.(?:coverage\.|cpd\.)?exclusions(?:[\s=:]|$)/.test(line));
  expect(exclusions).toEqual([
    'sonar.exclusions=public/**,**/*.png',
    'sonar.cpd.exclusions=scripts/review-policy.rules.mjs',
    'sonar.coverage.exclusions=scripts/**,*.config.*,src/**/*.test.*,src/**/*.d.ts,src/**/*.d.mts,src/main.tsx,src/test/browser/**,src/test-setup.ts',
  ]);
});
