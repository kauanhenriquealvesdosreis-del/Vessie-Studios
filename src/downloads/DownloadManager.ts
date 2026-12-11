import type { DownloadTask, CatalogFile, InstalledModel } from '../types';
import { getAllDownloads, putDownload, deleteDownload, getDownload, putModel, getModel } from '../storage/db';
import { StorageManager } from '../storage/StorageManager';
import { uid, now } from '../utils/id';
import { EventBus } from '../core/EventBus';
import { Sha256 } from './sha256';

type DLMap = {
  updated: DownloadTask;
  all: DownloadTask[];
};

class DownloadManagerImpl {
  private worker: Worker | null = null;
  private tasks = new Map<string, DownloadTask>();
  private listeners = new Set<() => void>();
  private maxConcurrent = 2;
  private lastPersist = new Map<string, number>();
  readonly events = new EventBus<{ log: { type: 'info' | 'error' | 'success'; message: string } }>();

  async init() {
    const existing = await getAllDownloads();
    for (const t of existing) {
      // if was downloading when app closed, mark paused (we can resume if range supported / partial file exists)
      if (t.status === 'downloading' || t.status === 'queued' || t.status === 'verifying') {
        t.status = 'paused';
        t.speed = 0;
        t.updatedAt = now();
        await putDownload(t);
      }
      this.tasks.set(t.id, t);
    }
    this.ensureWorker();
    this.notify();
  }

  private ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL('../workers/download.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this.onWorkerMessage(e.data);
    this.worker.onerror = async (e) => {
      console.error('Download worker error', e);
      this.events.emit('log', { type: 'error', message: `Worker de download falhou: ${e.message}` });
      this.worker = null;
      for (const t of this.tasks.values()) {
        if (t.status === 'downloading') {
          t.status = 'failed';
          t.error = `Worker de download falhou: ${e.message}`;
          t.speed = 0;
          t.updatedAt = now();
          await putDownload(t);
        }
      }
      this.notify();
      this.pumpQueue();
    };
    return this.worker;
  }

  private async onWorkerMessage(msg: any) {
    const t = this.tasks.get(msg.taskId);
    if (!t) return;
    if (msg.type === 'started') {
      t.totalBytes = msg.totalBytes || t.totalBytes;
      t.downloadedBytes = msg.offset || t.downloadedBytes;
      t.supportsRange = !!msg.supportsRange;
      t.etag = msg.etag || t.etag;
      t.status = 'downloading';
      t.updatedAt = now();
      await putDownload(t);
      this.notify();
    } else if (msg.type === 'progress') {
      t.downloadedBytes = msg.downloadedBytes;
      t.totalBytes = msg.totalBytes || t.totalBytes;
      t.speed = msg.speed || 0;
      t.progress = t.totalBytes > 0 ? Math.min(100, (t.downloadedBytes / t.totalBytes) * 100) : 0;
      t.status = 'downloading';
      t.updatedAt = now();
      const last = this.lastPersist.get(t.id) || 0;
      if (now() - last >= 2000) {
        this.lastPersist.set(t.id, now());
        await putDownload(t);
      }
      this.notify();
    } else if (msg.type === 'complete') {
      t.downloadedBytes = msg.downloadedBytes;
      t.totalBytes = msg.totalBytes || msg.downloadedBytes;
      t.speed = 0;
      t.status = 'verifying';
      t.updatedAt = now();
      await putDownload(t);
      this.notify();
      const integrityError = await this.verifyIntegrity(t, msg.sha256);
      if (integrityError) {
        t.status = 'failed';
        t.error = integrityError;
        t.updatedAt = now();
        await putDownload(t);
        this.events.emit('log', { type: 'error', message: `Integridade falhou (${t.fileName}): ${integrityError}` });
        this.notify();
        this.pumpQueue();
        return;
      }
      t.progress = 100;
      t.status = 'completed';
      t.updatedAt = now();
      await putDownload(t);
      this.events.emit('log', { type: 'success', message: `Download concluído: ${t.fileName}` });
      await this.finalizeModelFile(t);
      this.notify();
      this.pumpQueue();
    } else if (msg.type === 'paused') {
      t.status = 'paused';
      t.speed = 0;
      t.updatedAt = now();
      await putDownload(t);
      this.notify();
      this.pumpQueue();
    } else if (msg.type === 'cancelled') {
      t.status = 'cancelled';
      t.speed = 0;
      t.updatedAt = now();
      await putDownload(t);
      // remove partial file
      try { await StorageManager.deleteFile(t.modelId, t.fileName); } catch { /* */ }
      this.notify();
      this.pumpQueue();
    } else if (msg.type === 'error') {
      t.status = 'failed';
      t.error = msg.error;
      t.speed = 0;
      t.updatedAt = now();
      await putDownload(t);
      this.events.emit('log', { type: 'error', message: `Falha no download ${t.fileName}: ${msg.error}` });
      this.notify();
      this.pumpQueue();
    }
  }

