import { useCallback } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { useWorkspace } from '@/hooks/useWorkspace';

/** Zustand eines Aufgabenlinks: ein fester Schalter ohne Angaben aus den Dokumenten. */
export const TASK_ARRIVAL_STATE = { fromTask: true } as const;

/**
 * Ref der Seitenüberschrift: Der erste Aufbau nach einem Aufgabenlink erhält den Fokus, spätere Neuaufbauten nicht.
 * Der Auftrag gehört zu diesem einen Seitenwechsel; jeder andere Aufruf derselben Adresse trägt ihn nicht.
 */
export function useTaskArrival() {
  const { taskView } = useWorkspace();
  const { key, state } = useLocation();
  // Neuladen und Zurück behalten den Zustand des Verlaufseintrags, sind aber kein Aufgabenlink.
  const pushed = useNavigationType() === 'PUSH';
  const fromTask = pushed && (state as { fromTask?: unknown } | null)?.fromTask === true;
  return useCallback((heading: HTMLHeadingElement | null) => {
    if (!heading || !fromTask || taskView.arrived.has(key)) return;
    // Nur der laufende Seitenwechsel zählt; ältere Einträge erreicht man bloß noch über den Verlauf.
    taskView.arrived.clear();
    taskView.arrived.add(key);
    heading.focus();
  }, [taskView, key, fromTask]);
}
