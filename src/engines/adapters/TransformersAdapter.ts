import type { ChatMessage, EngineCapabilities, EngineStatus, GenerationOptions } from '../../types';
import type { InferenceEngine } from '../core/types';

type Pending = { resolve: (v: string) => void; reject: (e: any) => void; onToken?: (t: string) => void; text: string };

export class TransformersAdapter implements InferenceEngine {
  id = 'transformers';
  name = 'Transformers.js';
  private worker: Worker | null = null;
  private loadedModelId?: string;
  private busy = false;
  private ready = false;
  private lastError?: string;
  private progress?: { text: string; progress?: number };
  private pending = new Map<string, Pending>();

  async initialize(): Promise<void> {
    this.ready = true;
  }

  private ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL('../../workers/transformers.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<any>) => this.onMessage(e.data);
    this.worker.onerror = (e) => {
      this.lastError = e.message || 'Erro no worker Transformers.js';
      for (const [id, p] of this.pending) { p.reject(new Error(this.lastError)); this.pending.delete(id); }
      this.busy = false;
      this.loadedModelId = undefined;
      try { this.worker?.terminate(); } catch { /* ignore */ }
      this.worker = null;
    };
    return this.worker;
  }

  private onMessage(msg: any) {
    if (msg.type === 'progress') {
      this.progress = { text: msg.text, progress: msg.progress };
    } else if (msg.type === 'loaded') {
      this.loadedModelId = msg.modelId;
      this.progress = { text: 'Modelo carregado.', progress: 1 };
    } else if (msg.type === 'token') {
      const p = this.pending.get(msg.requestId);
      if (p) { p.text += msg.token || ''; p.onToken?.(msg.token || ''); }
    } else if (msg.type === 'done') {
      const p = this.pending.get(msg.requestId);
      if (p) { p.resolve(msg.text || p.text); this.pending.delete(msg.requestId); }
      this.busy = false;
    } else if (msg.type === 'error') {
      if (msg.requestId && this.pending.has(msg.requestId)) {
        this.pending.get(msg.requestId)!.reject(new Error(msg.error));
        this.pending.delete(msg.requestId);
      } else {
        this.lastError = msg.error;
      }
      this.busy = false;
    } else if (msg.type === 'aborted') {
      const p = this.pending.get(msg.requestId);
      if (p) { p.resolve(p.text); this.pending.delete(msg.requestId); }
      this.busy = false;
    } else if (msg.type === 'disposed') {
      this.loadedModelId = undefined;
    }
  }

  async loadModel(modelId: string, options?: { onProgress?: (p: { text: string; progress?: number }) => void }): Promise<void> {
    const w = this.ensureWorker();
    this.lastError = undefined;
    this.progress = { text: 'Iniciando worker Transformers.js...', progress: 0 };
    options?.onProgress?.(this.progress);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        w.removeEventListener('message', handler);
        fn();
      };
      const timer = setTimeout(() => finish(() => {
        this.lastError = 'Tempo esgotado ao carregar o modelo (120s).';
        try { w.terminate(); } catch { /* ignore */ }
        if (this.worker === w) this.worker = null;
        reject(new Error(this.lastError));
      }), 120_000);
      const handler = (e: MessageEvent<any>) => {
        const msg = e.data;
        if (msg.type === 'progress') {
          this.progress = { text: msg.text, progress: msg.progress };
          options?.onProgress?.(this.progress!);
        } else if (msg.type === 'loaded') {
          this.loadedModelId = msg.modelId;
          this.progress = { text: 'Modelo carregado.', progress: 1 };
          options?.onProgress?.(this.progress);
          finish(resolve);
        } else if (msg.type === 'error' && !msg.requestId) {
          this.lastError = msg.error;
          finish(() => reject(new Error(msg.error)));
        }
      };
      w.addEventListener('message', handler);
      w.postMessage({ type: 'load', modelId, task: 'text-generation' });
    });
  }

  async unloadModel(): Promise<void> {
    for (const [, p] of this.pending) p.reject(new Error('Engine descarregada durante a geração.'));
    this.pending.clear();
    if (this.worker) {
      try { this.worker.postMessage({ type: 'dispose' }); } catch { /* ignore */ }
      this.worker.terminate();
      this.worker = null;
    }
    this.loadedModelId = undefined;
    this.busy = false;
  }

  async generate(messages: ChatMessage[], options: GenerationOptions, onToken?: (token: string) => void): Promise<string> {
    const w = this.ensureWorker();
    if (!this.loadedModelId) throw new Error('Nenhum modelo Transformers.js carregado.');
    if (this.busy) throw new Error('O Transformers.js já está gerando uma resposta.');
    this.busy = true;
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const formatted = messages
      .filter(m => m.role === 'user' || m.role === 'assistant' || m.role === 'system')
      .map(m => ({ role: m.role, content: m.content }));
    if (options.systemPrompt && !formatted.some(m => m.role === 'system')) {
      formatted.unshift({ role: 'system', content: options.systemPrompt });
    }
    return new Promise<string>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject, onToken, text: '' });
      w.postMessage({ type: 'generate', requestId, messages: formatted, options });
    });
  }

  abort(): void {
    if (!this.worker) return;
    for (const [requestId] of this.pending) {
      this.worker.postMessage({ type: 'abort', requestId });
    }
  }

  getStatus(): EngineStatus {
    return {
      id: this.id,
      name: this.name,
      ready: this.ready,
      busy: this.busy,
      lifecycle: this.lastError ? 'error' as const : this.busy ? (this.loadedModelId ? 'generating' as const : 'loading' as const) : this.loadedModelId ? 'loaded' as const : this.ready ? 'ready' as const : 'uninitialized' as const,
      loadedModelId: this.loadedModelId,
      error: this.lastError,
      progress: this.progress,
      capabilities: this.capabilities(),
    };
  }

  capabilities(): EngineCapabilities {
    return {
      formats: ['onnx', 'safetensors'],
      tasks: ['text-generation', 'embeddings', 'audio', 'vision', 'multimodal'],
      streaming: true,
      requiresWebGPU: false,
      supportsWorker: true,
      notes: [
        'Usa Transformers.js no navegador (WASM/WebGPU quando disponível).',
        'Melhor para modelos ONNX pequenos/médios.',
        'Modelos grandes podem falhar por memória do navegador.',
        'Este adapter foi configurado para text-generation; outras tarefas exigem extensão do adapter.',
      ],
    };
  }

  async dispose(): Promise<void> {
    await this.unloadModel();
    this.ready = false;
  }
}