  /** Tamanho final + SHA-256 (incremental, via stream) antes de registrar como instalado. */
  private async verifyIntegrity(t: DownloadTask, workerSha256?: string): Promise<string | null> {
    try {
      const actualSize = await StorageManager.getFileSize(t.modelId, t.fileName);
      const expected = t.totalBytes || 0;
      if (expected > 0 && actualSize !== expected) {
        return `tamanho divergente (esperado ${expected}, gravado ${actualSize}) — arquivo não registrado`;
      }
      if (t.sha256) {
        let actual = workerSha256;
        if (!actual) {
          const file = await StorageManager.getFile(t.modelId, t.fileName);
          if (!file) return 'arquivo não encontrado no OPFS para verificar';
          const hasher = new Sha256();
          const reader = file.stream().getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) hasher.update(value);
          }
          actual = hasher.hex();
        }
        if (actual.toLowerCase() !== t.sha256.toLowerCase()) {
          return `SHA-256 divergente (esperado ${t.sha256.slice(0, 12)}…, obtido ${actual.slice(0, 12)}…) — arquivo corrompido`;
        }
      }
      return null;
    } catch (e: any) {
      return `falha ao verificar integridade: ${e?.message || String(e)}`;
    }
  }

  private async finalizeModelFile(t: DownloadTask) {
    // update/install model metadata
    const existing = await getModel(t.modelId);
    const fileEntry = {
      name: t.fileName,
      size: t.totalBytes || t.downloadedBytes,
      storageKey: `models/${t.modelId}/${t.fileName}`,
      quantization: undefined as string | undefined,
      downloadedAt: now(),
    };
    if (existing) {
      const files = existing.files.filter(f => f.name !== t.fileName);
      files.push(fileEntry);
      existing.files = files;
      existing.totalSize = files.reduce((s, f) => s + f.size, 0);
      existing.lastUsedAt = now();
      await putModel(existing);
    } else {
      const model: InstalledModel = {
        id: t.modelId,
        name: t.modelId.split('/').pop() || t.modelId,
        author: t.modelId.split('/')[0] || 'unknown',
        pipelineTag: 'text-generation',
        format: t.fileName.endsWith('.gguf') ? 'gguf' : t.fileName.endsWith('.onnx') ? 'onnx' : t.fileName.endsWith('.safetensors') ? 'safetensors' : 'unknown',
        files: [fileEntry],
        totalSize: fileEntry.size,
        installedAt: now(),
        lastUsedAt: now(),
        source: 'huggingface',
      };
      await putModel(model);
    }
  }

  setMaxConcurrent(n: number) { this.maxConcurrent = Math.max(1, Math.min(6, n)); this.pumpQueue(); }

  getAll(): DownloadTask[] {
    return [...this.tasks.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getByModel(modelId: string) { return this.getAll().filter(t => t.modelId === modelId); }

  subscribe(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private notify() { for (const fn of this.listeners) fn(); }

  async enqueue(modelId: string, file: CatalogFile): Promise<DownloadTask> {
    // dedupe active
    const existing = [...this.tasks.values()].find(t => t.modelId === modelId && t.fileName === file.name && (t.status === 'queued' || t.status === 'downloading' || t.status === 'paused'));
    if (existing) return existing;

    const task: DownloadTask = {
      id: uid('dl'),
      modelId,
      fileName: file.name,
      url: file.downloadUrl,
      totalBytes: file.size || 0,
      downloadedBytes: 0,
      speed: 0,
      progress: 0,
      status: 'queued',
      sha256: file.sha256,
      createdAt: now(),
      updatedAt: now(),
    };

    // check storage quota (best-effort)
    try {
      const est = await navigator.storage.estimate();
      const free = (est.quota || 0) - (est.usage || 0);
      if (file.size && free > 0 && file.size > free) {
        task.status = 'failed';
        task.error = `Espaço insuficiente. Necessário ~${(file.size / 1024 / 1024).toFixed(0)} MB, livre ~${(free / 1024 / 1024).toFixed(0)} MB.`;
        await putDownload(task);
        this.tasks.set(task.id, task);
        this.notify();
        return task;
      }
    } catch { /* ignore */ }

    this.tasks.set(task.id, task);
    await putDownload(task);
    this.notify();
    this.pumpQueue();
    return task;
  }

  async enqueueMany(modelId: string, files: CatalogFile[]) {
    const tasks: DownloadTask[] = [];
    for (const f of files) tasks.push(await this.enqueue(modelId, f));
    return tasks;
  }

  private runningCount() { return [...this.tasks.values()].filter(t => t.status === 'downloading').length; }

  pumpQueue() {
    const avail = this.maxConcurrent - this.runningCount();
    if (avail <= 0) return;
    const queued = [...this.tasks.values()].filter(t => t.status === 'queued').sort((a,b)=>a.createdAt-b.createdAt);
    for (const t of queued.slice(0, avail)) this.startTask(t);
  }

  private async startTask(t: DownloadTask) {
    const w = this.ensureWorker();
    // determine offset from actual file
    let offset = 0;
    try {
      const size = await StorageManager.getFileSize(t.modelId, t.fileName);
      offset = size;
      // if server doesn't support range, start over
      if (t.supportsRange === false) offset = 0;
    } catch { offset = 0; }
    t.downloadedBytes = offset;
    t.status = 'downloading';
    t.updatedAt = now();
    await putDownload(t);
    this.notify();
    w.postMessage({ type: 'start', taskId: t.id, url: t.url, modelId: t.modelId, fileName: t.fileName, offset, etag: t.etag, expectedSize: t.totalBytes || undefined, expectedSha256: t.sha256 });
  }

  async pause(taskId: string) {
    const t = this.tasks.get(taskId);
    if (!t) return;
    if (t.status === 'queued') { t.status = 'paused'; t.updatedAt = now(); await putDownload(t); this.notify(); return; }
    if (t.status === 'downloading') { this.ensureWorker().postMessage({ type: 'pause', taskId }); }
  }

  async resume(taskId: string) {
    const t = this.tasks.get(taskId);
    if (!t) return;
    if (t.status === 'paused' || t.status === 'failed') {
      t.status = 'queued';
      t.error = undefined;
      t.updatedAt = now();
      await putDownload(t);
      this.notify();
      this.pumpQueue();
    }
  }

  async cancel(taskId: string) {
    const t = this.tasks.get(taskId);
    if (!t) return;
    if (t.status === 'downloading') {
      this.ensureWorker().postMessage({ type: 'cancel', taskId });
    } else {
      t.status = 'cancelled';
      t.updatedAt = now();
      await putDownload(t);
      try { await StorageManager.deleteFile(t.modelId, t.fileName); } catch { /* */ }
      this.notify();
    }
  }

  async remove(taskId: string) {
    const t = this.tasks.get(taskId);
    if (!t) return;
    if (t.status === 'downloading') {
      this.ensureWorker().postMessage({ type: 'cancel', taskId });
      for (let i = 0; i < 60; i++) {
        await new Promise<void>(r => setTimeout(r, 50));
        if (this.tasks.get(taskId)?.status === 'cancelled') break;
      }
    }
    try { await StorageManager.deleteFile(t.modelId, t.fileName); } catch { /* ignore */ }
    this.tasks.delete(taskId);
    this.lastPersist.delete(taskId);
    await deleteDownload(taskId);
    this.notify();
    this.pumpQueue();
  }

  async retry(taskId: string) { return this.resume(taskId); }
}

export const downloadManager = new DownloadManagerImpl();
