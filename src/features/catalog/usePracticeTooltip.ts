import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent, RefObject } from 'react';
import { useGlobalEventListener } from '@/hooks/useGlobalEventListener';
import { INPUT_MODALITY_ATTRIBUTE } from '@/hooks/useInputModality';

const OPEN_DELAY_MS = 220;
const CLOSE_DELAY_MS = 180;
const EDGE_GAP = 8;
/** Beim Blättern bleibt so viel vom vorigen Ausschnitt sichtbar. */
const PAGE_OVERLAP = 24;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/**
 * Rechts neben der Liste, sonst links davon, sonst unter oder über der Zeile; immer im Viewport und nie über der
 * Oberkante der Liste, weil darüber die Kopfzeile der App liegt. Die Höhe endet am unteren Viewportrand. Unter oder
 * über der Zeile verdeckt der Tooltip die Zeile samt Fokusring nie: Passt er auf keiner Seite ganz, nimmt er die
 * größere Seite und scrollt (Bild ab/auf über {@link usePracticeTooltip}).
 */
export function placeTooltip(tooltip: HTMLElement, row: HTMLElement, panel: HTMLElement): void {
  const rowBox = row.getBoundingClientRect();
  const panelBox = panel.getBoundingClientRect();
  const minTop = Math.max(EDGE_GAP, panelBox.top);
  const maxBottom = globalThis.innerHeight - EDGE_GAP;
  tooltip.style.maxHeight = `${maxBottom - minTop}px`;
  const { offsetWidth: width } = tooltip;
  let height = tooltip.offsetHeight;
  const fitsRight = panelBox.right + width <= globalThis.innerWidth - EDGE_GAP;
  const fitsLeft = panelBox.left - width >= EDGE_GAP;
  let x = rowBox.left;
  if (fitsRight) x = panelBox.right;
  else if (fitsLeft) x = panelBox.left - width;
  let y = rowBox.top;
  if (!fitsRight && !fitsLeft) {
    const below = Math.max(0, maxBottom - rowBox.bottom);
    const above = Math.max(0, rowBox.top - minTop);
    const placeBelow = height <= below || (height > above && below >= above);
    if (height > (placeBelow ? below : above)) {
      tooltip.style.maxHeight = `${placeBelow ? below : above}px`;
      height = tooltip.offsetHeight;
    }
    y = placeBelow ? Math.ceil(rowBox.bottom) : Math.floor(rowBox.top) - height;
  }
  tooltip.style.left = `${clamp(x, EDGE_GAP, globalThis.innerWidth - width - EDGE_GAP)}px`;
  tooltip.style.top = `${clamp(y, minTop, maxBottom - height)}px`;
}

const openedByPointer = () => document.documentElement.getAttribute(INPUT_MODALITY_ATTRIBUTE) === 'pointer';

/** Praktik der Zeile mit Tastaturfokus: Ihr Tooltip bleibt, solange sie fokussiert ist, auch nach Überfahren anderer Zeilen. */
const keyboardFocusedPracticeId = (panel: HTMLElement | null) => {
  const focused = document.activeElement;
  if (openedByPointer() || !(focused instanceof HTMLElement) || !panel?.contains(focused)) return null;
  return focused.dataset.practiceId ?? null;
};

const rowIn = (panel: HTMLElement | null, practiceId: string | null) =>
  practiceId ? panel?.querySelector<HTMLElement>(`[data-practice-id="${CSS.escape(practiceId)}"]`) ?? null : null;

/**
 * Quellbeschreibung einer Praktik neben der Bereichsliste (WCAG 2.2, 1.4.13): öffnet beim Überfahren nach kurzer
 * Verzögerung oder bei Tastaturfokus, lässt sich mit dem Zeiger erreichen und schließt mit Escape, ohne die Liste.
 */
