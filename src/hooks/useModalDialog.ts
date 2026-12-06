import { useLayoutEffect, useRef } from 'react';

const FOCUSABLE_SELECTORS = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Nur bedienbare Ziele: Ein Element in `[hidden]` oder `[inert]` nimmt keinen
 * Fokus an, etwa die Links einer geschlossenen Legende, ebenso ein nativ
 * deaktiviertes, auch über ein deaktiviertes `fieldset` (`:disabled`). Wäre es das erste oder
 * letzte Ziel, bräche der Tab-Umlauf an diesem Ende. `checkVisibility` erfasst
 * zusätzlich per CSS verborgene Elemente; jsdom kennt die Methode nicht.
 */
function isOperable(el: HTMLElement): boolean {
  if (el.matches(':disabled') || el.closest('[hidden],[inert]')) return false;
  return typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true });
}

function getFocusable(el: HTMLElement): HTMLElement[] {
  return Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTORS)).filter(isOperable);
}

/**
 * Hält Tab und Shift+Tab im Dialog, auch über beide Enden hinweg. Der Fokus
 * kann vor dem ersten Ziel liegen, etwa auf einer programmatisch fokussierten
 * Überschrift mit `tabIndex=-1`; Shift+Tab führt von dort zum letzten Ziel.
 */
function wrapTabKey(el: HTMLElement) {
  return (e: KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const focusable = getFocusable(el);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable.at(-1)!;
    const active = document.activeElement;
    if (!active) return;
    const before = (target: Node) => (target.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
    const after = (target: Node) => (target.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    if (e.shiftKey) {
      if (active === first || before(first)) { e.preventDefault(); last.focus(); }
    } else if (active === last || after(last)) {
      e.preventDefault();
      first.focus();
    }
  };
}

// Stapel offener modaler Ebenen (GSPP-503). Eine Ebene ist das direkte Kind
// von `body`, das den Dialog enthält — bei `ModalPortal` dessen Hülle mit
// Abdunklung und Dialog. Nur die oberste Ebene bleibt bedienbar; alle anderen
// Kinder von `body` (App-Wurzel `#root` und tiefere Ebenen) werden `inert`.
// Entfernt wird nur ein `inert`, das diese Isolation selbst gesetzt hat.
//
// Jede Ebene merkt sich ihr Rückkehrziel. Überlappende Dialoge, etwa ein Sheet
// und das Detail-Overlay auf dem Tablet, dürfen in beliebiger
// Reihenfolge enden: Schließt eine Ebene unter einer anderen, erbt die Ebene
// darüber deren Rückkehrziel, falls ihr eigenes in der schließenden Ebene lag.
interface ModalLayer {
  readonly element: HTMLElement;
  returnTo: HTMLElement | null;
  readonly dismiss: () => void;
}

const layers: ModalLayer[] = [];
const isolatedByModal = new Set<Element>();

function layerElementOf(el: HTMLElement): HTMLElement {
  let layer = el;
  while (layer.parentElement && layer.parentElement !== document.body) {
    layer = layer.parentElement;
  }
  return layer;
}

function syncIsolation(): void {
  for (const el of isolatedByModal) el.removeAttribute('inert');
  isolatedByModal.clear();
  const top = layers.at(-1);
  if (!top) return;
  for (const child of Array.from(document.body.children)) {
    if (child === top.element || child.hasAttribute('inert')) continue;
    child.setAttribute('inert', '');
    isolatedByModal.add(child);
  }
}

function openLayer(dialog: HTMLElement, dismiss: () => void, returnFocus: HTMLElement | null): ModalLayer {
  const layer: ModalLayer = {
    element: layerElementOf(dialog),
    dismiss,
    returnTo: returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null),
  };
  layers.push(layer);
  syncIsolation();
  // Erstes Ziel ist die erste Aktion des Dialogs, nicht seine Schließaktion
  // (`data-dialog-close`); nur ohne andere Aktion erhält sie den Fokus.
  const focusable = getFocusable(dialog);
  const initialFocus = focusable.find((el) => el.dataset.dialogClose === undefined) ?? focusable[0];
  if (initialFocus && !dialog.contains(document.activeElement)) {
    initialFocus.focus();
  }
  return layer;
}

function closeLayer(layer: ModalLayer): void {
  const index = layers.indexOf(layer);
  if (index === -1) return;
  const above = layers[index + 1];
  if (above && (!above.returnTo || layer.element.contains(above.returnTo))) {
    above.returnTo = layer.returnTo;
  }
  layers.splice(index, 1);
  // Erst die Isolation aufheben, dann den Fokus setzen: Ein Element in einem
  // inerten Teilbaum nimmt keinen Fokus an.
  syncIsolation();
  if (above) return;
  // Zurückgegeben wird nur ein verlorener Fokus (im Dialog oder auf `body`).
  // Hat die neue Ansicht ihn schon gesetzt, etwa die mobile Detailseite nach
  // einem Breitenwechsel, bleibt er dort.
  const active = document.activeElement;
  const focusLost = !active || active === document.body || layer.element.contains(active);
  if (focusLost && layer.returnTo?.isConnected) layer.returnTo.focus();
}

/** Beendet alle registrierten Dialoge über ihre bestehenden Schließpfade. */
export function dismissModalDialogs(): void {
  // Snapshot von oben nach unten: Ein Callback kann seine Ebene synchron abbauen.
  for (const layer of [...layers].reverse()) layer.dismiss();
}

/** Elternknoten modaler Ebenen: `body`, also neben `#root` (`ModalPortal`). */
export function useModalLayerTarget(): HTMLElement {
  return document.body;
}

/**
 * Modaler Lebenszyklus eines Dialogs (GSPP-503): Fokusfalle, Isolation des
 * Hintergrunds per `inert` und Fokus-Rückkehr. Der Dialog muss außerhalb von
 * `#root` hängen (`ModalPortal`), sonst würde er mit dem Hintergrund inert.
 *
 * Läuft als Layout-Effekt: Das Ende der Isolation fällt so in die
 * Mutationsphase, vor die Layout-Effekte einer nachfolgenden Ansicht, die
 * selbst den Fokus setzen (`useDocumentDetailPage`).
 */
export function useModalDialog(
  ref: React.RefObject<HTMLElement | null>,
  active: boolean,
  onDismiss: () => void,
  /** Rückkehrziel, wenn der Auslöser den Fokus vor dem Öffnen verliert, etwa weil er bis dahin gesperrt ist. */
  returnFocus?: React.RefObject<HTMLElement | null>,
) {
  const dismissRef = useRef(onDismiss);
  useLayoutEffect(() => { dismissRef.current = onDismiss; }, [onDismiss]);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!active || !dialog) return;
    const handleKeyDown = wrapTabKey(dialog);
    dialog.addEventListener('keydown', handleKeyDown);
    const layer = openLayer(dialog, () => dismissRef.current(), returnFocus?.current ?? null);
    return () => {
      dialog.removeEventListener('keydown', handleKeyDown);
      closeLayer(layer);
    };
  }, [active, ref, returnFocus]);
}
