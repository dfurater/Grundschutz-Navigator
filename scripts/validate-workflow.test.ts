import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createBranchLineFixture, createFixtureRegistry } from './branchLineFixtures';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import docsConfig from './vitest.docs.config';
import viteConfig from '../vite.config';
import { createRepositoryFixture } from '../src/test/workflowFixtures';

const workflow = parse(readFileSync('.github/workflows/validate.yml', 'utf8'));
const { guard, coverage, execution, validate, sonarqube } = workflow.jobs;

it('keeps the required context unconditional and read-only', () => {
  expect(workflow.on).toEqual({
    pull_request: { branches: ['main', 'develop'], types: ['opened', 'reopened', 'synchronize'] },
    workflow_dispatch: null,
  });
  expect(workflow.concurrency).toEqual({
    group: '${{ github.workflow }}-${{ github.ref }}',
    'cancel-in-progress': "${{ github.event_name == 'pull_request' }}",
  });
  expect(workflow.permissions).toEqual({ contents: 'read' });
  expect(JSON.stringify(workflow.jobs)).not.toMatch(/continue-on-error|permissions|strategy/);
  expect(validate).toEqual({
    needs: ['guard', 'coverage', 'execution', 'sonarqube'], if: 'always()', 'runs-on': 'ubuntu-latest',
    'timeout-minutes': 5, steps: [{ name: expect.any(String), run: expect.any(String), env: {
      EVENT: '${{ github.event_name }}', SONAR: '${{ needs.sonarqube.result }}',
      GATE: '${{ needs.sonarqube.outputs.gate }}',
      GUARD: '${{ needs.guard.result }}', COVERAGE: '${{ needs.coverage.result }}',
      EXECUTION: '${{ needs.execution.result }}', SCOPE: '${{ needs.guard.outputs.scope }}',
    } }],
  });
  expect(JSON.stringify(validate)).not.toContain('secrets.');
});

