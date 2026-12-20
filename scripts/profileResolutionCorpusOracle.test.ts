import { describe, expect, it } from 'vitest';
import {
  compareBsiCorpusDigests,
  normalizeProseLeadingSpace,
  reconcileBsiDifferences,
  reconcileBsiKnownDifferences,
} from './profileResolutionCorpusOracle';
import { BSI_PROFILE_RESOLUTION_DIGESTS } from '../src/test/fixtures/bsiProfileResolutionDifferences';

const PREVIOUS_SNAPSHOT = 'dc44ea4fb5815ef84b941a8b5bcc4eaf363daf35';

describe('Profile-Resolution-Korpusorakel', () => {
  it('akzeptiert nur das registrierte Vergleichshashpaar aus denselben Eingabedokumenten', () => {
    for (const entry of BSI_PROFILE_RESOLUTION_DIGESTS) {
      const { corpusKey, actualSha256: actual, expectedSha256: expected, inputSha256: inputs } = entry;
      const [firstKey] = Object.keys(inputs);

      const reversed = Object.fromEntries(Object.entries(inputs).reverse());
      expect(compareBsiCorpusDigests(corpusKey, actual, expected, reversed)).toBe('registered');
      expect(compareBsiCorpusDigests(corpusKey, '0'.repeat(64), expected, inputs)).toBe('different');
      expect(compareBsiCorpusDigests(corpusKey, actual, '0'.repeat(64), inputs)).toBe('different');
      expect(compareBsiCorpusDigests(corpusKey, expected, actual, inputs)).toBe('different');
      expect(compareBsiCorpusDigests(corpusKey, expected, expected, inputs)).toBe('different');
      // Geänderte, fehlende oder zusätzliche Eingabedokumente verwerfen die Ausnahme.
      expect(compareBsiCorpusDigests(corpusKey, actual, expected, { ...inputs, [firstKey!]: '0'.repeat(64) })).toBe('different');
      const withoutFirst = Object.fromEntries(Object.entries(inputs).filter(([key]) => key !== firstKey));
      expect(compareBsiCorpusDigests(corpusKey, actual, expected, withoutFirst)).toBe('different');
      expect(compareBsiCorpusDigests(corpusKey, actual, expected, { ...inputs, 'zusatz-quelle': '0'.repeat(64) })).toBe('different');
    }

    const [diva, wlan, currentDiva] = BSI_PROFILE_RESOLUTION_DIGESTS;
    // Das Hashpaar eines Registerstands gilt nicht mit den Eingaben des anderen.
    expect(compareBsiCorpusDigests('diva', currentDiva.actualSha256, currentDiva.expectedSha256, diva.inputSha256)).toBe('different');
    expect(compareBsiCorpusDigests('wlan-gastnetze', diva.actualSha256, diva.expectedSha256, wlan.inputSha256)).toBe('different');
    expect(compareBsiCorpusDigests('diva', wlan.actualSha256, wlan.expectedSha256, diva.inputSha256)).toBe('different');
    expect(compareBsiCorpusDigests('diva', diva.actualSha256, diva.expectedSha256, wlan.inputSha256)).toBe('different');
    expect(compareBsiCorpusDigests('gspp', diva.actualSha256, diva.expectedSha256, diva.inputSha256)).toBe('different');
    expect(compareBsiCorpusDigests('gspp', diva.expectedSha256, diva.expectedSha256, {})).toBe('equal');
  });

  it('führt je Katalog und Eingabemenge höchstens ein Vergleichshashpaar', () => {
    const keys = BSI_PROFILE_RESOLUTION_DIGESTS.map(({ corpusKey, inputSha256 }) => {
      const inputs: Readonly<Record<string, string>> = inputSha256;
      return JSON.stringify([corpusKey, Object.keys(inputs).sort().map(key => [key, inputs[key]])]);
    });
    expect(new Set(keys).size).toBe(keys.length);
    for (const entry of BSI_PROFILE_RESOLUTION_DIGESTS) {
      expect(Object.keys(entry.inputSha256).length).toBeGreaterThan(1);
      for (const sha256 of Object.values(entry.inputSha256)) expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('normalisiert nur die dokumentierten NIST-Whitespace-Mitglieder', () => {
    const normalized = normalizeProseLeadingSpace({
      catalog: {
        metadata: { title: '  {{ insert: param, ac-1 }}  ' },
        controls: [
          {
            id: 'ac-1',
            title: '  {{ insert: param, ac-1 }}  ',
            parts: [{ name: 'guidance', prose: '  {{ insert: param, ac-1 }}  ' }],
            params: [{ select: { choice: ['  {{ insert: param, ac-1 }}  '] } }],
            citation: { text: '  {{ insert: param, ac-1 }}  ' },
          },
        ],
      },
    }) as Record<string, unknown>;
    const catalog = normalized['catalog'] as Record<string, unknown>;
    const control = (catalog['controls'] as Record<string, unknown>[])[0]!;

    expect((catalog['metadata'] as Record<string, unknown>)['title']).toBe(
      '  {{ insert: param, ac-1 }}  ',
    );
    expect(control['title']).toBe('  {{ insert: param, ac-1 }}  ');
    expect((control['parts'] as Record<string, unknown>[])[0]!['prose']).toBe(
      '{{ insert: param, ac-1 }}',
    );
    expect((((control['params'] as Record<string, unknown>[])[0]!['select'] as Record<string, unknown>)['choice'] as string[])[0]).toBe(
      '{{ insert: param, ac-1 }}',
    );
    expect((control['citation'] as Record<string, unknown>)['text']).toBe(
      '{{ insert: param, ac-1 }}',
    );
  });

  it('reconciliert registrierte Positionsabweichungen auch für Root-Controls', () => {
    const { cleaned, applied, missing } = reconcileBsiKnownDifferences(PREVIOUS_SNAPSHOT, 'lieferkette', {
      catalog: {
        controls: [
          { id: 'vorher' },
          { id: 'KONF.2.4.2' },
          { id: 'nachher' },
        ],
      },
    });
    const body = (cleaned as { catalog: { controls: Array<{ id: string }> } }).catalog;

    expect(body.controls.map((control) => control.id)).toEqual([
      'vorher',
      'nachher',
      'KONF.2.4.2',
    ]);
    expect(applied).toContain('lieferkette:KONF.2.4.2:controls:end');
    expect(missing).not.toContain('lieferkette:KONF.2.4.2:controls:end');
  });

  it('beschränkt die registrierte Lieferketten-Position auf den früheren Snapshot', () => {
    const input = { catalog: { controls: [{ id: 'KONF.2.4.2' }, { id: 'nachher' }] } };
    const result = reconcileBsiKnownDifferences(
      '685defc38c3ecbe5534bee922244c4b105c7d218',
      'lieferkette',
      input,
    );

    expect(result.cleaned).toEqual(input);
    expect(result.applied).toEqual([]);
    expect(result.missing).not.toContain('lieferkette:KONF.2.4.2:controls:end');
  });

  it('bindet Link-Differenzen an den Registerstand des Snapshots (GSPP-762)', () => {
    const input = { catalog: { controls: [] } };
    const legacy = reconcileBsiKnownDifferences('088a667621cf62632dfc729ed541e4ded7ef932f', 'wlan-gastnetze', input);
    const current = reconcileBsiKnownDifferences('6d4a2b8b9cd9764ae8d7ddb94986758ed3cfaca5', 'wlan-gastnetze', input);

    expect(legacy.missing).toContain('wlan-gastnetze:ARCH.2.4:links:#ASST.2.1');
    expect(legacy.missing.every((key) => !key.includes(':_'))).toBe(true);
    expect(current.missing).not.toContain('wlan-gastnetze:ARCH.2.4:links:#ASST.2.1');
    expect(current.missing).toContain(
      'wlan-gastnetze:_7b2381fe-9617-4b2a-a8da-7972b81a3909:links:#_c07f7e22-1641-41e2-a29c-f1180ff9f601',
    );
  });

  it('meldet eine wirkungslose registrierte Positionsabweichung als fehlend', () => {
    const { cleaned, applied, missing } = reconcileBsiKnownDifferences(PREVIOUS_SNAPSHOT, 'lieferkette', {
      catalog: {
        controls: [
          { id: 'vorher' },
          { id: 'KONF.2.4.2' },
        ],
      },
    });
    const body = (cleaned as { catalog: { controls: Array<{ id: string }> } }).catalog;

    expect(body.controls.map((control) => control.id)).toEqual([
      'vorher',
      'KONF.2.4.2',
    ]);
    expect(applied).not.toContain('lieferkette:KONF.2.4.2:controls:end');
    expect(missing).toContain('lieferkette:KONF.2.4.2:controls:end');
  });

  it('erkennt eine kausal wirksame Positionsabweichung auch bei unverändertem Eigenindex', () => {
    const differences = [
      {
        corpusKey: 'lieferkette',
        controlId: 'KONF.2.4.2',
        member: 'controls',
        position: 'end',
        reason: 'Test: erste Positionsabweichung.',
      },
      {
        corpusKey: 'lieferkette',
        controlId: 'ZWEITER',
        member: 'controls',
        position: 'end',
        reason: 'Test: zweite Positionsabweichung.',
      },
    ] as const;

    const { cleaned, applied, missing } = reconcileBsiDifferences(differences, {
      catalog: {
        controls: [
          { id: 'KONF.2.4.2' },
          { id: 'b' },
          { id: 'ZWEITER' },
        ],
      },
    });
    const body = (cleaned as { catalog: { controls: Array<{ id: string }> } }).catalog;

    expect(body.controls.map((control) => control.id)).toEqual([
      'b',
      'KONF.2.4.2',
      'ZWEITER',
    ]);
    expect(applied).toEqual([
      'lieferkette:KONF.2.4.2:controls:end',
      'lieferkette:ZWEITER:controls:end',
    ]);
    expect(missing).toEqual([]);
  });
});
