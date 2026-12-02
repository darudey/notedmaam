import { useSyncExternalStore } from 'react';
import { cloudSyncManager, type CloudSyncSnapshot } from './syncManager';

export function useCloudSync(): CloudSyncSnapshot {
  return useSyncExternalStore(cloudSyncManager.subscribe, cloudSyncManager.getSnapshot);
}