it('executes the actual aggregator across all result and scope combinations', () => {
  const results = ['success', 'failure', 'cancelled', 'skipped', '', 'unknown'];
  const cases: string[] = [];
  const expected: string[] = [];
  const allowed = new Set([
    'pull_request:docs_only:success:skipped:skipped:skipped:',
    'pull_request:full:success:success:success:success:passed',
    'pull_request:manifest_only:success:success:success:success:passed',
    'workflow_dispatch:full:success:success:success:skipped:',
  ]);
  const pair = results.flatMap(a => results.map(b => a + ':' + b));
  for (const row of allowed) {
    const [event, scope, , , , , gate] = row.split(':');
    for (const first of pair) {
      for (const last of pair) cases.push([event, scope, first, last, gate].join(':'));
    }
    for (const index of [0, 1, 6]) {
      for (const value of ['', 'unknown', 'failed', 'passed', 'pull_request', 'workflow_dispatch', 'docs_only', 'manifest_only', 'full']) {
        const fields = row.split(':');
        fields[index] = value;
        cases.push(fields.join(':'));
      }
    }
  }
  for (const row of cases) expected.push(allowed.has(row) ? 'ok' : 'blocked');
  const run = spawnSync('bash', ['-c', `gate() {
${validate.steps[0].run}
}
while IFS=: read -r EVENT SCOPE GUARD COVERAGE EXECUTION SONAR GATE; do
  if gate; then echo ok; else echo blocked; fi
done`], { input: cases.join('\n') + '\n', encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout.trim().split('\n')).toEqual(expected);
});

type Step = { uses?: string; run?: string; if?: string };
const command = (step: Step) => step.uses?.split('@')[0] ?? step.run;
const setup = ['actions/checkout', '$/.github/actions/setup-node-env'];
const catalog = [...setup, '$/.github/actions/fetch-pinned-catalog'];

it('requires a clean guard and identical checkout before each independent catalog fetch', () => {
  for (const job of [guard, coverage, execution]) {
    expect(job.needs).toEqual(job === guard ? undefined : 'guard');
    expect(job.if).toBe(job === guard ? undefined : "needs.guard.outputs.scope != 'docs_only'");
    expect(job['runs-on']).toBe('ubuntu-latest');
    expect(job.env).toBeUndefined();
    expect(job.steps[0].with).toEqual({ 'persist-credentials': false });
    expect(job.steps.slice(0, 2)).toEqual(guard.steps.slice(0, 2));
  }
  expect(execution.steps.slice(0, 3)).toEqual(coverage.steps.slice(0, 3));
  expect(guard.steps.at(-4).id).toBe('scope');
  expect(guard.outputs).toEqual({ scope: '${{ steps.scope.outputs.scope }}' });
  expect(guard.steps.map(command)).toEqual([...setup, 'npm run verify-node-version',
    'npm run verify-oscal-schemas', 'npm run review-policy:check', 'npm run verify-documented-versions',
    expect.stringContaining('node "$scope_dir/ci-scope.mjs"'), './node_modules/.bin/vitest run --config scripts/vitest.docs.config.ts',
    'npm run lint', expect.stringContaining('docker run --rm --network none')]);
  expect(docsConfig).toMatchObject({
    test: { include: ['scripts/architecture-tree.test.ts', 'scripts/eslintScopeDocs.test.ts', 'src/domain/projectProps.contract.node.test.ts'] },
  });
  const audit = guard.steps.at(-1);
  expect(audit.run).toContain('${GITHUB_WORKSPACE}:/workspace:ro');
  expect(audit.run.trim()).toMatch(/"\$IMAGE" --offline --persona auditor --config \.github\/zizmor.yml \.$/);
  expect(JSON.stringify(audit)).not.toMatch(/token|secrets/i);
  expect(coverage.steps.map(command)).toEqual([...catalog, 'npm run test:coverage',
    'node scripts/verify-coverage-report.mjs >> "$GITHUB_OUTPUT"', 'actions/upload-artifact']);
  for (const step of [...guard.steps.slice(0, -3), ...coverage.steps]) expect(step.if).toBeUndefined();
  expect(guard.steps.slice(-3).map((step: Step) => step.if)).toEqual([
    "steps.scope.outputs.scope == 'docs_only'", "steps.scope.outputs.scope != 'docs_only'",
    "steps.scope.outputs.scope != 'docs_only'",
  ]);
  expect(execution.steps.map(command)).toEqual([...catalog, 'npm run test:profile-resolution',
    'actions/cache', 'npm run verify-upstream-oscal', 'actions/upload-artifact', 'actions/cache',
    './node_modules/.bin/playwright install chromium', 'npm run test:browser',
    'npm run test:browser:egress-negative', 'npm run test:browser:visual',
    'actions/upload-artifact', 'npm run build', 'npm run check:deployment-manifest -- --dist dist']);
  const full = "needs.guard.outputs.scope == 'full'";
  expect(execution.steps.map((step: Step) => step.if)).toEqual([undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, full, full, full, full, full, 'failure() && ' + full, undefined, undefined]);
});

it('binds the scanner to the verified report from this run and isolates the token', async () => {
  expect(coverage.outputs).toEqual({ digest: '${{ steps.report.outputs.digest }}' });
  expect(coverage.steps.at(-2).id).toBe('report');
  expect(coverage.steps.at(-1).with).toEqual({
    name: 'coverage-lcov', path: 'coverage/lcov.info', 'if-no-files-found': 'error', 'retention-days': 7,
  });
  expect(sonarqube.needs).toBe('coverage');
  expect(sonarqube.if).toBe("github.event_name == 'pull_request'");
  expect(sonarqube.steps.map(command)).toEqual(['actions/checkout', 'node scripts/sonar-token-guard.mjs',
    'actions/download-artifact', expect.any(String), 'SonarSource/sonarqube-scan-action', expect.any(String)]);
  const [checkout, token, download, verify, scan] = sonarqube.steps;
  expect(checkout.with).toEqual({ 'fetch-depth': 0, 'persist-credentials': false });
  expect(token.id).toBe('token');
  expect(token.if).toBeUndefined();
  expect(token.env).toEqual({
    SONAR_TOKEN_AVAILABLE: "${{ secrets.SONAR_CI != '' }}",
    IS_FORK: "${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository }}",
  });
  expect(JSON.stringify(workflow).match(/secrets\./g)).toHaveLength(2);
  expect(scan.env).toEqual({ SONAR_TOKEN: '${{ secrets.SONAR_CI }}' });
  for (const step of [download, verify]) expect(step.if).toBe("steps.token.outputs.available == 'true'");
  expect(scan.if).toBe("github.event.pull_request.head.repo.full_name == github.repository && steps.token.outputs.available == 'true'");
  expect(download.with).toEqual({ name: 'coverage-lcov', path: 'coverage' });
  expect(verify.env).toEqual({ EXPECTED: '${{ needs.coverage.outputs.digest }}' });
  const cwd = await createRepositoryFixture(new Set(), 'lcov-')({ 'coverage/lcov.info': 'original' });
  try {
    for (const bytes of ['original', 'changed']) {
      const result = spawnSync('bash', ['-e', '-c', verify.run], {
        cwd, env: { PATH: process.env.PATH, EXPECTED: createHash('sha256').update(bytes).digest('hex') },
      });
      expect(result.status).toBe(bytes === 'original' ? 0 : 1);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

it('runs both projects together with the required coverage thresholds', async () => {
  const config = typeof viteConfig === 'function'
    ? await viteConfig({ command: 'serve', mode: 'test', isPreview: false, isSsrBuild: false })
    : await viteConfig;
  expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts['test:coverage']).toBe('vitest run --coverage');
  expect(config.test?.projects).toMatchObject([{ test: { name: 'node' } }, { test: { name: 'jsdom' } }]);
  expect(config.test?.coverage).toMatchObject({
    reporter: ['text', 'html', 'clover', 'json', 'lcov'],
    thresholds: {
      lines: 87, branches: 77, functions: 88, statements: 85,
      'src/domain/**': { lines: 86, branches: 70, functions: 91, statements: 82 },
      'src/adapters/**': { lines: 94, branches: 92, functions: 95, statements: 94 },
    },
  });
});

function checkScanner(job: typeof sonarqube) {
  const scan = job.steps.at(-2);
  expect(scan.id).toBe('scan');
  expect(scan.with).toEqual({ args: '-Dsonar.qualitygate.wait=true -Dsonar.qualitygate.timeout=300' });
  expect(scan['continue-on-error']).toBeUndefined();
  expect(job.steps.at(-1)).toEqual({
    name: expect.any(String), id: 'proof', if: "steps.scan.outcome == 'success'",
    run: 'echo "gate=passed" >> "$GITHUB_OUTPUT"',
  });
  expect(job.outputs).toEqual({ gate: '${{ steps.proof.outputs.gate }}' });
}

it('rejects scanner mutations that could report a green job without a green gate', () => {
  checkScanner(sonarqube);
  for (const args of ['-Dsonar.qualitygate.timeout=300', '-Dsonar.qualitygate.wait=true']) {
    const copy = structuredClone(sonarqube);
    copy.steps.at(-2).with.args = args;
    expect(() => checkScanner(copy)).toThrow();
  }
  const ignored = structuredClone(sonarqube);
  ignored.steps.at(-2)['continue-on-error'] = true;
  expect(() => checkScanner(ignored)).toThrow();
  const skipped = structuredClone(sonarqube);
  skipped.steps.at(-1).if = 'success()';
  expect(() => checkScanner(skipped)).toThrow();
  expect(() => checkScanner({ ...sonarqube, outputs: {} })).toThrow();
});

it('runs the base scope scripts even when a PR replaces the classifier', async () => {
  const registry = createFixtureRegistry();
  try {
    const { work, root, commit, run } = await createBranchLineFixture(registry);
    mkdirSync(join(work, 'scripts'));
    for (const file of ['scripts/ci-scope.mjs', 'scripts/git-changed-files.mjs']) {
      writeFileSync(join(work, file), readFileSync(file));
    }
    const base = await commit('base');
    const scope = async (head: string) => {
      await run('push', 'origin', 'main');
      const output = join(root, head);
      const result = spawnSync('bash', ['-e', '-c', guard.steps.at(-4).run], {
        cwd: work, encoding: 'utf8',
        env: { PATH: process.env.PATH, RUNNER_TEMP: root, GITHUB_OUTPUT: output, PR_BASE_SHA: base, PR_HEAD_SHA: head },
      });
      expect(result.status, result.stderr).toBe(0);
      return readFileSync(output, 'utf8').trim();
    };
    writeFileSync(join(work, 'README.md'), 'docs');
    expect(await scope(await commit('docs'))).toBe('scope=docs_only');
    writeFileSync(join(work, 'scripts/ci-scope.mjs'), 'throw new Error("PR classifier executed")');
    expect(await scope(await commit('changed classifier'))).toBe('scope=full');
  } finally {
    await registry.cleanup();
  }
});
