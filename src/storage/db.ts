import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { InstalledModel, DownloadTask, Conversation, AppSettings, ActivityEvent } from '../types';

interface VessieDB extends DBSchema {
  models: { key: string; value: InstalledModel; indexes: { 'by-installedAt': number } };
  downloads: { key: string; value: DownloadTask; indexes: { 'by-status': string; 'by-modelId': string; 'by-createdAt': number } };
  conversations: { key: string; value: Conversation; indexes: { 'by-updatedAt': number } };
  settings: { key: string; value: AppSettings };
  activities: { key: string; value: ActivityEvent; indexes: { 'by-createdAt': number } };
  kv: { key: string; value: { key: string; value: unknown } };
}

let dbPromise: Promise<IDBPDatabase<VessieDB>> | null = null;

export function getDB() {
  if (!dbPromise) {
    dbPromise = openDB<VessieDB>('vessie-ai-studio', 2, {
      upgrade(db, oldVersion) {
        if (oldVersion < 2) {
          // v2: índice de downloads por criação (migração aditiva, sem apagar dados)
          try {
            const downloadsStore = db.transaction('downloads', 'versionchange')?.objectStore?.('downloads');
            if (downloadsStore && !downloadsStore.indexNames.contains('by-createdAt')) downloadsStore.createIndex?.('by-createdAt', 'createdAt');
          } catch { /* store ainda será criado logo abaixo na v1 */ }
        }
        if (oldVersion >= 1) return;
        const models = db.createObjectStore('models', { keyPath: 'id' });
        models.createIndex('by-installedAt', 'installedAt');
        const downloads = db.createObjectStore('downloads', { keyPath: 'id' });
        downloads.createIndex('by-status', 'status');
        downloads.createIndex('by-modelId', 'modelId');
        downloads.createIndex('by-createdAt', 'createdAt');
        const conv = db.createObjectStore('conversations', { keyPath: 'id' });
        conv.createIndex('by-updatedAt', 'updatedAt');
        db.createObjectStore('settings', { keyPath: 'key' } as any);
        const act = db.createObjectStore('activities', { keyPath: 'id' });
        act.createIndex('by-createdAt', 'createdAt');
        db.createObjectStore('kv', { keyPath: 'key' });
      },
    });
  }
  return dbPromise;
}

export const defaultSettings: AppSettings = {
  theme: 'dark',
  language: 'pt-BR',
  defaultTemperature: 0.7,
  defaultTopP: 0.95,
  defaultMaxTokens: 1024,
  defaultContextLength: 4096,
  maxConcurrentDownloads: 2,
  telemetryEnabled: false,
  persistHistory: true,
  showAdvancedMetrics: false,
};

export async function loadSettings(): Promise<AppSettings> {
  const db = await getDB();
  const row = await db.get('kv', 'settings');
  return { ...defaultSettings, ...((row?.value as Partial<AppSettings>) || {}) };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await getDB();
  await db.put('kv', { key: 'settings', value: settings });
}

export async function getAllModels(): Promise<InstalledModel[]> {
  const db = await getDB();
  return (await db.getAll('models')).sort((a, b) => b.installedAt - a.installedAt);
}
export async function putModel(model: InstalledModel) { const db = await getDB(); await db.put('models', model); }
export async function deleteModel(id: string) { const db = await getDB(); await db.delete('models', id); }
export async function getModel(id: string) { const db = await getDB(); return db.get('models', id); }

export async function getAllDownloads(): Promise<DownloadTask[]> {
  const db = await getDB();
  return (await db.getAll('downloads')).sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function putDownload(task: DownloadTask) { const db = await getDB(); await db.put('downloads', task); }
export async function deleteDownload(id: string) { const db = await getDB(); await db.delete('downloads', id); }
export async function getDownload(id: string) { const db = await getDB(); return db.get('downloads', id); }

export async function getAllConversations(): Promise<Conversation[]> {
  const db = await getDB();
  return (await db.getAll('conversations')).sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function putConversation(c: Conversation) { const db = await getDB(); await db.put('conversations', c); }
export async function deleteConversation(id: string) { const db = await getDB(); await db.delete('conversations', id); }
export async function getConversation(id: string) { const db = await getDB(); return db.get('conversations', id); }

export async function addActivity(event: ActivityEvent) {
  const db = await getDB();
  await db.put('activities', event);
  // keep last 200
  const all = await db.getAllFromIndex('activities', 'by-createdAt');
  if (all.length > 200) {
    const toDelete = all.slice(0, all.length - 200);
    const tx = db.transaction('activities', 'readwrite');
    for (const a of toDelete) await tx.store.delete(a.id);
    await tx.done;
  }
}
export async function getActivities(limit = 50): Promise<ActivityEvent[]> {
  const db = await getDB();
  const all = await db.getAllFromIndex('activities', 'by-createdAt');
  return all.slice(-limit).reverse();
}
export async function clearActivities() {
  const db = await getDB();
  await db.clear('activities');
}

export async function pruneActivities(keep = 20): Promise<number> {
  const db = await getDB();
  const all = await db.getAllFromIndex('activities', 'by-createdAt');
  if (all.length <= keep) return 0;
  const remove = all.slice(0, all.length - keep);
  const tx = db.transaction('activities', 'readwrite');
  for (const a of remove) await tx.store.delete(a.id);
  await tx.done;
  return remove.length;
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await getDB();
  const row = await db.get('kv', key);
  return row?.value as T | undefined;
}
export async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await getDB();
  await db.put('kv', { key, value });
}
