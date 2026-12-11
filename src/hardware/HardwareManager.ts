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
  const size = 'totalSize' in model ? model.totalSize : (model as InstalledModel).totalSize;
  const estimatedMemoryGB = size > 0 ? +(size / (1024 ** 3) * 1.2).toFixed(2) : undefined;
  const availableStorageGB = Math.max(0, (hardware.storage.quota - hardware.storage.usage) / (1024 ** 3));
  const reasons: string[] = [];
  let status: CompatibilityReport['status'] = 'unknown';

  if (estimatedMemoryGB) reasons.push(`Tamanho estimado em memória: ~${estimatedMemoryGB} GB (heurística 1.2x do tamanho dos pesos).`);
  reasons.push(`Armazenamento livre estimado: ~${availableStorageGB.toFixed(2)} GB.`);

  if ('compatibility' in model) {
    // start from model's own compatibility
    const base = (model as CatalogModel).compatibility;
    reasons.push(...base.reasons);
    status = base.status;
    const supportedEngines = base.supportedEngines;
    if (estimatedMemoryGB && estimatedMemoryGB > availableStorageGB && availableStorageGB > 0) {
      status = 'not_recommended';
      reasons.push('Modelo pode não caber no armazenamento disponível.');
    }
    return { status, reasons: dedupe(reasons), supportedEngines, recommendedEngine: base.recommendedEngine, estimatedMemoryGB };
  }

  if (estimatedMemoryGB && estimatedMemoryGB > 8) { status = 'not_recommended'; reasons.push('Modelos muito grandes costumam falhar no navegador.'); }
  else status = 'unknown';
  return { status, reasons: dedupe(reasons), supportedEngines: [], estimatedMemoryGB };
}

function dedupe(arr: string[]) { return [...new Set(arr.filter(Boolean))]; }
