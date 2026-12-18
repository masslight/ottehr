import { useEffect, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { useCommandPaletteStore } from '../state/command-palette.store';

export function usePendingQuickPick<T = unknown>(category: string, handler: (payload: T) => void, ready = true): void {
  const pendingQuickPick = useCommandPaletteStore((state) => state.pendingQuickPick);
  const setPendingQuickPick = useCommandPaletteStore((state) => state.setPendingQuickPick);
  const { id: appointmentId } = useParams();
  const handlerRef = useRef(handler);

  handlerRef.current = handler;

  useEffect(() => {
    if (!pendingQuickPick || pendingQuickPick.category !== category) {
      return;
    }

    if (pendingQuickPick.appointmentId !== appointmentId) {
      setPendingQuickPick(null);
      return;
    }

    if (!ready) {
      return;
    }

    const timer = window.setTimeout(() => {
      handlerRef.current(pendingQuickPick.payload as T);
      setPendingQuickPick(null);
    }, 100);

    return () => window.clearTimeout(timer);
  }, [appointmentId, category, pendingQuickPick, ready, setPendingQuickPick]);
}
