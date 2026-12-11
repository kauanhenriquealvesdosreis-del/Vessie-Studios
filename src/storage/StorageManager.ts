import type { InstalledModel } from '../types';
import { getAllModels, putModel, deleteModel, getModel, getAllDownloads } from './db';

function sanitize(segment: string): string {
  return segment.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').slice(0, 180);
}

export function modelDirName(modelId: string) { return sanitize(modelId.replace(/\//g, '__')); }

async function getRoot(): Promise<FileSystemDirectoryHandle> {
  if (!navigator.storage || !('getDirectory' in navigator.storage)) {
    throw new Error('OPFS não está disponível neste navegador. Use Chrome/Edge atualizados.');
  }
  return await navigator.storage.getDirectory();
}

async function ensureDir(root: FileSystemDirectoryHandle, parts: string[]): Promise<FileSystemDirectoryHandle> {
  let cur = root;
  for (const p of parts) cur = await cur.getDirectoryHandle(p, { create: true });
  return cur;
}

async function getDirIfExists(root: FileSystemDirectoryHandle, parts: string[]): Promise<FileSystemDirectoryHandle | null> {
  let cur: FileSystemDirectoryHandle = root;
  for (const p of parts) {
    try { cur = await cur.getDirectoryHandle(p, { create: false }); }
    catch { return null; }
  }
  return cur;
}

export const StorageManager = {
  async isOpfsAvailable(): Promise<boolean> {
    try { await getRoot(); return true; } catch { return false; }
  },

  async estimate() {
    if (!navigator.storage?.estimate) return { usage: 0, quota: 0 };
    const e = await navigator.storage.estimate();
    return { usage: e.usage || 0, quota: e.quota || 0 };
  },

  async persist(): Promise<boolean> {
    if (!navigator.storage?.persist) return false;
    try { return await navigator.storage.persist(); } catch { return false; }
  },

  async persisted(): Promise<boolean> {
    if (!navigator.storage?.persisted) return false;
    try { return await navigator.storage.persisted(); } catch { return false; }
  },

  async writeChunk(modelId: string, fileName: string, chunk: Uint8Array, offset: number): Promise<void> {
    const root = await getRoot();
    const dir = await ensureDir(root, ['models', modelDirName(modelId)]);
    const handle = await dir.getFileHandle(sanitize(fileName), { create: true });
    // Use sync access handle when available in worker, else fallback to writable
    const anyHandle = handle as any;
    if (anyHandle.createSyncAccessHandle) {
      const sync = await anyHandle.createSyncAccessHandle();
      try {
        sync.write(chunk, { at: offset });
        sync.flush();
      } finally {
        sync.close();
      }
      return;
    }
    // Fallback: read existing, append (not ideal for huge files) - but this path is rare in main thread
    // Better: use writable with keepExistingData
    const writable = await (handle as any).createWritable({ keepExistingData: true });
    await writable.seek(offset);
    await writable.write(chunk);
    await writable.close();
  },

  async getFileHandle(modelId: string, fileName: string): Promise<FileSystemFileHandle> {
    const root = await getRoot();
    const dir = await ensureDir(root, ['models', modelDirName(modelId)]);
    return await dir.getFileHandle(sanitize(fileName), { create: true });
  },

  async getFile(modelId: string, fileName: string): Promise<File | null> {
    const root = await getRoot();
    const dir = await getDirIfExists(root, ['models', modelDirName(modelId)]);
    if (!dir) return null;
    try {
      const handle = await dir.getFileHandle(sanitize(fileName), { create: false });
      return await handle.getFile();
    } catch { return null; }
  },

  async getFileSize(modelId: string, fileName: string): Promise<number> {
    const file = await this.getFile(modelId, fileName);
    return file?.size ?? 0;
  },

  async deleteModelFiles(modelId: string): Promise<void> {
    const root = await getRoot();
    try {
      const modelsDir = await root.getDirectoryHandle('models', { create: false });
      await modelsDir.removeEntry(modelDirName(modelId), { recursive: true });
    } catch { /* ignore */ }
  },

  async deleteFile(modelId: string, fileName: string): Promise<void> {
    const root = await getRoot();
    const dir = await getDirIfExists(root, ['models', modelDirName(modelId)]);
    if (!dir) return;
    try { await dir.removeEntry(sanitize(fileName)); } catch { /* ignore */ }
  },

  async listStoredModels(): Promise<InstalledModel[]> {
    return getAllModels();
  },

  async saveModelMeta(model: InstalledModel) { await putModel(model); },
  async removeModelMeta(id: string) { await deleteModel(id); },
  async getModelMeta(id: string) { return getModel(id); },

  async storageSummary() {
    const [estimate, models, downloads] = await Promise.all([this.estimate(), getAllModels(), getAllDownloads()]);
    const totalModelBytes = models.reduce((s, m) => s + (m.totalSize || 0), 0);
    const incompleteDownloads = downloads.filter(d => d.status !== 'completed' && d.status !== 'cancelled');
    return {
      usage: estimate.usage,
      quota: estimate.quota,
      modelsCount: models.length,
      modelsBytes: totalModelBytes,
      incompleteDownloads: incompleteDownloads.length,
      incompleteBytes: incompleteDownloads.reduce((s, d) => s + (d.downloadedBytes || 0), 0),
    };
  },

  async clearCompletedDownloadMeta() {
    const downloads = await getAllDownloads();
    const { deleteDownload } = await import('./db');
    for (const d of downloads) {
      if (d.status === 'completed' || d.status === 'cancelled') await deleteDownload(d.id);
    }
  },
};
