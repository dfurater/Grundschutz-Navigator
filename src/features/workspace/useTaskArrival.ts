import { useCallback } from 'react';
import { useLocation } from 'react-router';
import { useWorkspace } from '@/hooks/useWorkspace';

/**
 * Ref der Seitenüberschrift: Der erste Aufbau am Ziel eines Aufgabenlinks erhält den Fokus, spätere Neuaufbauten nicht.
 * Jede andere Überschrift verwirft den Auftrag, etwa nach einem Ziel, das nicht geladen werden konnte.
 */
export function useTaskArrival() {
  const { taskView } = useWorkspace();
  const { pathname } = useLocation();
  return useCallback((heading: HTMLHeadingElement | null) => {
    if (!heading) return;
    const arrived = taskView.arriving.has(pathname);
    taskView.arriving.clear();
    if (arrived) heading.focus();
  }, [taskView, pathname]);
}
