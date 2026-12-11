import { CreateMLCEngine, prebuiltAppConfig, type MLCEngineInterface, type InitProgressReport } from '@mlc-ai/web-llm';
import type { ChatMessage, EngineCapabilities, EngineStatus, GenerationOptions } from '../../types';
import type { InferenceEngine } from '../core/types';

export class WebLLMAdapter implements InferenceEngine {
  id = 'webllm';
  name = 'WebLLM (MLC)';
  private engine: MLCEngineInterface | null = null;
  private loadedModelId?: string;
  private busy = false;
  private ready = false;
  private lastError?: string;
  private progress?: { text: string; progress?: number };
  private abortController: AbortController | null = null;

  async initialize(): Promise<void> {
    // WebLLM doesn't need explicit global init beyond checking WebGPU
    this.ready = true;
  }

  async listBuiltinModels() {
    return prebuiltAppConfig.model_list.map(m => ({
      id: m.model_id,
      name: m.model_id,
      sizeBytes: m.vram_required_MB ? m.vram_required_MB * 1024 * 1024 : undefined,
      quantization: (m as any).quantization || undefined,
      family: (m as any).model_lib?.split('_')[0] || undefined,
    }));
  }

  async loadModel(modelId: string, options?: { onProgress?: (p: { text: string; progress?: number }) => void }): Promise<void> {
    // Só modelos MLC pré-compilados da lista oficial — GGUF/safetensors arbitrários não são aceitos aqui.
    const known = prebuiltAppConfig.model_list.some(m => m.model_id === modelId);
    if (!known && this.loadedModelId !== modelId) {
      throw new Error(`"${modelId}" não é um modelo MLC pré-compilado do WebLLM. Use um ID da lista (Runtime → WebLLM pré-compilados), Transformers.js para ONNX ou o provedor local para GGUF.`);
    }
    if (this.engine) {
      await this.unloadModel();
    }
    this.lastError = undefined;
    this.progress = { text: 'Inicializando WebLLM...', progress: 0 };
    const initProgressCallback = (report: InitProgressReport) => {
      this.progress = { text: report.text, progress: report.progress };
      options?.onProgress?.(this.progress);
    };
    try {
      this.engine = await CreateMLCEngine(modelId, { initProgressCallback });
      this.loadedModelId = modelId;
      this.progress = { text: 'Modelo carregado.', progress: 1 };
    } catch (e: any) {
      this.lastError = e?.message || String(e);
      this.engine = null;
      this.loadedModelId = undefined;
      throw e;
    }
  }

  async unloadModel(): Promise<void> {
    if (this.engine) {
      try { await this.engine.unload(); } catch { /* ignore */ }
      try { (this.engine as any).dispose?.(); } catch { /* ignore */ }
    }
    this.engine = null;
    this.loadedModelId = undefined;
    this.busy = false;
  }

  async generate(messages: ChatMessage[], options: GenerationOptions, onToken?: (token: string) => void): Promise<string> {
    if (!this.engine) throw new Error('Nenhum modelo WebLLM carregado.');
    if (this.busy) throw new Error('O WebLLM já está gerando uma resposta.');
    this.busy = true;
    this.abortController = new AbortController();
    try {
      const formatted = messages
        .filter(m => m.role === 'user' || m.role === 'assistant' || m.role === 'system')
        .map(m => ({ role: m.role, content: m.content }));
      // ensure system prompt
      if (options.systemPrompt && !formatted.some(m => m.role === 'system')) {
        formatted.unshift({ role: 'system', content: options.systemPrompt });
      }

      const req: any = {
        messages: formatted,
        temperature: options.temperature ?? 0.7,
        top_p: options.topP ?? 0.95,
        max_tokens: options.maxTokens ?? 1024,
        stream: !!options.stream,
        stop: options.stopSequences,
      };
      // WebLLM supports some extra fields; only pass known ones
      if (options.repetitionPenalty !== undefined) req.repetition_penalty = options.repetitionPenalty;
      // seed: webllm doesn't expose seed in the same way; ignore if not supported

      if (options.stream) {
        const chunks = await this.engine.chat.completions.create(req);
        let out = '';
        try {
          for await (const chunk of chunks as any) {
            if (this.abortController?.signal.aborted) break;
            const delta = chunk?.choices?.[0]?.delta?.content || '';
            if (delta) {
              out += delta;
              onToken?.(delta);
            }
          }
        } catch (e: any) {
          if (!this.abortController?.signal.aborted) throw e;
        }
        return out;
      } else {
        const res: any = await this.engine.chat.completions.create({ ...req, stream: false });
        const text = res?.choices?.[0]?.message?.content || '';
        onToken?.(text);
        return text;
      }
    } finally {
      this.busy = false;
      this.abortController = null;
    }
  }

  abort(): void {
    this.abortController?.abort();
    try { void this.engine?.interruptGenerate(); } catch { /* ignore */ }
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
      formats: ['mlc'],
      tasks: ['text-generation'],
      streaming: true,
      requiresWebGPU: true,
      supportsWorker: true, // webllm uses worker internally
      notes: [
        'Executa modelos MLC pré-compilados compatíveis com WebLLM.',
        'Requer WebGPU funcional.',
        'Modelos GGUF/safetensors arbitrários não são suportados por este engine.',
      ],
    };
  }

  async dispose(): Promise<void> {
    await this.unloadModel();
    this.ready = false;
  }
}
