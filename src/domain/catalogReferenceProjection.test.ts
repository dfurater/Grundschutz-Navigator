import { expect, it } from 'vitest';
import { parseCatalogDocument } from '@/adapters/oscalDocument';
import { projectResolvedControlLinks } from './catalogReferenceProjection';

it('ergänzt am aufgelösten Link das Label des Ziels und lässt es ohne Label weg', () => {
  const control = (id: string, altIdentifier: string, extra: { label?: string; links?: unknown[] } = {}) => ({
    id,
    title: id,
    props: [
      { name: 'alt-identifier', value: altIdentifier },
      ...(extra.label ? [{ name: 'label', value: extra.label }] : []),
    ],
    links: extra.links,
  });
  const { view } = projectResolvedControlLinks(parseCatalogDocument({
    catalog: {
      uuid: '00000000-a3be-4b30-977a-6a2d020760d6',
      metadata: { title: 'Test', 'last-modified': '2026-12-01T00:00:00Z', version: '1', 'oscal-version': '1.1.3' },
      groups: [{
        id: 'GC', title: 'Praktik', groups: [{
          id: 'GC.1', title: 'Thema', controls: [
            control('quelle', '10000001-a3be-4b30-977a-6a2d020760d6', {
              links: [{ href: '#mit-label', rel: 'related' }, { href: '#ohne-label', rel: 'related' }],
            }),
            control('mit-label', '10000002-a3be-4b30-977a-6a2d020760d6', { label: 'GC.1.2' }),
            control('ohne-label', '10000003-a3be-4b30-977a-6a2d020760d6'),
          ],
        }],
      }],
    },
  }, { catalogKey: 'gspp', trustClass: 'class-1-verified-public' }));

  expect(view.controlsById.get('quelle')?.links.map(({ targetId, targetLabel }) => [targetId, targetLabel]))
    .toEqual([['mit-label', 'GC.1.2'], ['ohne-label', undefined]]);
});
