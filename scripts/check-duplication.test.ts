import { describe, expect, it } from 'vitest';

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
