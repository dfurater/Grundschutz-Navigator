import { spawnSync } from 'node:child_process';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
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

  it('matches both Windows report paths against Git paths', () => {
    const result = measureNewDuplication(new Map([['src/a.ts', [1]], ['src/b.ts', [2]]]), [{
      firstFile: { name: 'src\\a.ts', start: 1, end: 10 },
      secondFile: { name: 'src\\b.ts', start: 2, end: 11 },
    }]);
    expect(result.duplicatedLines).toBe(2);
    expect(result.findings).toContain('src/a.ts:1-10 = src/b.ts:2-11');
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

  const lines = 'x\n'.repeat(100);

  /** Repository mit einem Ausschluss und einem Ersatz für jscpd, der `scanner` ausführt. */
  async function setUp(scanner: string) {
    const fixture = await createBranchLineFixture(registry);
    const { root, work, commit } = fixture;
    const temp = join(root, 'temp');
    await mkdir(temp);
    await mkdir(join(work, 'src'));
    await mkdir(join(work, 'node_modules/jscpd'), { recursive: true });
    await writeFile(join(work, '.gitignore'), 'node_modules\n');
    await writeFile(join(work, 'sonar-project.properties'), 'sonar.cpd.exclusions=src/skip.ts\n');
    await writeFile(join(work, 'node_modules/jscpd/run-jscpd.js'), scanner);
    await commit('chore: Ausgangsstand');
    await fixture.run('switch', '--quiet', '--create', 'develop');
    const run = () => spawnSync(process.execPath, [resolve('scripts/check-duplication.mjs')], {
      cwd: work,
      encoding: 'utf8',
      env: { ...process.env, PREFLIGHT_BASE: 'main', TMPDIR: temp, TEMP: temp, TMP: temp },
    });
    return { work, commit, temp, run };
  }

  // macOS legt beim Aufruf von /usr/bin/git zusätzlich xcrun_db in TMPDIR an.
  async function scannerDirectories(temp: string) {
    return (await readdir(temp)).filter((name) => name.startsWith('gspp-duplication-'));
  }

  const reportDuplicate = (duplicated: number) => {
    const report = {
      duplicates: [{
        firstFile: { name: 'src/new.ts', start: 1, end: duplicated },
        secondFile: { name: 'src/old.ts', start: 1, end: duplicated },
      }],
    };
    return `
      if (!process.argv[process.argv.indexOf('--ignore') + 1].split(',').includes('.worktrees/**')) process.exit(2);
      const output = process.argv[process.argv.indexOf('--output') + 1];
      require('node:fs').writeFileSync(output + '/jscpd-report.json', ${JSON.stringify(JSON.stringify(report))});
    `;
  };

  it.each([
    { duplicated: 3, status: 0, hint: false },
    { duplicated: 4, status: 0, hint: true },
    { duplicated: 5, status: 1, hint: false },
  ])('measures untracked files and ends with $status at $duplicated percent', async ({ duplicated, status, hint }) => {
    const { work, temp, run } = await setUp(reportDuplicate(duplicated));
    await writeFile(join(work, 'src/new.ts'), lines);
    await writeFile(join(work, 'src/skip.ts'), lines);
    await writeFile(join(work, 'src/empty.ts'), '');
    await symlink('new.ts', join(work, 'src/link.ts'));

    const result = run();

    expect(result.stdout).toContain(`${duplicated}.0 % (${duplicated} von 100 Zeilen gegenüber main)`);
    expect(result.stdout.includes('Hinweis: nahe an')).toBe(hint);
    expect(result.status).toBe(status);
    expect(await scannerDirectories(temp)).toEqual([]);
  });

  it('measures committed source files and ignores excluded and other files', async () => {
    const { work, commit, run } = await setUp(reportDuplicate(5));
    await writeFile(join(work, 'src/new.ts'), lines);
    await writeFile(join(work, 'src/skip.ts'), lines);
    await writeFile(join(work, 'README.md'), lines);
    await commit('feat: Quelldateien');

    expect(run().stdout).toContain('5.0 % (5 von 100 Zeilen gegenüber main)');
  });

  it('skips the scanner when only worktree copies and empty files are added', async () => {
    const { work, run } = await setUp('process.exit(3);');
    await mkdir(join(work, '.worktrees'));
    await writeFile(join(work, '.worktrees/copy.ts'), lines);
    await writeFile(join(work, 'src/empty.ts'), '');
    expect(run().stdout).toContain('0 von 0 Zeilen');
  });

  it('fails and removes its temporary directory when the scanner fails', async () => {
    const { work, temp, run } = await setUp('process.exit(3);');
    await writeFile(join(work, 'src/new.ts'), lines);

    expect(run().status).toBe(1);
    expect(await scannerDirectories(temp)).toEqual([]);
  });

  it.skipIf(process.getuid?.() === 0)('fails when an untracked source file is not readable', async () => {
    const { work, run } = await setUp(reportDuplicate(0));
    await writeFile(join(work, 'src/locked.ts'), lines, { mode: 0o000 });
    const result = run();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('EACCES');
  });
});
