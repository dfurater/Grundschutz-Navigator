import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FocusEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { CatalogChoiceList, OPEN_TOOLTIP, useCatalogSwitchLoad } from '@/app/CatalogSwitcher';
import { buildCatalogUrl, buildGroupUrl } from '@/app/routes';
import { IconCheck, IconChevronDown } from '@/components/icons';
import type { Catalog, Practice } from '@/domain/models';
import { ENTRY_CATALOG_KEY } from '@/domain/sourceRegistry';
import { useCatalog } from '@/hooks/useCatalog';
import { useGlobalEventListener } from '@/hooks/useGlobalEventListener';
import { catalogShortTitle } from './catalogShortTitle';
import { usePracticeTooltip } from './usePracticeTooltip';

type PickerKind = 'catalog' | 'scope';

interface CatalogScopePathProps {
  /** Überschrift des Bereichs, z. B. „Strukturmodellierung“ oder „Alle Kontrollen“. */
  readonly title: string;
  /** ID der aktiven Praktik oder des aktiven Themas; ohne ID die Katalogstartseite. */
  readonly scopeId?: string;
}

const SWITCH_NAVIGATION = { fromCatalogSwitcher: true } as const;
const EDGE_GAP = 8;
const numberFormat = new Intl.NumberFormat('de-DE');
const focusRing = 'kbd-focus:outline-none kbd-focus:ring-2 kbd-focus:ring-inset kbd-focus:ring-[var(--color-focus-ring)]';
const triggerClass = `inline-flex min-h-11 max-w-full items-center gap-1 rounded-md border border-transparent px-1.5 text-left transition-colors hover:bg-primary-light hover:text-primary-main aria-expanded:border-[var(--color-border-strong)] aria-expanded:bg-primary-light aria-expanded:text-primary-main motion-reduce:transition-none md:min-h-9 ${focusRing}`;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

interface ScopeChoiceProps {
  readonly href: string;
  readonly code?: string;
  readonly title: string;
  readonly count: number;
  readonly current: boolean;
  /** Erhält beim Öffnen den Fokus, ohne aktuelle Auswahl zu sein: die Praktik des geöffneten Themas. */
  readonly initialFocus?: boolean;
  /** Nur an Zeilen mit Beschreibung: Darüber findet `usePracticeTooltip` die Zeile seines Tooltips. */
  readonly practiceId?: string;
  readonly descriptionId?: string;
  readonly onSelectCurrent: () => void;
  readonly handlers?: ReturnType<ReturnType<typeof usePracticeTooltip>['rowHandlers']>;
}

function ScopeChoice({ href, code, title, count, current, initialFocus, practiceId, descriptionId, onSelectCurrent, handlers }: ScopeChoiceProps) {
  const className = `flex min-h-11 w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm leading-snug wrap-anywhere ${current ? 'bg-primary-light font-semibold text-primary-main' : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]'} ${focusRing}`;
  const content = (
    <>
      {code !== undefined && (
        <span aria-hidden="true" className="min-w-10 shrink-0 whitespace-nowrap font-mono text-xs font-medium text-[var(--color-text-secondary)]">{code}</span>
      )}
      <span className="min-w-0 flex-1">{title}</span>
      <span className="shrink-0 text-xs font-normal tabular-nums text-[var(--color-text-secondary)]">
        {numberFormat.format(count)} <span className="sr-only">{count === 1 ? 'Kontrolle' : 'Kontrollen'}</span>
      </span>
      <span className="grid w-4 shrink-0 place-items-center">{current && <IconCheck className="size-4" />}</span>
    </>
  );
  const shared = { 'data-practice-id': practiceId, 'data-initial-focus': initialFocus || undefined, 'aria-describedby': descriptionId, className, ...handlers };
  return current ? (
    <button type="button" aria-current="true" onClick={onSelectCurrent} {...shared}>{content}</button>
  ) : (
    <Link to={href} state={SWITCH_NAVIGATION} {...shared}>{content}</Link>
  );
}

