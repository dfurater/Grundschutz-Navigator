import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { symlink, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { jobScopes } from '../src/test/workflowFixtures';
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

    const jobs = jobScopes(workflow);
    expect(listNpmScripts(jobs.get('guard')!)).toEqual([
      'verify-node-version', 'verify-oscal-schemas', 'review-policy:check', 'verify-documented-versions', 'lint',
    ]);
    expect(listNpmScripts(jobs.get('coverage')!)).toEqual(['test:coverage']);
    expect(listNpmScripts(jobs.get('execution')!)).toEqual([
      'test:profile-resolution', 'verify-upstream-oscal', 'test:browser', 'test:browser:egress-negative',
      'test:browser:visual', 'build', 'check:deployment-manifest',
    ]);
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
      if (process.argv[3] === 'lint' && process.env.DURING_LINT) {
        require('node:child_process').execSync(process.env.DURING_LINT, { stdio: 'inherit' });
      }
    `);
    const run = (args: string[], env: Record<string, string> = {}) => spawnSync(
      process.execPath,
      [resolve('scripts/preflight.mjs'), ...args],
      { cwd: fixture.work, encoding: 'utf8', env: { ...process.env, npm_execpath: npm, ...env } },
    );
    return { ...fixture, stamp, run, readCalls: () => readFileSync(calls, 'utf8').trim().split(' ') };
  }

  it('records the tree of a clean documentation commit and skips the build', async () => {
    const { run, stamp, readCalls, git } = await setUp();

    expect(run(['--base', 'main']).status).toBe(0);
    expect(readCalls()).toEqual(scriptsFor(SCOPE_DOCS_ONLY));
    expect(readFileSync(stamp, 'utf8').trim()).toBe((await git(['rev-parse', 'HEAD^{tree}'])).stdout.trim());
  });

  it('runs the full scope for a README type change', async () => {
    const { run, commit, work, readCalls } = await setUp();
    const readme = join(work, 'README.md');
    await unlink(readme);
    await symlink('docs/a.md', readme);
    await commit('README symlink');
    expect(run(['--base', 'HEAD^']).status).toBe(0);
    expect(readCalls()).toEqual(scriptsFor(SCOPE_FULL));
  });

  it('uses origin/develop by default and withholds the record if lint adds a file', async () => {
    const { run, stamp, work } = await setUp();
    const result = run([], { DURING_LINT: 'echo x > extra.test.ts' });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Preflight gegen origin/develop');
    expect(existsSync(join(work, 'extra.test.ts'))).toBe(true);
    expect(existsSync(stamp)).toBe(false);
  });

  it('runs the full scope without a record when an untracked file is present', async () => {
    const { run, stamp, readCalls, work } = await setUp();
    await writeFile(join(work, 'extra.test.ts'), '');

    expect(run(['--base', 'main']).status).toBe(0);
    expect(readCalls()).toEqual(scriptsFor(SCOPE_FULL));
    expect(existsSync(stamp)).toBe(false);
  });

  it.each([
    { change: 'the untracked file from the start is removed', untracked: true, command: 'rm extra.test.ts' },
    { change: 'HEAD gets a different tree', untracked: false, command: 'git rm --quiet docs/a.md && git commit --quiet -m x' },
  ])('leaves no record when $change during the run', async ({ untracked, command }) => {
    const { run, stamp, work, git } = await setUp();
    if (untracked) await writeFile(join(work, 'extra.test.ts'), '');

    expect(run(['--base', 'main'], { DURING_LINT: command }).status).toBe(0);
    expect((await git(['status', '--porcelain'])).stdout).toBe('');
    expect(existsSync(stamp)).toBe(false);
  });

  it('fails with the names of the failed steps and drops the old record', async () => {
    const { run, stamp } = await setUp();
    const result = run(['--base', 'main'], { DURING_LINT: 'exit 1' });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Preflight fehlgeschlagen: lint');
    expect(existsSync(stamp)).toBe(false);
  });

  it.each([
    { args: ['--base', 'origin/fehlt'], env: {}, message: 'Vergleichsbasis origin/fehlt fehlt lokal' },
    { args: ['--base'], env: {}, message: 'Aufruf: npm run preflight -- --base <Ref>' },
    { args: [], env: { npm_execpath: '' }, message: 'Aufruf: npm run preflight' },
  ])('drops the old record and stops with "$message"', async ({ args, env, message }) => {
    const { run, stamp } = await setUp();
    const result = run(args, env);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
    expect(existsSync(stamp)).toBe(false);
  });
});
