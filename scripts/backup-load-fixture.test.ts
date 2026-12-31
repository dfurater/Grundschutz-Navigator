import { afterEach, expect, it, vi } from 'vitest';
import { budget, densePart, seed } from './backup-load-fixture.mjs';

afterEach(() => vi.unstubAllGlobals());

it('füllt beide Übergänge bis an alle drei Grenzen und mittlere Teile bis zur Quellgrenze', () => {
  for (const part of [1, 2, 4]) {
    const rows = densePart(part, true);
    expect(budget(rows)).toEqual({ source: 1_000_000, other: part === 2 ? 28 : 1_000_000 });
    expect(Buffer.byteLength(JSON.stringify(rows))).toBe(33_554_432);
  }
}, 30_000);

it('erzeugt vier Teile aus vollständigen Katalogen mit eigenen lokalen Kennungen', async () => {
  const source = { catalog: { metadata: { 'oscal-version': '1.2.3', title: 'x'.repeat(9_000_000) } } };
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => source })));
  const add = vi.fn();
  await seed({ table: (name: string) => ({ add: name === 'documents' ? add : vi.fn() }) }, 'katalog');
  expect(add).toHaveBeenCalledTimes(12);
  expect(new Set(add.mock.calls.map(([row]) => row.localId)).size).toBe(12);
  expect(add.mock.calls[0][0]).toMatchObject({ documentState: 'imported', source });
});
