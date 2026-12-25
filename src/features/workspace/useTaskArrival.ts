import { useCallback } from 'react';
import { useWorkspace } from '@/hooks/useWorkspace';

/** Ref der Seitenüberschrift: Der erste Aufbau nach einem Aufgabenlink erhält den Fokus, spätere Neuaufbauten nicht. */
export function useTaskArrival() {
  const { taskView } = useWorkspace();
  return useCallback((heading: HTMLHeadingElement | null) => {
    if (heading && taskView.arriving.delete('heading')) heading.focus();
  }, [taskView]);
}
