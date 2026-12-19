import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { commitOnLine, createBranchLineFixture, createFixtureRegistry, seedBothLines } from './branchLineFixtures';
import { SCOPE_DOCS_ONLY, SCOPE_FULL, SCOPE_MANIFEST_ONLY } from './ci-scope.mjs';
import { CI_ONLY, PREFLIGHT_STEPS, runSteps } from './preflight.mjs';

function scriptsFor(scope: string) {
  const called: string[] = [];
  runSteps(scope, (script: string) => called.push(script) > 0);
  return called;
}

function listNpmScripts(workflow: string) {
  const commands = workflow.replace(/^[ \t]*#.*$/gm, '').replaceAll('\\\n', ' ');
  return [...commands.matchAll(/npm run\s+([\w:-]+)/g)].map((match) => match[1]);
}

describe('preflight', () => {
  it('classifies every npm script of the validate workflow', () => {
    const workflow = readFileSync('.github/workflows/validate.yml', 'utf8');
    const ciScripts = listNpmScripts(workflow);
    const local = PREFLIGHT_STEPS.map((step) => step.script);

    expect(ciScripts).toContain('lint');
    expect(ciScripts.filter((script) => !local.includes(script)).sort()).toEqual(Object.keys(CI_ONLY).sort());
    expect(local.filter((script) => !ciScripts.includes(script))).toEqual(['check:duplication']);
  });

  it('reads an npm call that continues on the next line', () => {
    expect(listNpmScripts('run: |\n  npm run \\\n    test:qa\n  # npm run alt\n')).toEqual(['test:qa']);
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

describe('preflight command', () => {
  const registry = createFixtureRegistry();
  afterEach(() => registry.cleanup());

  /** Repository mit einem reinen Doku-Commit, einem alten Beleg und einem npm-Ersatz, der Aufrufe notiert. */
  async function setUp() {
    const fixture = await createBranchLineFixture(registry);
    await seedBothLines(fixture);
    await commitOnLine(fixture, 'develop', { path: 'docs/a.md', contents: 'x\n', message: 'docs: a' });
    const stamp = join(fixture.work, '.git/preflight-tree');
    const calls = join(fixture.root, 'calls.txt');
    const npm = join(fixture.root, 'npm.cjs');
    await writeFile(stamp, 'alt\n');
    await writeFile(npm, `
      require('node:fs').appendFileSync(${JSON.stringify(calls)}, process.argv[3] + ' ');
      process.exit(process.argv[3] === process.env.FAILING_SCRIPT ? 1 : 0);
    `);
    const run = (base: string, failingScript = '') => spawnSync(
      process.execPath,
      [resolve('scripts/preflight.mjs'), '--base', base],
      { cwd: fixture.work, encoding: 'utf8', env: { ...process.env, npm_execpath: npm, FAILING_SCRIPT: failingScript } },
    );
    return { ...fixture, stamp, run, readCalls: () => readFileSync(calls, 'utf8').trim().split(' ') };
  }

  it('records the tree of a clean documentation commit and skips the build', async () => {
    const { run, stamp, readCalls, git } = await setUp();

    expect(run('main').status).toBe(0);
    expect(readCalls()).toEqual(scriptsFor(SCOPE_DOCS_ONLY));
    expect(readFileSync(stamp, 'utf8').trim()).toBe((await git(['rev-parse', 'HEAD^{tree}'])).stdout.trim());
  });

  it('runs the full scope without a record when an untracked file is present', async () => {
    const { run, stamp, readCalls, work } = await setUp();
    await writeFile(join(work, 'extra.test.ts'), '');

    expect(run('main').status).toBe(0);
    expect(readCalls()).toEqual(scriptsFor(SCOPE_FULL));
    expect(existsSync(stamp)).toBe(false);
  });

  it('fails with the names of the failed steps and drops the old record', async () => {
    const { run, stamp } = await setUp();
    const result = run('main', 'lint');

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Preflight fehlgeschlagen: lint');
    expect(existsSync(stamp)).toBe(false);
  });

  it('drops the old record when the base is missing', async () => {
    const { run, stamp } = await setUp();
    const result = run('origin/fehlt');

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Vergleichsbasis origin/fehlt fehlt lokal');
    expect(existsSync(stamp)).toBe(false);
  });
});
