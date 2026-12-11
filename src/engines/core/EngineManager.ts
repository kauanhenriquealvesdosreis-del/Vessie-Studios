import type { EngineStatus, ChatMessage, GenerationOptions } from '../../types';
import type { InferenceEngine } from './types';
import { WebLLMAdapter } from '../adapters/WebLLMAdapter';
import { TransformersAdapter } from '../adapters/TransformersAdapter';
import { LocalServerAdapter } from '../adapters/LocalServerAdapter';

export class EngineManager {
  private engines = new Map<string, InferenceEngine>();
  private activeEngineId: string | null = null;
  private listeners = new Set<() => void>();
  private cachedStatuses: EngineStatus[] = [];
  private loading = false;

  constructor() {
    this.register(new WebLLMAdapter());
    this.register(new TransformersAdapter());
    this.register(new LocalServerAdapter());
    this.cachedStatuses = this.list().map(e => e.getStatus());
  }

  register(engine: InferenceEngine) {
    if (this.engines.has(engine.id)) throw new Error(`Engine duplicada: ${engine.id}`);
    this.engines.set(engine.id, engine);
    this.notify();
  }

  list(): InferenceEngine[] { return [...this.engines.values()]; }
  get(id: string) { return this.engines.get(id); }

  getActive(): InferenceEngine | null {
    if (!this.activeEngineId) return null;
    const engine = this.engines.get(this.activeEngineId);
    return engine?.getStatus().loadedModelId ? engine : null;
  }

  isLoading() { return this.loading; }

  async loadModel(engineId: string, modelId: string, onProgress?: (p: { text: string; progress?: number }) => void) {
    const engine = this.engines.get(engineId);
    if (!engine) throw new Error(`Engine desconhecida: ${engineId}`);
    if (!modelId?.trim()) throw new Error('Informe o modelo a carregar.');
    if (this.loading) throw new Error('Já existe um carregamento em andamento.');
    this.loading = true;
    try {
      for (const [id, e] of this.engines) {
        if (id !== engineId && e.getStatus().loadedModelId) {
          if (e.getStatus().busy) {
            e.abort();
            await new Promise<void>(r => setTimeout(r, 350));
          }
          await e.unloadModel();
        }
      }
      await engine.initialize();
      await engine.loadModel(modelId.trim(), { onProgress });
      if (!engine.getStatus().loadedModelId) throw new Error(`A engine ${engine.name} terminou sem confirmar o modelo carregado.`);
      this.activeEngineId = engineId;
    } catch (err) {
      if (this.activeEngineId === engineId) this.activeEngineId = null;
      throw err;
    } finally {
      this.loading = false;
      this.notify();
    }
  }

  async unloadActive() {
    const e = this.getActive();
    if (e) {
      if (e.getStatus().busy) {
        e.abort();
        await new Promise<void>(r => setTimeout(r, 350));
      }
      await e.unloadModel();
    }
    this.activeEngineId = null;
    this.notify();
  }

  async generate(messages: ChatMessage[], options: GenerationOptions, onToken?: (t: string) => void) {
    const e = this.getActive();
    if (!e) throw new Error('Nenhum engine com modelo ativo. Carregue um modelo no Model Server.');
    return e.generate(messages, options, onToken);
  }

  abort() { this.getActive()?.abort(); }

  getStatuses(): EngineStatus[] { return this.cachedStatuses; }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private notify() {
    this.cachedStatuses = this.list().map(e => e.getStatus());
    for (const fn of [...this.listeners]) { try { fn(); } catch { /* ignore */ } }
  }
}

export const engineManager = new EngineManager();
