// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { placeTooltip } from '@/features/catalog/usePracticeTooltip';

function box(element: HTMLElement, rect: { left: number; top: number; width: number; height: number }) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height }),
  );
}

function tooltipOf(width: number, height: number) {
  const tooltip = document.createElement('div');
  Object.defineProperties(tooltip, { offsetWidth: { value: width }, offsetHeight: { value: height } });
  return tooltip;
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

  it('hält den Tooltip ohne Platz neben der Liste unter der Oberkante der Liste', () => {
    vi.stubGlobal('innerWidth', 320);
    vi.stubGlobal('innerHeight', 700);
    const panel = document.createElement('nav');
    const row = document.createElement('a');
    box(panel, { left: 8, top: 190, width: 304, height: 330 });
    box(row, { left: 12, top: 300, width: 296, height: 44 });
    const tooltip = tooltipOf(304, 440);

    placeTooltip(tooltip, row, panel);

    expect([tooltip.style.left, tooltip.style.top, tooltip.style.maxHeight]).toEqual(['8px', '190px', '502px']);
  });
});