/** Auswahlzustand, Auslöser und Listen des Pfads bei geladenem Katalog. */
function ScopePathPicker({ title, scopeId, catalog }: CatalogScopePathProps & { readonly catalog: Catalog }) {
  const { catalogDirectory, catalogs, requestCatalog, retryCatalog } = useCatalog();
  const location = useLocation();
  const pathId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const catalogTriggerRef = useRef<HTMLButtonElement>(null);
  const scopeTriggerRef = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState<{ readonly kind: PickerKind; readonly at: string } | null>(null);
  // Jede Navigation schließt die Auswahl; Direktlink und Browser-Zurück zeigen die Auswahl der Route.
  const open = opened?.at === location.key ? opened.kind : null;
  if (opened !== null && open === null) setOpened(null);

  const items = useMemo(
    () => catalogDirectory.map((entry) => ({ ...entry, href: buildCatalogUrl(entry.catalogKey) })),
    [catalogDirectory],
  );
  const activeKey = catalog.catalogKey;
  const tooltipRef = useRef<HTMLDivElement>(null);
  const tooltip = usePracticeTooltip(panelRef, tooltipRef);

  const close = (restoreFocus: boolean) => {
    tooltip.hide();
    setOpened(null);
    if (restoreFocus) (open === 'catalog' ? catalogTriggerRef : scopeTriggerRef).current?.focus({ preventScroll: true });
  };
  const toggle = (kind: PickerKind) => {
    if (open === kind) close(true);
    else {
      tooltip.hide();
      setOpened({ kind, at: location.key });
    }
  };

  const load = useCatalogSwitchLoad({
    items,
    activeKey,
    open: open === 'catalog',
    loadStates: catalogs,
    requestCatalog,
    retryCatalog,
    idPrefix: `${pathId}-catalog`,
    containerRef: panelRef,
    onSelectCurrent: () => close(true),
  });

  // Geöffnet erhält die aktuelle Zeile den Fokus, auf einer Themenroute die Zeile seiner Praktik.
  useEffect(() => {
    const row = open ? panelRef.current?.querySelector<HTMLElement>('[aria-current="true"], [data-initial-focus]') ?? panelRef.current?.querySelector<HTMLElement>('li > :is(a, button)') : null;
    row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);

  // Am Auslöser verankert und in der Breite der Werkzeugleiste gehalten, auch nach Größenänderungen.
  const anchorPanel = () => {
    const panel = panelRef.current;
    const trigger = (open === 'catalog' ? catalogTriggerRef : scopeTriggerRef).current;
    const container = panel?.offsetParent;
    if (!panel || !trigger || !(container instanceof HTMLElement)) return;
    const left = trigger.getBoundingClientRect().left - container.getBoundingClientRect().left;
    panel.style.left = `${clamp(left, EDGE_GAP, container.clientWidth - panel.offsetWidth - EDGE_GAP)}px`;
  };
  useLayoutEffect(anchorPanel, [open]);
  useGlobalEventListener('window', 'resize', anchorPanel, open !== null);

  const moveFocus = (event: KeyboardEvent) => {
    const rows = [...(panelRef.current?.querySelectorAll<HTMLElement>('li > :is(a, button)') ?? [])];
    const index = rows.indexOf(document.activeElement as HTMLElement);
    const target = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (index < 0 || target === undefined) return;
    event.preventDefault();
    rows[clamp(target, 0, rows.length - 1)]?.focus();
  };

  useGlobalEventListener('document', 'keydown', (event) => {
    // Offen liegt der Fokus in Pfad und Auswahl oder nach einem Klick in den Tooltip auf `body`.
    if (event.defaultPrevented) return;
    if (event.key !== 'Escape') return moveFocus(event);
    // Ein offener Tooltip außerhalb der Auswahl schließt beim ersten Escape allein.
    if (!tooltip.practiceId && document.querySelector(OPEN_TOOLTIP)) return;
    event.preventDefault();
    event.stopPropagation();
    // Erstes Escape schließt nur den eigenen Tooltip, das nächste die Auswahl.
    if (tooltip.practiceId) tooltip.dismiss();
    else close(true);
  }, open !== null, undefined, true);

  // Während eines Wechsels behält die ladende Zeile den Fokus: WebKit fokussiert beim Zeigerklick keine Links.
  useGlobalEventListener('document', 'mousedown', (event) => {
    if (load.pendingKey !== null && event.target instanceof Node && panelRef.current?.contains(event.target)) event.preventDefault();
  }, open === 'catalog');

  useGlobalEventListener('document', 'pointerdown', (event) => {
    if (!(event.target instanceof Node) || rootRef.current?.contains(event.target)) return;
    close(false);
  }, open !== null);

  const catalogLabel = catalogShortTitle(activeKey, catalog.metadata.title);
  const addressable = catalog.practices.filter((practice): practice is Practice & { id: string } => practice.id !== undefined);
  const scopeHeading = activeKey === ENTRY_CATALOG_KEY ? 'Praktiken' : 'Bereiche';
  const tipPractice = addressable.find((practice) => practice.id === tooltip.practiceId);
  const topicPracticeId = scopeId && addressable.find((practice) => practice.topics.some((topic) => topic.id === scopeId))?.id;

  // Verlässt der Fokus Pfad und Auswahl, schließt die Auswahl. Ein Vorfahre als Ziel bleibt offen: WebKit
  // fokussiert beim Zeigerklick auf einen Link den nächsten fokussierbaren Vorfahren statt des Links.
  const handleBlur = (event: FocusEvent) => {
    const next = event.relatedTarget;
    const root = rootRef.current;
    if (open && next instanceof Node && root && !root.contains(next) && !next.contains(root)) close(false);
  };

  return (
    <div ref={rootRef} className="contents" onBlur={handleBlur}>
      <nav aria-label="Katalog und Bereich" className="-ml-1.5 flex min-w-0 max-w-full flex-wrap items-center gap-x-0.5 sm:flex-nowrap">
        <button
          ref={catalogTriggerRef}
          type="button"
          aria-expanded={open === 'catalog'}
          aria-controls={`${pathId}-panel`}
          aria-describedby={`${pathId}-catalog-hint`}
          onClick={() => toggle('catalog')}
          className={`${triggerClass} shrink-0 text-base font-medium text-[var(--color-text-secondary)]`}
        >
          <span id={`${pathId}-catalog-label`} className="sm:whitespace-nowrap">{catalogLabel}</span>
          <IconChevronDown className={`size-4 shrink-0 transition-transform motion-reduce:transition-none ${open === 'catalog' ? 'rotate-180' : ''}`} />
        </button>
        <span aria-hidden="true" className="text-[var(--color-text-muted)]">/</span>
        <h1
          data-catalog-scope-heading
          tabIndex={-1}
          aria-describedby={`${pathId}-catalog-label`}
          className="min-w-0 max-w-full text-lg/title font-bold text-[var(--color-text-primary)] focus:outline-none sm:text-base"
        >
          <button
            ref={scopeTriggerRef}
            type="button"
            aria-expanded={open === 'scope'}
            aria-controls={`${pathId}-panel`}
            aria-describedby={`${pathId}-scope-hint`}
            onClick={() => toggle('scope')}
            className={triggerClass}
          >
            <span className="min-w-0 text-balance hyphens-auto line-clamp-2 sm:line-clamp-none sm:truncate">{title}</span>
            <IconChevronDown className={`size-4 shrink-0 transition-transform motion-reduce:transition-none ${open === 'scope' ? 'rotate-180' : ''}`} />
          </button>
        </h1>
        <span id={`${pathId}-catalog-hint`} hidden>{catalog.metadata.title} – Katalog wechseln</span>
        <span id={`${pathId}-scope-hint`} hidden>Bereich wechseln</span>
      </nav>

      {open && (
        <nav
          ref={panelRef}
          id={`${pathId}-panel`}
          aria-label={open === 'catalog' ? 'Katalogauswahl' : 'Bereichsauswahl'}
          className="absolute top-full z-30 mt-px w-md max-w-[calc(100vw-1rem)] rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface-base)] shadow-[var(--shadow-overlay)]"
        >
          <div aria-hidden="true" className="flex justify-between gap-2 border-b border-[var(--color-border-default)] bg-[var(--color-surface-subtle)] px-3 py-2 text-xs font-semibold text-[var(--color-text-secondary)]">
            <span>{open === 'catalog' ? 'Kataloge' : scopeHeading}</span>
            <span className="font-normal">Kontrollen</span>
          </div>
          {open === 'catalog' ? (
            <div className="max-h-[48dvh] overflow-y-auto overscroll-contain p-1">
              <output className="sr-only">{load.announcement}</output>
              <CatalogChoiceList items={items} activeKey={activeKey} idPrefix={`${pathId}-catalog`} load={load} fullText />
            </div>
          ) : (
            <ul onScroll={tooltip.onListScroll} className="max-h-[48dvh] space-y-0.5 overflow-y-auto overscroll-contain p-1">
              <li>
                <ScopeChoice
                  href={buildCatalogUrl(activeKey)}
                  title="Alle Kontrollen"
                  count={catalog.totalControls}
                  current={!scopeId}
                  onSelectCurrent={() => close(true)}
                />
              </li>
              {addressable.map((practice) => {
                const descriptionId = practice.description ? `${pathId}-description-${practice.id}` : undefined;
                return (
                  <li key={practice.id}>
                    <ScopeChoice
                      href={buildGroupUrl(activeKey, practice.id)}
                      code={practice.label}
                      title={practice.title}
                      count={practice.controlCount}
                      current={practice.id === scopeId}
                      initialFocus={practice.id === topicPracticeId}
                      practiceId={descriptionId && practice.id}
                      descriptionId={descriptionId}
                      onSelectCurrent={() => close(true)}
                      handlers={descriptionId ? tooltip.rowHandlers(practice.id) : undefined}
                    />
                    {descriptionId && <span id={descriptionId} hidden>{practice.description}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </nav>
      )}

      {open === 'scope' && tipPractice?.description && (
        <div
          ref={tooltipRef}
          role="tooltip"
          aria-hidden="true"
          {...tooltip.tooltipHandlers}
          className="fixed z-50 max-h-[calc(100dvh-1rem)] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-lg border border-[var(--color-border-default)] bg-[var(--color-surface-raised)] px-3 py-2.5 text-xs/relaxed text-[var(--color-text-primary)] shadow-[var(--shadow-overlay)] wrap-anywhere"
        >
          <strong className="mb-1 block font-semibold">{tipPractice.title}</strong>
          <p className="whitespace-pre-line">{tipPractice.description}</p>
        </div>
      )}
    </div>
  );
}

/**
 * Pfad „Katalog / Bereich“ der Werkzeugleiste. Jedes Pfadglied öffnet eine an ihm verankerte Auswahl:
 * die Kataloge mit Nachladen wie im Schnellwechsel der Seitenleiste, die adressierbaren obersten Gruppen des
 * geöffneten Katalogs samt „Alle Kontrollen“. Ohne geladenen Katalog bleibt es bei der Überschrift.
 */
export function CatalogScopePath({ title, scopeId }: CatalogScopePathProps) {
  const { catalog } = useCatalog();
  if (catalog) return <ScopePathPicker title={title} scopeId={scopeId} catalog={catalog} />;
  return (
    <h1 data-catalog-scope-heading tabIndex={-1} className="min-w-0 text-lg/title text-balance hyphens-auto line-clamp-2 sm:line-clamp-none sm:truncate sm:text-base font-bold text-[var(--color-text-primary)] focus:outline-none">
      {title}
    </h1>
  );
}
