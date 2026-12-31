import { useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import { useCatalog } from '@/hooks/useCatalog';
import { buildGroupUrl } from '@/app/routes';
import { groupDisplayId } from '@/domain/identifierDisplay';
import type { Practice } from '@/domain/models';

/**
 * Stabiler Listen-Key je Praktik (S6479): die Datensatz-ID, sonst ein
 * persistenter Fallback-Key aus der Objektidentität (WeakMap). Ein
 * inhaltsbasierter Tiebreak (Label, altIdentifier, Nummerierung nach
 * Listenposition) wäre positionsabhängig — nach einem Umsortieren würde die
 * Position den alten Key behalten, während ein anderer Datensatz erscheint
 * (Greptile-P1, PR #156, T-Rex-Repro). Die Objektidentität ist dagegen pro
 * Datensatz stabil und reihenfolgeunabhängig, auch für inhaltlich identische
 * Duplikate; beim Neuladen des Katalogs entstehen neue Objekte und damit neue
 * Keys (Remount der statischen Liste ist unbeobachtbar).
 */
const fallbackKeysByPractice = new WeakMap<Practice, string>();
let nextFallbackKeyNumber = 0;

function getFallbackKey(practice: Practice): string {
  const existing = fallbackKeysByPractice.get(practice);
  if (existing !== undefined) {
    return existing;
  }
  nextFallbackKeyNumber += 1;
  const generated = `ohne-id-${nextFallbackKeyNumber}`;
  fallbackKeysByPractice.set(practice, generated);
  return generated;
}

export function buildPracticeListKey(practice: Practice): string {
  return practice.id ?? getFallbackKey(practice);
}

// Der Rendermodus ändert sich während der Lebensdauer einer Instanz nicht.
const subscribeToRenderMode = () => () => {};

export function HomePage() {
  const isClientRender = useSyncExternalStore(subscribeToRenderMode, () => true, () => false);
  const { catalog, loading } = useCatalog();
  const catalogStats = catalog
    ? {
        practices: catalog.practices.length,
        topics: catalog.practices.reduce(
          (total, practice) => total + practice.topics.length,
          0,
        ),
        controls: catalog.practices.reduce(
          (total, practice) => total + practice.controlCount,
          0,
        ),
      }
    : null;

  return (
    <div className="mx-auto max-w-3xl px-6 pt-8 pb-12">
      {/* Header */}
      <header className="flex items-start pb-6">
        <div className="min-w-0">
          <h1 className="type-page-title text-[var(--color-text-primary)]">
            Grundschutz++ Navigator
          </h1>
          <p className="catalog-prose-text type-secondary mt-0.5 text-[var(--color-text-secondary)]">
            Werkzeug zum Durchsuchen, Filtern und Exportieren des offiziellen
            Grundschutz++-Anwenderkatalogs des BSI. Kein Angebot des BSI.
          </p>
        </div>
      </header>

      <section
        aria-labelledby="grundschutz-summary-heading"
        className="border-t border-[var(--color-border-subtle)] pt-6"
      >
        <h2
          id="grundschutz-summary-heading"
          className="type-meta text-[var(--color-text-secondary)]"
        >
          Was ist Grundschutz++?
        </h2>
        <p className="home-introduction catalog-prose-text mt-3 text-sm leading-relaxed text-[var(--color-text-primary)]">
          Grundschutz++ ist ein fortentwickelter Anwenderkatalog des BSI im
          Kontext des IT-Grundschutzes. Er liegt maschinenlesbar im
          OSCAL-Format vor und verbindet methodische mit konkreten
          technisch-organisatorischen Anforderungen. Mehr dazu unter{' '}
          <Link to="/about/" className="catalog-prose-link">
            Über das Projekt
          </Link>
          .
        </p>
      </section>

      {catalogStats && (
        <p className="type-meta mt-4 text-[var(--color-text-secondary)] tabular-nums">
          {catalogStats.practices} Praktiken &middot;{' '}
          {catalogStats.topics} Themen &middot; {catalogStats.controls}{' '}
          Kontrollen
        </p>
      )}

      {/* Practice register */}
      {(loading || !isClientRender) && (
        <div className="min-h-dvh py-8 text-center md:min-h-0">
          {isClientRender ? (
            <output
              className="inline-block w-5 h-5 animate-spin rounded-full border-2 border-[var(--color-border-default)] border-t-[var(--color-accent-default)]"
              aria-label="Katalog wird geladen"
            />
          ) : (
            <span className="inline-block w-5 h-5" />
          )}
        </div>
      )}

      {catalog && (
        <section aria-label="Praktiken-Register" className="mt-8">
          {/* Column header — same grid as data rows */}
          <div className="grid grid-cols-[3.5rem_1fr] sm:grid-cols-[3.5rem_1fr_4.5rem_4rem] items-baseline gap-x-3 px-4 pb-2">
            <span className="type-secondary text-[var(--color-text-muted)]">
              Abk.
            </span>
            <span className="type-secondary text-[var(--color-text-muted)]">
              Praktik
            </span>
            <span className="type-secondary text-right text-[var(--color-text-muted)] hidden sm:block">
              Themen
            </span>
            <span className="type-secondary text-right text-[var(--color-text-muted)] hidden sm:block">
              Kontrollen
            </span>
          </div>

          <div className="border border-[var(--color-border-default)] rounded-[var(--radius-md)] bg-[var(--color-surface-base)] divide-y divide-[var(--color-border-subtle)]">
            {catalog.practices.map((practice) => {
              const listKey = buildPracticeListKey(practice);
              const cells = (
                <>
                  <span className="catalog-reference-text text-xs text-[var(--color-accent-default)]">
                    {practice.label}
                  </span>
                  <span className="type-object-title min-w-0 truncate">
                    {practice.title}
                  </span>
                  <span className="type-meta text-right text-[var(--color-text-muted)] tabular-nums hidden sm:block">
                    {practice.topics.length}
                  </span>
                  <span className="type-meta text-right text-[var(--color-text-muted)] tabular-nums hidden sm:block">
                    {practice.controlCount}
                  </span>
                </>
              );
              const rowClass =
                'grid grid-cols-[3.5rem_1fr] sm:grid-cols-[3.5rem_1fr_4.5rem_4rem] items-baseline gap-x-3 px-4 py-2.5';

              // Eine Gruppe ohne `id` ist nicht adressierbar (OSCAL 1.1.3:
              // `group.id` ist optional). Sie bleibt vollständig sichtbar,
              // erzeugt aber kein Navigationsziel (GSPP-242). Als stabiler,
              // eindeutiger Key dient `buildPracticeListKey` statt des
              // Array-Index (S6479).
              const routeId = groupDisplayId(practice);
              return routeId === undefined ? (
                <div key={listKey} className={rowClass}>
                  {cells}
                </div>
              ) : (
                <Link
                  key={listKey}
                  to={buildGroupUrl(catalog.catalogKey, routeId)}
                  className={`${rowClass} hover:bg-[var(--color-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-focus-ring)] transition-colors`}
                >
                  {cells}
                </Link>
              );
            })}
          </div>
        </section>
      )}

    </div>
  );
}
