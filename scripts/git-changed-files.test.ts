// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBranchLineFixture, createFixtureRegistry } from './branchLineFixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GitChangedFilesError, getChangedFiles, runGit, validateGitSha } from './git-changed-files.mjs';

/*
 * Kolokierte Suite zur gemeinsamen NUL-basierten, SHA-validierten
 * Diff-Ermittlung (GSPP-427, Greptile-P2 auf PR #273): Die Logik steht genau
 * einmal in `scripts/git-changed-files.mjs` und wird vom
 * Dokumentationsvertrag wie vom Scope-Entscheider gelesen — ihre
 * Verzweigungen gehören neben die Datei, nicht in die Suites der Verwender.
 */

describe('validateGitSha', () => {
  it('accepts a full Git SHA', () => {
    expect(validateGitSha('a'.repeat(40), 'PR_BASE_SHA')).toBe('a'.repeat(40));
  });

  it('accepts uppercase hex SHAs', () => {
    const sha = 'F'.repeat(40);

    expect(validateGitSha(sha, 'PR_HEAD_SHA')).toBe(sha);
  });

  it.each(['', 'abc123', 'g'.repeat(40), 'a'.repeat(39)])(
    'rejects an unsafe or incomplete Git SHA: %s',
    (sha) => {
      expect(() => validateGitSha(sha, 'PR_HEAD_SHA')).toThrow(/PR_HEAD_SHA/);
    },
  );

  it('rejects a missing SHA as a GitChangedFilesError', () => {
    expect(() => validateGitSha(undefined as unknown as string, 'PR_BASE_SHA')).toThrow(
      GitChangedFilesError,
    );
  });
});

describe('runGit', () => {
  afterEach(() => {
    vi.doUnmock('node:fs');
    vi.resetModules();
  });

  it('runs git from a fixed install path', () => {
    expect(runGit('--version')).toMatch(/^git version /);
  });

  it('names the searched paths when git is missing', async () => {
    vi.resetModules();
    vi.doMock('node:fs', () => ({ existsSync: () => false }));
    const { runGit: runMissingGit } = await import('./git-changed-files.mjs');

    expect(() => runMissingGit('--version')).toThrow('Git nicht gefunden unter: /usr/bin/git');
  });
});

describe('getChangedFiles', () => {
  it('passes validated SHAs directly to git without a shell and parses NUL-separated paths', () => {
    const baseSha = 'a'.repeat(40);
    const headSha = 'b'.repeat(40);
    const execFile = vi.fn(() => 'src/domain/models.ts\0docs/DOMAIN_MODELS.md\0');

    expect(getChangedFiles({ baseSha, headSha, execFile })).toEqual([
      'src/domain/models.ts',
      'docs/DOMAIN_MODELS.md',
    ]);
    expect(execFile).toHaveBeenCalledWith(
      'git',
      [
        'diff',
        '--name-only',
        '--no-renames',
        '--ignore-submodules=none',
        '-z',
        `${baseSha}...${headSha}`,
        '--',
      ],
      { encoding: 'utf8' },
    );
  });

  it('drops empty entries and reports no changes as an empty list', () => {
    const execFile = vi.fn(() => '\0');

    expect(
      getChangedFiles({ baseSha: 'a'.repeat(40), headSha: 'b'.repeat(40), execFile }),
    ).toEqual([]);
  });

  it('rejects an unsafe SHA before reaching git', () => {
    const execFile = vi.fn();

    expect(() =>
      getChangedFiles({ baseSha: 'abc123', headSha: 'b'.repeat(40), execFile }),
    ).toThrow(/PR_BASE_SHA/);
    expect(execFile).not.toHaveBeenCalled();
  });
});

it('retains a Git type change for the contract and rejects it for scope reduction', async () => {
  const registry = createFixtureRegistry();
  try {
    const { work, commit } = await createBranchLineFixture(registry);
    const path = join(work, 'README.md');
    await writeFile(path, 'x');
    const baseSha = await commit('regular');
    await unlink(path);
    await symlink('target', path);
    const headSha = await commit('link');
    const diff = { baseSha, headSha, execFile: (cmd: string, args: string[]) =>
      execFileSync(cmd, args, { cwd: work, encoding: 'utf8' }) };
    expect(getChangedFiles(diff)).toEqual(['README.md']);
    expect(() => getChangedFiles({ ...diff, regularOnly: true })).toThrow(GitChangedFilesError);
  } finally {
    await registry.cleanup();
  }
});

it.each([':100644 100644 bad\0README.md\0', `:000000 100644 ${'0'.repeat(40)} ${'1'.repeat(40)} A\0README.md`])(
  'rejects malformed or truncated raw records %j', output => {
    expect(() => getChangedFiles({ baseSha: 'a'.repeat(40), headSha: 'b'.repeat(40),
      regularOnly: true, execFile: () => output })).toThrow(GitChangedFilesError);
  },
);
