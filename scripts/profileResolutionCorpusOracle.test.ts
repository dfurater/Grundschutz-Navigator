import { describe, expect, it } from 'vitest';
import {
  compareBsiCorpusDigests,
  normalizeProseLeadingSpace,
  reconcileBsiDifferences,
  reconcileBsiKnownDifferences,
} from './profileResolutionCorpusOracle';

const PREVIOUS_SNAPSHOT = 'dc44ea4fb5815ef84b941a8b5bcc4eaf363daf35';

describe('Profile-Resolution-Korpusorakel', () => {
  it('akzeptiert nur die registrierten Vergleichshashes am zugehörigen Snapshot', () => {
    const snapshot = '685defc38c3ecbe5534bee922244c4b105c7d218';
    const actual = 'b01a55f483bd8b055f3afc73cb4e05588da7e93189c8ead4738a5194701c5be7';
    const expected = 'c9aee1f082eff596f342c22428b511958fb1e76e5d0f5d60c17f02825fd880d5';

    expect(compareBsiCorpusDigests(snapshot, 'diva', actual, expected)).toBe('registered');
    expect(compareBsiCorpusDigests(snapshot, 'diva', '0'.repeat(64), expected)).toBe('different');
    expect(compareBsiCorpusDigests(snapshot, 'diva', actual, '0'.repeat(64))).toBe('different');
    expect(compareBsiCorpusDigests(snapshot, 'diva', expected, expected)).toBe('different');
    expect(compareBsiCorpusDigests(snapshot, 'gspp', actual, expected)).toBe('different');
    expect(compareBsiCorpusDigests('0'.repeat(40), 'diva', actual, expected)).toBe('different');
    expect(compareBsiCorpusDigests('0'.repeat(40), 'diva', expected, expected)).toBe('equal');
  });

  it('akzeptiert am Snapshot 4e3a78b dieselben Vergleichshashes wie am Snapshot 685defc', () => {
    const snapshot = '4e3a78bb779956fb48074e3b09ed5cee4040685a';
    const pairs = [
      ['diva', 'b01a55f483bd8b055f3afc73cb4e05588da7e93189c8ead4738a5194701c5be7', 'c9aee1f082eff596f342c22428b511958fb1e76e5d0f5d60c17f02825fd880d5'],
      ['wlan-gastnetze', '287730abb925073683410ca28ab69bb07b9aea314a18393a63a767642dd34d03', '006ad4135782fb01a3562ad722ba84ce03a4b89a39e14de87ab2ff3c91b8ca6b'],
    ] as const;

    for (const [corpusKey, actual, expected] of pairs) {
      expect(compareBsiCorpusDigests(snapshot, corpusKey, actual, expected)).toBe('registered');
      expect(compareBsiCorpusDigests(snapshot, corpusKey, '0'.repeat(64), expected)).toBe('different');
      expect(compareBsiCorpusDigests(snapshot, corpusKey, actual, '0'.repeat(64))).toBe('different');
      expect(compareBsiCorpusDigests(snapshot, corpusKey, expected, expected)).toBe('different');
    }
    expect(compareBsiCorpusDigests(snapshot, 'lieferkette', pairs[0][1], pairs[0][2])).toBe('different');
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
