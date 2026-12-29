import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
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
    needs: ['guard', 'coverage', 'execution'], if: 'always()', 'runs-on': 'ubuntu-latest',
    'timeout-minutes': 5, steps: [{ name: expect.any(String), run: expect.any(String), env: {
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
  const triples = results.flatMap(a => results.flatMap(b => results.map(c => [a, b, c])));
  for (const triple of triples) {
    for (const scope of ['full', 'docs_only', 'manifest_only', '', 'other']) {
      cases.push([...triple, scope].join(':'));
      expected.push(triple.every(result => result === 'success') && scope !== '' && scope !== 'other' ? 'ok' : 'blocked');
    }
  }
  const run = spawnSync('bash', ['-c', `gate() {
${validate.steps[0].run}
}
while IFS=: read -r GUARD COVERAGE EXECUTION SCOPE; do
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
    expect(job.if).toBeUndefined();
    expect(job['runs-on']).toBe('ubuntu-latest');
    expect(job.env).toBeUndefined();
    expect(job.steps[0].with).toEqual({ 'persist-credentials': false });
    expect(job.steps.slice(0, 2)).toEqual(guard.steps.slice(0, 2));
  }
  expect(execution.steps.slice(0, 3)).toEqual(coverage.steps.slice(0, 3));
  expect(guard.steps.at(-2).id).toBe('scope');
  expect(guard.outputs).toEqual({ scope: '${{ steps.scope.outputs.scope }}' });
  expect(guard.steps.map(command)).toEqual([...setup, 'npm run verify-node-version',
    'npm run verify-oscal-schemas', 'npm run review-policy:check', 'npm run verify-documented-versions',
    'npm run lint', 'node scripts/ci-scope.mjs', expect.stringContaining('docker run --rm --network none')]);
  const audit = guard.steps.at(-1);
  expect(audit.run).toContain('${GITHUB_WORKSPACE}:/workspace:ro');
  expect(audit.run.trim()).toMatch(/"\$IMAGE" --offline --persona auditor --config \.github\/zizmor.yml \.$/);
  expect(JSON.stringify(audit)).not.toMatch(/token|secrets/i);
  expect(coverage.steps.map(command)).toEqual([...catalog, 'npm run test:coverage',
    'node scripts/verify-coverage-report.mjs >> "$GITHUB_OUTPUT"', 'actions/upload-artifact']);
  for (const step of [...guard.steps, ...coverage.steps]) expect(step.if).toBeUndefined();
  expect(execution.steps.map(command)).toEqual([...catalog, 'npm run test:profile-resolution',
    'actions/cache', 'npm run verify-upstream-oscal', 'actions/upload-artifact', 'actions/cache',
    './node_modules/.bin/playwright install chromium', 'npm run test:browser',
    'npm run test:browser:egress-negative', 'npm run test:browser:visual',
    'actions/upload-artifact', 'npm run build', 'npm run check:deployment-manifest -- --dist dist']);
  const build = "needs.guard.outputs.scope != 'docs_only'";
  const full = "needs.guard.outputs.scope == 'full'";
  expect(execution.steps.map((step: Step) => step.if)).toEqual([undefined, undefined, undefined,
    build, build, build, build, full, full, full, full, full, 'failure() && ' + full, build, build]);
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
    'actions/download-artifact', expect.any(String), 'SonarSource/sonarqube-scan-action']);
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
  for (const step of [download, verify, scan]) expect(step.if).toBe("steps.token.outputs.available == 'true'");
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
