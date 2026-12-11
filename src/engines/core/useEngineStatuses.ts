import { useSyncExternalStore } from 'react';
import { engineManager } from './EngineManager';
import type { EngineStatus } from '../../types';

const subscribe = (fn: () => void) => engineManager.subscribe(fn);
const getSnapshot = (): EngineStatus[] => engineManager.getStatuses();

export function useEngineStatuses(): EngineStatus[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
