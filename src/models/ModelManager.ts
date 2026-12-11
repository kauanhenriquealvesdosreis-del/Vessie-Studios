import type { InstalledModel, CatalogModel } from '../types';
import { getAllModels, putModel, deleteModel, getModel } from '../storage/db';
import { StorageManager } from '../storage/StorageManager';
import { downloadManager } from '../downloads/DownloadManager';
import { now } from '../utils/id';

class ModelManagerImpl {
  private listeners = new Set<() => void>();
  subscribe(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private notify() { for (const fn of this.listeners) fn(); }

  async listInstalled(): Promise<InstalledModel[]> { return getAllModels(); }
  async get(id: string) { return getModel(id); }

  async registerCatalogModel(model: CatalogModel): Promise<InstalledModel> {
    const existing = await getModel(model.id);
    const next: InstalledModel = existing || {
      id: model.id,
      name: model.name,
      author: model.author,
      pipelineTag: model.pipelineTag,
      format: model.formats[0] || 'unknown',
      files: [],
      totalSize: model.totalSize,
      installedAt: now(),
      source: 'huggingface',
      license: model.license,
      description: model.description,
    };
    // update metadata
    next.description = model.description || next.description;
    next.license = model.license || next.license;
    next.pipelineTag = model.pipelineTag || next.pipelineTag;
    await putModel(next);
    this.notify();
    return next;
  }

  async downloadModelFiles(model: CatalogModel, files: CatalogModel['files']) {
    await this.registerCatalogModel(model);
    await downloadManager.enqueueMany(model.id, files);
    this.notify();
  }

  async toggleFavorite(id: string) {
    const m = await getModel(id);
    if (!m) return;
    m.favorite = !m.favorite;
    await putModel(m);
    this.notify();
  }

  async removeModel(id: string) {
    await StorageManager.deleteModelFiles(id);
    await deleteModel(id);
    this.notify();
  }

  async markUsed(id: string) {
    const m = await getModel(id);
    if (!m) return;
    m.lastUsedAt = now();
    await putModel(m);
    this.notify();
  }

  async importLocalFiles(modelId: string, files: FileList | File[]) {
    // Import: copy into OPFS
    const arr = Array.from(files);
    if (arr.length === 0) return;
    const name = modelId.split('/').pop() || modelId;
    const author = modelId.includes('/') ? modelId.split('/')[0] : 'local';
    const installed: InstalledModel = (await getModel(modelId)) || {
      id: modelId,
      name,
      author,
      pipelineTag: 'text-generation',
      format: 'unknown',
      files: [],
      totalSize: 0,
      installedAt: now(),
      source: 'imported',
    };
    for (const file of arr) {
      // write in chunks
      const CHUNK = 4 * 1024 * 1024;
      let offset = 0;
      while (offset < file.size) {
        const slice = file.slice(offset, offset + CHUNK);
        const buf = new Uint8Array(await slice.arrayBuffer());
        await StorageManager.writeChunk(modelId, file.name, buf, offset);
        offset += buf.byteLength;
      }
      const entry = { name: file.name, size: file.size, storageKey: `models/${modelId}/${file.name}`, downloadedAt: now() };
      installed.files = [...installed.files.filter(f => f.name !== file.name), entry];
    }
    installed.totalSize = installed.files.reduce((s, f) => s + f.size, 0);
    // detect format
    if (installed.files.some(f => f.name.endsWith('.gguf'))) installed.format = 'gguf';
    else if (installed.files.some(f => f.name.endsWith('.onnx'))) installed.format = 'onnx';
    else if (installed.files.some(f => f.name.endsWith('.safetensors'))) installed.format = 'safetensors';
    await putModel(installed);
    this.notify();
  }
}

export const modelManager = new ModelManagerImpl();
