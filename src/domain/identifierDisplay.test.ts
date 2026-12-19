import { describe, expect, it } from 'vitest';
import { findGroupByRouteId, groupDisplayId, isUuidBasedId, linkTargetDisplayId, controlDisplayId } from './identifierDisplay';
import type { Catalog } from './models';

const UUID = '10000001-a3be-4b30-977a-6a2d020760d6';

describe('identifierDisplay', () => {
  it('erkennt UUID-basierte IDs mit und ohne führenden Unterstrich', () => {
    expect([`_${UUID}`, UUID, 'GC.1', '_GC'].map(isUuidBasedId)).toEqual([true, true, false, false]);
  });

  it('nennt Controls und Verknüpfungsziele mit Label, ohne Label mit der ID', () => {
    expect(controlDisplayId({ id: `_${UUID}`, label: 'GC.1.1' })).toBe('GC.1.1');
    expect(controlDisplayId({ id: 'GC.1.1' })).toBe('GC.1.1');
    expect(linkTargetDisplayId({ targetId: `_${UUID}`, targetLabel: 'GC.1.1' })).toBe('GC.1.1');
    expect(linkTargetDisplayId({ targetId: 'GC.1.1' })).toBe('GC.1.1');
  });

  it('nennt Gruppen nur bei einer UUID-basierten ID mit dem Label', () => {
    expect(groupDisplayId({ id: `_${UUID}`, label: 'WLAN' })).toBe('WLAN');
    expect(groupDisplayId({ id: 'GC.1', label: '1' })).toBe('GC.1');
    expect(groupDisplayId({ label: 'Ohne ID' })).toBeUndefined();
  });

  it('löst ein Adresssegment zuerst über die Anzeigekennung, dann über die ID auf', () => {
    const topic = { id: 'GC.1', label: '1', title: 'Thema' };
    const uuidPractice = { id: `_${UUID}`, label: 'WLAN', title: 'Netze', topics: [] };
    const aliasPractice = { id: '_20000002-a3be-4b30-977a-6a2d020760d6', label: `_${UUID}`, title: 'Alias', topics: [] };
    const catalog = (...practices: unknown[]) => ({ practices }) as unknown as Pick<Catalog, 'practices'>;
    const groups = catalog({ id: 'GC', label: 'GC', title: 'Praktik', topics: [topic] }, uuidPractice);

    expect(findGroupByRouteId(groups, 'GC.1')).toBe(topic);
    expect(findGroupByRouteId(groups, 'WLAN')).toBe(uuidPractice);
    expect(findGroupByRouteId(groups, `_${UUID}`)).toBe(uuidPractice);
    expect(findGroupByRouteId(groups, '1')).toBeUndefined();
    expect(findGroupByRouteId(catalog(uuidPractice, aliasPractice), `_${UUID}`)).toBe(aliasPractice);
  });
});
