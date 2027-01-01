import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';

function counter(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Ungültiger Coverage-Zähler');
  return value;
}

function totals(prefix, hits) {
  return [`${prefix}F:${hits.length}`, `${prefix}H:${hits.filter(hit => hit > 0).length}`];
}

// Vitest/Istanbul meldet pro Startzeile das Maximum der Statement-Zähler.
function expectedRecord(file) {
  const lines = new Map();
  for (const [id, statement] of Object.entries(file.statementMap)) {
    const line = statement.start.line;
    lines.set(line, Math.max(lines.get(line) ?? 0, counter(file.s[id])));
  }
  const functions = Object.entries(file.fnMap);
  const hits = functions.map(([id]) => counter(file.f[id]));
  const branches = [];
  const branchHits = [];
  for (const [id, branch] of Object.entries(file.branchMap)) {
    const counts = file.b[id];
    if (counts.length !== branch.locations.length) throw new Error('Unvollständige Zweigdaten');
    counts.forEach((value, index) => {
      branchHits.push(counter(value));
      branches.push(`BRDA:${branch.loc.start.line},${id},${index},${value}`);
    });
  }
  return [
    ...functions.map(([, fn]) => `FN:${(fn.decl ?? fn.loc).start.line},${fn.name}`),
    ...totals('FN', hits),
    ...functions.map(([, fn], index) => `FNDA:${hits[index]},${fn.name}`),
    ...[...lines].sort(([a], [b]) => a - b).map(([line, count]) => `DA:${line},${count}`),
    ...totals('L', [...lines.values()]),
    ...branches,
    ...totals('BR', branchHits),
  ].join('\n');
}

// Die Reporter json und lcov in vite.config.ts schreiben beide Berichte im selben test:coverage-Lauf.
const files = JSON.parse(readFileSync('coverage/coverage-final.json', 'utf8'));
const remaining = new Map();
for (const [path, file] of Object.entries(files)) {
  const key = relative(process.cwd(), path);
  if (!key || remaining.has(key)) throw new Error(`Ungültiger JSON-Quellpfad: ${key}`);
  remaining.set(key, file);
}
if (!remaining.size) throw new Error('Leerer Coverage-Bericht');

const bytes = readFileSync('coverage/lcov.info');
const records = bytes.toString('utf8').replaceAll('\r\n', '\n').split('\nend_of_record\n');
if (records.pop() !== '') throw new Error('Unvollständiger LCOV-Abschluss');
for (const record of records) {
  const [test, source, ...data] = record.split('\n');
  if (test !== 'TN:' || !source?.startsWith('SF:')) throw new Error('Ungültiger LCOV-Kopf');
  const key = relative(process.cwd(), source.slice(3));
  const file = remaining.get(key);
  if (!file || data.join('\n') !== expectedRecord(file)) {
    throw new Error(`Abweichender oder doppelter LCOV-Datensatz: ${key}`);
  }
  remaining.delete(key);
}
if (remaining.size) throw new Error(`Fehlende LCOV-Datensätze: ${remaining.size}`);
console.log(`digest=${createHash('sha256').update(bytes).digest('hex')}`);
