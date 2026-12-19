import { spawnSync } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createBranchLineFixture, createFixtureRegistry } from './branchLineFixtures';
import { listLineNumbers, measureNewDuplication, parseAddedLines, readCpdExclusions } from './check-duplication.mjs';

describe('parseAddedLines', () => {
  it('collects added line numbers per file and skips deletions', () => {
    const diff = [
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -3,0 +4,2 @@ function x() {',
      '+one',
      '+two',
      '@@ -9 +11 @@',
      '-old',
      '+new',
      '--- a/src/gone.ts',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
    ].join('\n');

    expect([...parseAddedLines(diff)]).toEqual([['src/a.ts', [4, 5, 11]]]);
  });

  it('treats hunk content that looks like a file header as content', () => {
    const diff = [
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1 +1,2 @@',
      '--- b/old.ts',
      '\\ No newline at end of file',
      '+++ b/fake.ts',
      '+x',
      '@@ -8,0 +10 @@',
      '+y',
    ].join('\n');

    expect([...parseAddedLines(diff)]).toEqual([['src/a.ts', [1, 2, 10]]]);
  });

  it('reads paths with spaces and rejects quoted paths', () => {
    expect([...parseAddedLines('+++ b/src/a b.ts\t\n@@ -0,0 +1 @@\n+x')]).toEqual([['src/a b.ts', [1]]]);
    expect(() => parseAddedLines('+++ "b/src/a\\tb.ts"\n@@ -0,0 +1 @@\n+x')).toThrow('Sonderzeichen');
  });
});

describe('listLineNumbers', () => {
  it('ignores the trailing newline and counts no line for an empty file', () => {
    expect(listLineNumbers('')).toEqual([]);
    expect(listLineNumbers('x\n')).toEqual([1]);
    expect(listLineNumbers('x\n\ny')).toEqual([1, 2, 3]);
  });
});

describe('measureNewDuplication', () => {
  const duplicates = [
    { firstFile: { name: 'src/a.ts', start: 4, end: 14 }, secondFile: { name: 'src/b.ts', start: 1, end: 11 } },
    { firstFile: { name: 'src/a.ts', start: 10, end: 20 }, secondFile: { name: 'src/c.ts', start: 1, end: 11 } },
  ];

  it('counts each added line once and ignores duplicates outside the change', () => {
    const added = new Map([['src/a.ts', [12, 13, 30, 31]], ['src/d.ts', [1, 2, 3, 4]]]);

    expect(measureNewDuplication(added, duplicates)).toEqual({
      newLines: 8,
      duplicatedLines: 2,
      percent: 25,
      findings: ['src/a.ts:4-14 = src/b.ts:1-11', 'src/a.ts:10-20 = src/c.ts:1-11'],
    });
  });

  it('reports zero percent for an empty change', () => {
    expect(measureNewDuplication(new Map(), duplicates).percent).toBe(0);
  });
});

describe('readCpdExclusions', () => {
  it('reads the list from the Sonar configuration', () => {
    expect(readCpdExclusions('a=b\nsonar.cpd.exclusions=x.mjs, y/**\n')).toEqual(['x.mjs', 'y/**']);
    expect(readCpdExclusions('a=b\n')).toEqual([]);
  });
});

describe('check-duplication command', () => {
  const registry = createFixtureRegistry();
  afterEach(() => registry.cleanup());

  it.each([
    { duplicated: 3, status: 0, hint: false },
    { duplicated: 4, status: 0, hint: true },
    { duplicated: 5, status: 1, hint: false },
  ])('measures untracked files and ends with $status at $duplicated percent', async ({ duplicated, status, hint }) => {
    const { work, commit } = await createBranchLineFixture(registry);
    await writeFile(join(work, '.gitignore'), 'node_modules\n');
    await writeFile(join(work, 'sonar-project.properties'), 'sonar.cpd.exclusions=src/skip.ts\n');
    await commit('chore: Ausgangsstand');

    const lines = 'x\n'.repeat(100);
    await mkdir(join(work, 'src'));
    await writeFile(join(work, 'src/new.ts'), lines);
    await writeFile(join(work, 'src/skip.ts'), lines);
    await writeFile(join(work, 'src/empty.ts'), '');
    await symlink('new.ts', join(work, 'src/link.ts'));

    const report = {
      duplicates: [{
        firstFile: { name: 'src/new.ts', start: 1, end: duplicated },
        secondFile: { name: 'src/old.ts', start: 1, end: duplicated },
      }],
    };
    await mkdir(join(work, 'node_modules/jscpd'), { recursive: true });
    await writeFile(join(work, 'node_modules/jscpd/run-jscpd.js'), `
      const output = process.argv[process.argv.indexOf('--output') + 1];
      require('node:fs').writeFileSync(output + '/jscpd-report.json', ${JSON.stringify(JSON.stringify(report))});
    `);

    const result = spawnSync(process.execPath, [resolve('scripts/check-duplication.mjs')], {
      cwd: work,
      encoding: 'utf8',
      env: { ...process.env, PREFLIGHT_BASE: 'main' },
    });

    expect(result.stdout).toContain(`${duplicated}.0 % (${duplicated} von 100 Zeilen gegenüber main)`);
    expect(result.stdout.includes('Hinweis: nahe an')).toBe(hint);
    expect(result.status).toBe(status);
  });
});
