import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent, RefObject } from 'react';
import { useGlobalEventListener } from '@/hooks/useGlobalEventListener';
import { INPUT_MODALITY_ATTRIBUTE } from '@/hooks/useInputModality';

const OPEN_DELAY_MS = 220;
const CLOSE_DELAY_MS = 180;
const EDGE_GAP = 8;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/**
 * Rechts neben der Liste, sonst links davon, sonst unter oder über der Zeile; immer im Viewport und nie über der
 * Oberkante der Liste, weil darüber die Kopfzeile der App liegt. Die Höhe endet am unteren Viewportrand.
 */
export function placeTooltip(tooltip: HTMLElement, row: HTMLElement, panel: HTMLElement): void {
  const rowBox = row.getBoundingClientRect();
  const panelBox = panel.getBoundingClientRect();
  const minTop = Math.max(EDGE_GAP, panelBox.top);
  tooltip.style.maxHeight = `${globalThis.innerHeight - minTop - EDGE_GAP}px`;
  const { offsetWidth: width, offsetHeight: height } = tooltip;
  const fitsRight = panelBox.right + width <= globalThis.innerWidth - EDGE_GAP;
  const fitsLeft = panelBox.left - width >= EDGE_GAP;
  let x = rowBox.left;
  if (fitsRight) x = panelBox.right;
  else if (fitsLeft) x = panelBox.left - width;
  let y = rowBox.top;
  if (!fitsRight && !fitsLeft) {
    y = rowBox.bottom + height < globalThis.innerHeight - EDGE_GAP ? rowBox.bottom : rowBox.top - height;
  }
  tooltip.style.left = `${clamp(x, EDGE_GAP, globalThis.innerWidth - width - EDGE_GAP)}px`;
  tooltip.style.top = `${clamp(y, minTop, globalThis.innerHeight - height - EDGE_GAP)}px`;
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

  const place = () => {
    const row = rowIn(panelRef.current, practiceId);
    if (tooltipRef.current && row && panelRef.current) placeTooltip(tooltipRef.current, row, panelRef.current);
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
    dismissedId.current = null;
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
    // Der Blur beendet nur den Fokusanspruch dieser Zeile; der Tooltip einer Zeile unter dem Zeiger bleibt.
    onBlur: () => {
      if (pressedInTooltip.current || hoveredId.current === id) return;
      setPracticeId((current) => (current === id ? null : current));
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

  return { practiceId, hide, dismiss, onListScroll, rowHandlers, tooltipHandlers };
}
