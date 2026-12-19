import { render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { parseCatalogDocument } from '@/adapters/oscalDocument';
import { projectResolvedControlLinks } from '@/domain/catalogReferenceProjection';
import { buildChildControlMap, buildIncomingLinkMap } from '@/domain/controlRelationships';
import { groupDisplayId } from '@/domain/identifierDisplay';
import { controlsToCSV } from '@/features/export/csvExport';
import { rankSearchResults } from '@/features/search/searchRanking';
import { buildSearchCacheEntry } from '@/features/search/useSearch';
import { useControlNavigation } from '@/hooks/useControlNavigation';
import { describeCatalogScope } from './catalogScopeTitle';
import { ControlDependencies } from './ControlDependencies';
import { ControlHierarchy } from './ControlHierarchy';
import { ControlMobileReferenceRow } from './ControlMobileReferenceRow';
import { ControlTable } from './ControlTable';

const uuid = (head: string) => `${head}-a3be-4b30-977a-6a2d020760d6`;
const PRACTICE = uuid('10000001');
const TOPIC = uuid('10000002');
const FIRST = uuid('20000001');
const CHILD = uuid('20000002');
const SECOND = uuid('b0000003');
const TENTH = uuid('a0000004');

const props = (label: string, altIdentifier: string) => [
  { name: 'label', value: label },
  { name: 'alt-identifier', value: altIdentifier },
];
const control = (label: string, id: string, extra: Record<string, unknown> = {}) => ({
  id: `_${id}`, title: `Titel ${label}`, props: props(label, id), ...extra,
});

/** Katalog wie am BSI-Stand `6d4a2b8`: Alle IDs sind `_<UUID>`, die Kennung steht im Label. */
function parseUuidCatalog() {
  return projectResolvedControlLinks(parseCatalogDocument({
    catalog: {
      uuid: uuid('00000000'),
      metadata: { title: 'WLAN', 'last-modified': '2026-12-01T00:00:00Z', version: '1', 'oscal-version': '1.1.3' },
      groups: [{
        id: `_${PRACTICE}`, title: 'Netze', props: props('WLAN', PRACTICE),
        groups: [{
          id: `_${TOPIC}`, title: 'Funk', props: props('WLAN.1', TOPIC),
          controls: [
            control('WLAN.1.10', TENTH, { links: [{ href: `#_${SECOND}`, rel: 'required' }] }),
            control('WLAN.1.2', SECOND),
            control('WLAN.1.1', FIRST, {
              links: [{ href: `#_${SECOND}`, rel: 'related' }],
              controls: [control('WLAN.1.1.1', CHILD)],
            }),
          ],
        }],
      }],
    },
  }, { catalogKey: 'wlan-gastnetze', trustClass: 'class-1-verified-public' })).view;
}

const catalog = parseUuidCatalog();
interface RouteProps { groupId?: string; altIdentifier?: string; locationState?: unknown }

const byLabel = (label: string) => catalog.controls.find((item) => item.label === label)!;
const searchLabels = (query: string, controls = catalog.controls) =>
  rankSearchResults(query, buildSearchCacheEntry('wlan-gastnetze', controls, catalog.practices, null))
    .map((result) => result.control.label ?? result.control.id);

describe('Anzeigekennung bei UUID-basierten IDs', () => {
  it('zeigt in Tabelle, mobiler Liste, Erweiterungen und Verknüpfungen das Label', () => {
    const first = byLabel('WLAN.1.1');
    const incoming = buildIncomingLinkMap(catalog.controls);
    const { container } = render(
      <>
        <ControlTable
          controls={catalog.controls}
          controlsById={catalog.controlsById}
          sort={[{ field: 'id', direction: 'asc' }]}
          onSortChange={vi.fn()}
          onSelectControl={vi.fn()}
          checkedIds={new Set()}
          onCheckedChange={vi.fn()}
        />
        <ControlMobileReferenceRow control={first} controlsById={catalog.controlsById} onSelect={vi.fn()} />
        <ControlHierarchy childControls={buildChildControlMap(catalog.controls).get(first.id)} />
        <ControlDependencies links={first.links} controlsById={catalog.controlsById} />
        <ControlDependencies links={[]} incomingLinks={incoming.get(byLabel('WLAN.1.2').id)} />
      </>,
    );

    expect(screen.getByRole('checkbox', { name: 'WLAN.1.10 auswählen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'WLAN.1.1.1 Titel WLAN.1.1.1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'WLAN.1.2 Titel WLAN.1.2 (Verwandt)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'WLAN.1.10 Titel WLAN.1.10' })).toBeInTheDocument();
    expect(container.textContent).not.toContain('a3be-4b30');
    expect([...container.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label')).join())
      .not.toContain('a3be-4b30');
  });

  it('ordnet eingehende Verweise nach dem Label', () => {
    expect(buildIncomingLinkMap(catalog.controls).get(byLabel('WLAN.1.2').id)?.map(({ control: source }) => source.label))
      .toEqual(['WLAN.1.1', 'WLAN.1.10']);
  });

  it('nennt Thema und Praktik mit Label, eine lesbare ID bleibt', () => {
    expect(describeCatalogScope(catalog, 'WLAN.1')).toEqual({ documentTitle: 'WLAN.1: Funk', heading: 'Funk' });
    expect(describeCatalogScope(catalog, 'WLAN')).toEqual({ documentTitle: 'WLAN: Netze', heading: 'Netze' });
    expect(groupDisplayId(catalog.practices[0])).toBe('WLAN');
    expect(groupDisplayId({ id: 'GC.1', label: '1' })).toBe('GC.1');
    expect(groupDisplayId({ label: 'Ohne ID' })).toBeUndefined();
  });

  it('löst Bereichsadressen über das Label und weiterhin über die ID auf', () => {
    const navigate = vi.fn();
    const { result, rerender } = renderHook(
      ({ groupId, altIdentifier, locationState }: RouteProps) => useControlNavigation({
        catalog, routeCatalogKey: 'wlan-gastnetze', groupId, altIdentifier, locationState, searchString: '', navigate,
      }),
      { initialProps: { groupId: 'WLAN.1' } as RouteProps },
    );
    expect(result.current).toMatchObject({ scopeId: 'WLAN.1', routeNotFound: false });

    rerender({ groupId: `_${TOPIC}` });
    expect(result.current).toMatchObject({ scopeId: 'WLAN.1', routeNotFound: false });

    rerender({ groupId: 'WLAN.9' });
    expect(result.current.routeNotFound).toBe(true);

    rerender({ altIdentifier: FIRST });
    result.current.closeDetail();
    expect(navigate).toHaveBeenCalledWith(
      { pathname: '/katalog/wlan-gastnetze/WLAN.1', search: '' },
      { replace: true },
    );

    rerender({ altIdentifier: FIRST, locationState: { browseScope: { catalogKey: 'wlan-gastnetze', scope: `_${TOPIC}` } } });
    expect(result.current.scopeId).toBe('WLAN.1');
  });

  it('findet ein Control über seine OSCAL-ID, auch wenn der alt-identifier abweicht', () => {
    const changed = catalog.controls.map((item) =>
      item.label === 'WLAN.1.2' ? { ...item, altIdentifier: uuid('c0000009') } : item);
    expect(searchLabels(`_${SECOND}`, changed)[0]).toBe('WLAN.1.2');
  });

  it('exportiert Anzeigekennungen, die UUID bleibt in control_alt_identifier', () => {
    const [header, ...rows] = controlsToCSV([byLabel('WLAN.1.1'), byLabel('WLAN.1.1.1'), byLabel('WLAN.1.10')])
      .trim().split('\r\n').map((line) => line.split(';'));
    const column = (name: string) => rows.map((row) => row[header.indexOf(name)]);

    expect(header).toHaveLength(33);
    expect(column('ID')).toEqual(['WLAN.1.1', 'WLAN.1.1.1', 'WLAN.1.10']);
    expect(column('parent_id')).toEqual(['', 'WLAN.1.1', '']);
    expect(column('Praktik')).toEqual(['WLAN', 'WLAN', 'WLAN']);
    expect(column('Thema')).toEqual(['WLAN.1', 'WLAN.1', 'WLAN.1']);
    expect(column('links')).toEqual(['WLAN.1.2 (related)', '', 'WLAN.1.2 (required)']);
    expect(column('required_links')).toEqual(['', '', 'WLAN.1.2']);
    expect(column('related_links')).toEqual(['WLAN.1.2', '', '']);
    expect(column('control_alt_identifier')).toEqual([FIRST, CHILD, TENTH]);
  });

  it('findet Label, ID und UUID, ohne UUID-Segmente als Kennungspräfix zu werten', () => {
    expect(searchLabels('WLAN.1.2')[0]).toBe('WLAN.1.2');
    expect(searchLabels('WLAN.1.2')).toContain('WLAN.1.1');
    expect(searchLabels(`_${SECOND}`)).toEqual(['WLAN.1.2']);
    expect(searchLabels(SECOND)).toEqual(['WLAN.1.2']);
    expect(searchLabels('20000002')).toEqual([]);
  });

  it('stellt den Label-Treffer vor ein Control mit gleichlautender ID', () => {
    const [template] = catalog.controls;
    const sameId = { ...template, id: 'ASST.2.3', label: 'ASST.2.1', links: [] };
    const sameLabel = { ...template, id: 'ASST.2.5', label: 'ASST.2.3', links: [] };

    expect(searchLabels('ASST.2.3', [sameId, sameLabel])).toEqual(['ASST.2.3', 'ASST.2.1']);
    expect(searchLabels('ASST.2.5', [sameId, sameLabel])[0]).toBe('ASST.2.3');
  });
});
