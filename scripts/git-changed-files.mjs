// Ohne Rename-Erkennung erscheinen alter und neuer Pfad als Löschung und Anlage.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

/** Feste Installationsorte von Git; `PATH` wird nicht durchsucht. */
const GIT_CANDIDATES = [
  '/usr/bin/git',
  '/opt/homebrew/bin/git',
  '/usr/local/bin/git',
  String.raw`C:\Program Files\Git\cmd\git.exe`,
];

export class GitChangedFilesError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GitChangedFilesError';
  }
}

/** Git-Aufruf der lokalen Prüfskripte; liefert die Ausgabe unverändert. */
export function runGit(...args) {
  const git = GIT_CANDIDATES.find((candidate) => existsSync(candidate));
  if (!git) throw new GitChangedFilesError(`Git nicht gefunden unter: ${GIT_CANDIDATES.join(', ')}`);
  return execFileSync(git, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
}

export function validateGitSha(value, variableName) {
  if (!/^[0-9a-f]{40}$/i.test(value ?? '')) {
    throw new GitChangedFilesError(`${variableName} muss ein vollständiger Git-SHA sein.`);
  }
  return value;
}

export function getChangedFiles({ baseSha, headSha, regularOnly = false, execFile = execFileSync }) {
  const validatedBaseSha = validateGitSha(baseSha, 'PR_BASE_SHA');
  const validatedHeadSha = validateGitSha(headSha, 'PR_HEAD_SHA');
  const output = execFile(
    'git',
    [
      'diff',
      ...(regularOnly ? ['--raw', '--no-abbrev'] : ['--name-only']),
      '--no-renames',
      '--ignore-submodules=none',
      '-z',
      `${validatedBaseSha}...${validatedHeadSha}`,
      '--',
    ],
    { encoding: 'utf8' },
  );

  const fields = output.split('\0');
  if (!regularOnly) return fields.filter(Boolean);

  if (fields.pop() !== '') throw new GitChangedFilesError('Unvollständiger Git-Diff.');
  const paths = [];
  for (let i = 0; i < fields.length; i += 2) {
    const path = fields[i + 1];
    const header = /^:(\d{6}) (\d{6}) [0-9a-f]{40} [0-9a-f]{40} ([ADM])$/.exec(fields[i]);
    if (!path || !header || !regularChange(header)) {
      throw new GitChangedFilesError('Kein vollständiger Diff regulärer Dateien.');
    }
    paths.push(path);
  }
  return paths;
}

function regularChange([, before, after, status]) {
  const regular = (mode) => mode === '100644' || mode === '100755';
  return (status === 'A' ? before === '000000' : regular(before)) &&
    (status === 'D' ? after === '000000' : regular(after));
}