export function usePracticeTooltip(panelRef: RefObject<HTMLElement | null>, tooltipRef: RefObject<HTMLElement | null>) {
  const [practiceId, setPracticeId] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Ein Klick in den Tooltip, etwa zum Markieren, verschiebt den Fokus der Zeile auf einen Vorfahren.
  const pressedInTooltip = useRef(false);
  // Per Escape geschlossen: Die fokussierte Zeile zeigt ihren Tooltip erst nach neuem Fokus oder Überfahren wieder.
  const dismissedId = useRef<string | null>(null);
  // Zeile unter dem Zeiger; ihr Anspruch endet erst beim Verlassen, nicht beim Blur.
  const hoveredId = useRef<string | null>(null);
  const clearTimer = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Längerer Text als Platz: Der Tooltip scrollt, und ein Hinweis nennt Bild ab/auf für die Tastatur.
  const [overflowing, setOverflowing] = useState(false);
  const place = () => {
    const row = rowIn(panelRef.current, practiceId);
    const tooltip = tooltipRef.current;
    if (!tooltip || !row || !panelRef.current) return;
    placeTooltip(tooltip, row, panelRef.current);
    setOverflowing(tooltip.scrollHeight > tooltip.clientHeight);
  };
  useLayoutEffect(place);
  useGlobalEventListener('window', 'resize', place, practiceId !== null);

  // Auch beim Öffnen der Auswahl: Ein Schließen ohne `pointerleave` hinterlässt keinen Zeigeranspruch.
  const hide = () => {
    clearTimer();
    hoveredId.current = null;
    setPracticeId(null);
  };
  /** Escape: schließt den Tooltip, ohne dass ihn der Rückfall auf die fokussierte Zeile wieder öffnet. */
  const dismiss = () => {
    dismissedId.current = keyboardFocusedPracticeId(panelRef.current);
    hide();
  };
  const fallBackToFocusedRow = () => {
    const focusedId = keyboardFocusedPracticeId(panelRef.current);
    setPracticeId(focusedId === dismissedId.current ? null : focusedId);
  };
  const show = (id: string, delay: number) => {
    clearTimer();
    // Nur neuer Fokus oder Überfahren der geschlossenen Zeile selbst hebt ihr Escape auf.
    if (dismissedId.current === id) dismissedId.current = null;
    // Kein Vergleich mit `practiceId`: Ein Blur derselben Runde hat ihn womöglich schon geleert.
    if (delay === 0) setPracticeId(id);
    else timer.current = setTimeout(() => setPracticeId(id), delay);
  };

  /** Beim Scrollen der Liste folgt der Tooltip seiner Zeile; eine hinausgescrollte Zeile behält keinen. */
  const onListScroll = () => {
    const row = rowIn(panelRef.current, practiceId);
    const list = row?.closest('ul');
    if (!row || !list) return;
    const rowBox = row.getBoundingClientRect();
    const listBox = list.getBoundingClientRect();
    if (rowBox.bottom <= listBox.top || rowBox.top >= listBox.bottom) hide();
    else place();
  };

  /**
   * Bild ab/auf blättert einen scrollenden Tooltip statt der Liste: Die Zeile behält Fokus und Tooltip, und der
   * ganze Quelltext bleibt per Tastatur lesbar (WCAG 2.2, 1.4.13). Liefert `true`, wenn der Tooltip die Taste nimmt.
   */
  const scrollPage = (key: string) => {
    const tooltip = tooltipRef.current;
    const direction = { PageDown: 1, PageUp: -1 }[key];
    if (!practiceId || !tooltip || direction === undefined || tooltip.scrollHeight <= tooltip.clientHeight) return false;
    tooltip.scrollTop += direction * Math.max(tooltip.clientHeight - PAGE_OVERLAP, PAGE_OVERLAP);
    return true;
  };

  const rowHandlers = (id: string) => ({
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      hoveredId.current = id;
      show(id, OPEN_DELAY_MS);
    },
    onPointerLeave: (event: PointerEvent) => {
      if (event.relatedTarget instanceof Node && tooltipRef.current?.contains(event.relatedTarget)) return;
      hoveredId.current = null;
      clearTimer();
      timer.current = setTimeout(fallBackToFocusedRow, CLOSE_DELAY_MS);
    },
    // Fokus nach Zeigereingabe öffnet nichts; Tastaturfokus öffnet sofort.
    onFocus: () => {
      if (!openedByPointer()) show(id, 0);
    },
    // Der Blur beendet nur den Fokusanspruch dieser Zeile; der Tooltip einer Zeile unter dem Zeiger bleibt oder kehrt zurück.
    onBlur: () => {
      if (pressedInTooltip.current || hoveredId.current === id) return;
      setPracticeId((current) => (current === id ? hoveredId.current : current));
    },
  });

  const tooltipHandlers = {
    onPointerEnter: clearTimer,
    onPointerDown: () => {
      pressedInTooltip.current = true;
      // Der Fokuswechsel des Klicks folgt in derselben Aufgabe; danach gilt ein Blur wieder als Verlassen.
      setTimeout(() => {
        pressedInTooltip.current = false;
      }, 0);
    },
    onPointerLeave: (event: PointerEvent) => {
      const row = rowIn(panelRef.current, practiceId);
      if (row && event.relatedTarget instanceof Node && row.contains(event.relatedTarget)) return;
      hoveredId.current = null;
      clearTimer();
      fallBackToFocusedRow();
    },
  };

  return { practiceId, overflowing, hide, dismiss, scrollPage, onListScroll, rowHandlers, tooltipHandlers };
}
