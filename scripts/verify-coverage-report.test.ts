import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createRepositoryFixture } from '../src/test/workflowFixtures';

const directories = new Set<string>();
const fixture = createRepositoryFixture(directories, 'coverage-check-');
afterEach(() => {
  for (const dir of directories) rmSync(dir, { recursive: true, force: true });
  directories.clear();
});

const loc = { start: { line: 2 } };
const empty = { statementMap: {}, s: {}, fnMap: {}, f: {}, branchMap: {}, b: {} };
const report = {
  'a.ts': {
    statementMap: [loc, loc], s: [1, 3], fnMap: [{ name: 'f', decl: loc }], f: [1],
    branchMap: [{ loc, locations: [loc, loc] }], b: [[1, 0]],
  },
  'b.ts': empty,
};
const first = `TN:
SF:a.ts
FN:2,f
FNF:1
FNH:1
FNDA:1,f
DA:2,3
LF:1
LH:1
BRDA:2,0,0,1
BRDA:2,0,1,0
BRF:2
BRH:1
end_of_record
`;
const valid = first + `TN:
SF:b.ts
FNF:0
FNH:0
LF:0
LH:0
BRF:0
BRH:0
end_of_record
`;

async function check(lcov: string | null, json: object | null = report) {
  const cwd = await fixture({
    ...(lcov === null ? {} : { 'coverage/lcov.info': lcov }),
    ...(json === null ? {} : { 'coverage/coverage-final.json': JSON.stringify(json) }),
  });
  return spawnSync(process.execPath, [resolve('scripts/verify-coverage-report.mjs')], {
    cwd, encoding: 'utf8',
  });
}

it('accepts zero lines, merges same-line statements and hashes the validated bytes', async () => {
  const result = await check(valid);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe('digest=' + createHash('sha256').update(valid).digest('hex'));
});

it.each([
  valid.replace('TN:', 'XX:'), valid.replace('SF:', 'XX:'),
  null, '', first, valid.slice(0, -4), valid + first, valid.replace('b.ts', './a.ts'),
  ...['FN:2,f', 'FNDA:1,f', 'DA:2,3', 'BRDA:2,0,1,0', 'LF:1', 'LH:1', 'FNF:1', 'FNH:1', 'BRF:2', 'BRH:1']
    .map((field) => valid.replace(field, field + '0')),
  valid.replace('DA:2,3\n', ''), valid.replace('BRDA:2,0,0,1\n', ''), valid.replace('FNDA:1,f\n', ''),
])('rejects missing, duplicate, incomplete or divergent LCOV #%#', async (lcov) => {
  const result = await check(lcov);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
});

it.each([null, {}])('requires nonempty JSON #%#', async (json) => {
  expect((await check(valid, json)).status).toBe(1);
});

it('rejects swapped line hits even when all totals match', async () => {
  const json = {
    ...report,
    'a.ts': { ...report['a.ts'], statementMap: [loc, { start: { line: 20 } }], s: [1, 0] },
  };
  const matching = valid.replace('DA:2,3\nLF:1', 'DA:2,1\nDA:20,0\nLF:2');
  expect((await check(matching, json)).status).toBe(0);
  const swapped = matching.replace('DA:2,1\nDA:20,0', 'DA:2,0\nDA:20,1');
  const result = await check(swapped, json);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
});

it('uses the function location when the declaration is absent', async () => {
  const json = { ...report, 'a.ts': { ...report['a.ts'], fnMap: [{ name: 'f', loc }] } };
  expect((await check(valid, json)).status).toBe(0);
});

it.each([
  ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1].map(value => ({
    ...report, 'a.ts': { ...report['a.ts'], s: [value, 3] },
  })),
  { ...report, 'a.ts': { ...report['a.ts'], branchMap: [{ loc, locations: [loc] }] } },
  { ...report, './b.ts': empty },
])('rejects invalid counts, mismatched branches and colliding JSON paths #%#', async (json) => {
  const result = await check(valid, json);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
});

it('rejects a matching pair with an empty normalized source path', async () => {
  const result = await check(valid.replace('SF:b.ts', 'SF:.'), { 'a.ts': report['a.ts'], '.': empty });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
});

it('withholds the digest if LCOV omits an entire uncovered file', async () => {
  const json = { ...report, 'b.ts': { ...empty, statementMap: [loc], s: [0] } };
  const complete = valid.replace('LF:0', 'DA:2,0\nLF:1');
  expect((await check(complete, json)).status).toBe(0);
  const result = await check(first, json);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
});
