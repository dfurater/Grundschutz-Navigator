import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { SCOPE_DOCS_ONLY, SCOPE_FULL, SCOPE_MANIFEST_ONLY } from './ci-scope.mjs';
import { CI_ONLY, PREFLIGHT_STEPS, runSteps } from './preflight.mjs';

function scriptsFor(scope: string) {
  const called: string[] = [];
  runSteps(scope, (script: string) => called.push(script) > 0);
  return called;
}

describe('preflight', () => {
  it('classifies every npm script of the validate workflow', () => {
    const workflow = readFileSync('.github/workflows/validate.yml', 'utf8');
    const commands = workflow.replace(/^\s*#.*$/gm, '');
    const ciScripts = [...commands.matchAll(/npm run ([\w:-]+)/g)].map((match) => match[1]);
    const local = PREFLIGHT_STEPS.map((step) => step.script);

    expect(ciScripts).toContain('lint');
    expect(ciScripts.filter((script) => !local.includes(script)).sort()).toEqual(Object.keys(CI_ONLY).sort());
    expect(local.filter((script) => !ciScripts.includes(script))).toEqual(['check:duplication']);
  });

  it('skips the same steps as the CI scope', () => {
    expect(scriptsFor(SCOPE_FULL)).toEqual(PREFLIGHT_STEPS.map((step) => step.script));
    expect(scriptsFor(SCOPE_MANIFEST_ONLY)).not.toContain('test:browser');
    expect(scriptsFor(SCOPE_MANIFEST_ONLY)).toContain('build');
    expect(scriptsFor(SCOPE_DOCS_ONLY)).not.toContain('build');
    expect(scriptsFor(SCOPE_DOCS_ONLY)).toContain('test:coverage');
  });

  it('continues after a failure and names every failed step', () => {
    const called: string[] = [];
    const failed = runSteps(SCOPE_FULL, (script: string) => {
      called.push(script);
      return script !== 'lint' && script !== 'build';
    });

    expect(failed).toEqual(['lint', 'build']);
    expect(called).toHaveLength(PREFLIGHT_STEPS.length);
  });
});
