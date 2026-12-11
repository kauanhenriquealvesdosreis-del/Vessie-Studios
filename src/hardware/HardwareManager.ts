import type { HardwareInfo, CompatibilityReport, CatalogModel, InstalledModel } from '../types';
import { StorageManager } from '../storage/StorageManager';

export async function detectWebGPU(): Promise<HardwareInfo['webgpu']> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) {
    return { available: false, error: 'navigator.gpu não está disponível neste navegador.' };
  }
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return { available: false, error: 'Nenhum adaptador WebGPU foi retornado.' };
    let adapterName: string | undefined;
    try {
      // @ts-ignore - not in all TS libs
      const info = adapter.info || (await (adapter as any).requestAdapterInfo?.());
      adapterName = info?.description || info?.device || info?.vendor || undefined;
    } catch { /* ignore */ }
    const features = [...adapter.features.values()] as string[];
    const limits: Record<string, number> = {};
    const wanted = ['maxBufferSize','maxStorageBufferBindingSize','maxComputeWorkgroupStorageSize','maxComputeInvocationsPerWorkgroup','maxTextureDimension2D'];
    for (const k of wanted) {
      const v = (adapter.limits as any)[k];
      if (typeof v === 'number') limits[k] = v;
    }
    // request a device to confirm it actually works, then destroy
    let device: GPUDevice | null = null;
    try {
      device = await adapter.requestDevice();
      device.destroy();
    } catch (e: any) {
      return { available: false, adapterName, features, limits, error: `Falha ao criar device WebGPU: ${e?.message || e}` };
    }
    return { available: true, adapterName, features, limits, isFallbackAdapter: (adapter as any).isFallbackAdapter };
  } catch (e: any) {
    return { available: false, error: e?.message || String(e) };
  }
}

export async function getHardwareInfo(): Promise<HardwareInfo> {
  const [webgpu, storage, persisted] = await Promise.all([
    detectWebGPU(),
    StorageManager.estimate(),
    StorageManager.persisted(),
  ]);
  const mem = (performance as any).memory;
  const nav = navigator as any;
  return {
    webgpu,
    storage: { usage: storage.usage, quota: storage.quota, persisted },
    memory: {
      jsHeapUsed: mem?.usedJSHeapSize,
      jsHeapLimit: mem?.jsHeapSizeLimit,
      deviceMemoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    },
    cores: navigator.hardwareConcurrency || 0,
    platform: navigator.platform || 'unknown',
    userAgent: navigator.userAgent,
    crossOriginIsolated: !!(globalThis as any).crossOriginIsolated,
  };
}

/** Atualização leve (storage/heap) sem recriar device WebGPU — evita flicker/tela preta em refreshes periódicos. */
export async function getLightHardwareInfo(prev: HardwareInfo | null): Promise<HardwareInfo> {
  if (!prev) return getHardwareInfo();
  const [storage, persisted] = await Promise.all([StorageManager.estimate(), StorageManager.persisted()]);
  const mem = (performance as any).memory;
  return {
    ...prev,
    storage: { usage: storage.usage, quota: storage.quota, persisted },
    memory: {
      jsHeapUsed: mem?.usedJSHeapSize,
      jsHeapLimit: mem?.jsHeapSizeLimit,
      deviceMemoryGB: prev.memory.deviceMemoryGB,
    },
  };
}

export function estimateModelFit(model: CatalogModel | InstalledModel, hardware: HardwareInfo): CompatibilityReport {
  const sizeBytes = 'totalSize' in model ? model.totalSize : (model as InstalledModel).totalSize;
  // Memória estimada de inferência (heurística) ≠ armazenamento necessário (tamanho dos arquivos).
  const estimatedMemoryGB = sizeBytes > 0 ? +(sizeBytes / (1024 ** 3) * 1.3).toFixed(2) : undefined;
  const storageNeededGB = sizeBytes > 0 ? +(sizeBytes / (1024 ** 3)).toFixed(2) : undefined;
  const freeStorageGB = Math.max(0, (hardware.storage.quota - hardware.storage.usage) / (1024 ** 3));
  const reasons: string[] = [];
  if (estimatedMemoryGB) reasons.push(`Memória estimada p/ inferência: ~${estimatedMemoryGB} GB (heurística 1.3x pesos + KV/overhead — NÃO é medição).`);
  if (storageNeededGB) reasons.push(`Armazenamento necessário p/ o modelo: ${storageNeededGB} GB · livre estimado: ${freeStorageGB.toFixed(2)} GB.`);
  reasons.push('RAM/VRAM físicas não são expostas pelo navegador — nenhum valor aqui é medição de hardware.');

  let status: CompatibilityReport['status'];
  let supportedEngines: string[] = [];
  let recommendedEngine: string | undefined;
  if ('compatibility' in model) {
    const base = (model as CatalogModel).compatibility;
    reasons.push(...base.reasons);
    status = base.status;
    supportedEngines = base.supportedEngines;
    recommendedEngine = base.recommendedEngine;
  } else {
    status = estimatedMemoryGB && estimatedMemoryGB > 8 ? 'not_recommended' : 'unknown';
    if (status === 'not_recommended') reasons.push('Estimativa de memória muito alta p/ aba de navegador.');
  }
  // Storage insuficiente afeta a INSTALAÇÃO, não a memória de inferência:
  if (storageNeededGB && freeStorageGB > 0 && storageNeededGB > freeStorageGB) {
    if (status === 'compatible' || status === 'unknown') status = 'not_recommended';
    reasons.push('Armazenamento livre insuficiente p/ baixar/armazenar este modelo.');
  }
  return { status, reasons: dedupe(reasons), supportedEngines, recommendedEngine, estimatedMemoryGB, storageNeededGB };
}

function dedupe(arr: string[]) { return [...new Set(arr.filter(Boolean))]; }
