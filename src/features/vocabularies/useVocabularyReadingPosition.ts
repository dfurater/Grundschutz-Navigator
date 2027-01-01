import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType, type Location } from 'react-router';
import { OWN_SCROLL_AREA_QUERY } from '@/hooks/breakpointQueries';
import { useGlobalEventListener } from '@/hooks/useGlobalEventListener';

/** Leseposition je Verlaufseintrag; gilt bis zum Neuladen der Anwendung. */
const readingPositions = new Map<string, number>();

/** Zählt die Einträge nativer Sprungziele; mit dem Startzeitpunkt der Seite auch nach dem Neuladen eindeutig. */
let nativeEntryCount = 0;

/** Ab `md` scrollt der Seiteninhalt (`PageScroll`), darunter das Dokument. */
function scrollerOf(link: HTMLElement): Element | null {
  return globalThis.matchMedia?.(OWN_SCROLL_AREA_QUERY).matches
    ? link.closest('[data-page-scroll]')
    : document.scrollingElement;
}

/**
 * Native Sprungziele wie `#main-content` legen Einträge ohne Zustand an, die React
 * Router alle unter dem Schlüssel `default` führt. Der Eintrag erhält deshalb einen
 * eigenen Schlüssel, den der Router bei Zurück und Vorwärts als `location.key` liefert.
 * Bis dahin bleibt `location.key` auf `default`, maßgeblich ist `history.state`.
 */
function historyKeyOf(location: Location): string {
  if (!location.hash || location.key !== 'default') return location.key;
  const { history } = globalThis;
  if (history.state?.key) return history.state.key;
  nativeEntryCount += 1;
  const key = `${performance.timeOrigin}-${nativeEntryCount}`;
  // `idx: null` entspricht für den Router einem Eintrag ohne Zustand.
  history.replaceState({ idx: null, ...history.state, key }, '');
  return key;
}

/**
 * Leseposition und Fokus der Vokabularseite (GSPP-782). Der zurückgegebene Ref
 * gehört an den Link des gewählten Eintrags; `routeId` und `value` sind
 * `undefined`, solange die Liste nicht steht bzw. kein gültiger Wert gewählt ist.
 *
 * - Hat der Verlaufseintrag eine gemerkte Position, gilt sie, auch wenn der
 *   Begriff dort nicht sichtbar ist.
 * - Sonst beginnt die Ansicht am Eintrag. Eine Auswahl in der stehenden Liste
 *   scrollt nur, wenn der Eintrag samt Details nicht vollständig sichtbar ist;
 *   ein reiner Hashwechsel lässt die Position stehen.
 * - Zurück und Vorwärts geben den Fokus nur weiter, wenn er noch auf dem Link
 *   des vorigen Eintrags liegt.
 */
export function useVocabularyReadingPosition(routeId: string | undefined, value: string | undefined) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const linkRef = useRef<HTMLAnchorElement>(null);
  const shownRef = useRef<{ routeId: string | undefined; link: HTMLAnchorElement | null } | null>(null);
  const recordingKeyRef = useRef<string | null>(null);

  const recordPosition = () => {
    const scroller = linkRef.current && scrollerOf(linkRef.current);
    if (scroller && recordingKeyRef.current !== null) {
      readingPositions.set(recordingKeyRef.current, scroller.scrollTop);
    }
  };

  useLayoutEffect(() => {
    const link = linkRef.current;
    const shown = shownRef.current;
    shownRef.current = { routeId, link };
    const scroller = link && scrollerOf(link);
    if (!scroller) return;

    const historyKey = historyKeyOf(location);
    const position = readingPositions.get(historyKey);
    if (position !== undefined) {
      scroller.scrollTop = position;
    } else if (!location.hash || shown?.link !== link) {
      const selectedInList = navigationType === 'PUSH' && shown?.routeId === routeId;
      link.parentElement?.scrollIntoView?.({ block: selectedInList ? 'nearest' : 'start' });
    }

    if (navigationType === 'POP' && shown?.link && document.activeElement === shown.link) {
      link.focus({ preventScroll: true });
    }

    recordingKeyRef.current = historyKey;
    recordPosition();
    return () => { recordingKeyRef.current = null; };
  }, [location, navigationType, routeId, value]);

  useGlobalEventListener('document', 'scroll', recordPosition, value !== undefined, undefined, true);
  // Nach `popstate` stellt der Browser die Dokumentposition des Zieleintrags her,
  // möglicherweise bevor der Router ihn zeigt; sie gehört nicht zum bisherigen Eintrag.
  useGlobalEventListener('window', 'popstate', () => { recordingKeyRef.current = null; }, value !== undefined);

  return linkRef;
}
