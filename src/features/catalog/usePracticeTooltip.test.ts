// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { placeTooltip } from '@/features/catalog/usePracticeTooltip';

function box(element: HTMLElement, rect: { left: number; top: number; width: number; height: number }) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height }),
  );
}

/** Die Höhe folgt wie im Browser der gesetzten `max-height`. */
function tooltipOf(width: number, height: number) {
  const tooltip = document.createElement('div');
  Object.defineProperties(tooltip, {
    offsetWidth: { value: width },
    offsetHeight: { get: () => Math.min(height, Number.parseFloat(tooltip.style.maxHeight) || Infinity) },
  });
  return tooltip;
}

/** Schmaler Viewport (320 × 568 px) ohne Platz neben der Liste. */
function narrow(rowTop: number) {
  vi.stubGlobal('innerWidth', 320);
  vi.stubGlobal('innerHeight', 568);
  const panel = document.createElement('nav');
  const row = document.createElement('a');
  box(panel, { left: 8, top: 120, width: 304, height: 320 });
  box(row, { left: 12, top: rowTop, width: 296, height: 44 });
  return { panel, row };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('placeTooltip', () => {
  it('setzt den Tooltip rechts neben die Liste auf Höhe der Zeile', () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 800);
    const panel = document.createElement('nav');
    const row = document.createElement('a');
    box(panel, { left: 400, top: 100, width: 450, height: 400 });
    box(row, { left: 404, top: 200, width: 440, height: 44 });
    const tooltip = tooltipOf(320, 200);

    placeTooltip(tooltip, row, panel);

    expect([tooltip.style.left, tooltip.style.top]).toEqual(['850px', '200px']);
  });

  it('setzt den Tooltip ohne Platz neben der Liste unter die Zeile, wenn er dort ganz Platz hat', () => {
    const { panel, row } = narrow(160);
    const tooltip = tooltipOf(304, 300);

    placeTooltip(tooltip, row, panel);

    expect([tooltip.style.left, tooltip.style.top]).toEqual(['8px', '204px']);
  });

  it('setzt den Tooltip über die Zeile, wenn er nur dort ganz Platz hat', () => {
    const { panel, row } = narrow(420);
    const tooltip = tooltipOf(304, 200);

    placeTooltip(tooltip, row, panel);

    expect(tooltip.style.top).toBe('220px');
  });

  it('verdeckt bei langem Text die fokussierte Zeile nicht und begrenzt die Höhe auf die größere Seite', () => {
    const { panel, row } = narrow(200);
    const tooltip = tooltipOf(304, 570);

    placeTooltip(tooltip, row, panel);

    // Unter der Zeile (244 px) bis zum unteren Rand: 568 − 8 − 244 = 316 px.
    expect([tooltip.style.top, tooltip.style.maxHeight]).toEqual(['244px', '316px']);
  });

  it('nimmt bei langem Text den Platz über der Zeile, wenn er größer ist, und bleibt unter der Oberkante der Liste', () => {
    const { panel, row } = narrow(400);
    const tooltip = tooltipOf(304, 570);

    placeTooltip(tooltip, row, panel);

    // Über der Zeile: 400 − 120 = 280 px; darunter nur 568 − 8 − 444 = 116 px.
    expect([tooltip.style.top, tooltip.style.maxHeight]).toEqual(['120px', '280px']);
  });
});
