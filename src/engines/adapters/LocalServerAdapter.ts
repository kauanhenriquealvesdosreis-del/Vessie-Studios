import type { ChatMessage, EngineCapabilities, EngineStatus, GenerationOptions } from '../../types';
import type { InferenceEngine } from '../core/types';
import { buildLocalTarget, detectLocalModels, parseLocalTarget, providerDef, type LocalProviderId } from '../providers/localProviders';
import { assertUrlAllowed } from '../../security/urlGuard';

function parseTarget(target: string) { return parseLocalTarget(target); }

export class LocalServerAdapter implements InferenceEngine {
  id = 'local-server';
  name = 'Servidor Local (Ollama/LM Studio)';
  private loadedModelId?: string;
  private provider: LocalProviderId = 'ollama';
  private baseUrl = 'http://localhost:11434/v1';

  async detectModels(provider?: LocalProviderId, baseUrl?: string): Promise<string[]> {
    return detectLocalModels(provider || this.provider, baseUrl || this.baseUrl);
  }
  private busy = false;
  private ready = false;
  private lastError?: string;
  private progress?: { text: string; progress?: number };
  private abortController: AbortController | null = null;

  async initialize(): Promise<void> {
    this.ready = true;
  }

  async loadModel(modelId: string, options?: { onProgress?: (p: { text: string; progress?: number }) => void }): Promise<void> {
    this.lastError = undefined;
    const { provider, model, baseUrl } = parseTarget(modelId);
    assertUrlAllowed(baseUrl); // URL Security: só a origem do provedor selecionado (sem portas secundárias)
    this.provider = provider;
    this.baseUrl = baseUrl;
    this.progress = { text: `Conectando a ${providerDef(provider).name} (${baseUrl})...`, progress: 0.2 };
    options?.onProgress?.(this.progress);

    // Check connectivity (best effort, com timeout para não travar se o servidor estiver mudo)
    const probe = new AbortController();
    const probeTimer = setTimeout(() => probe.abort(), 8000);
    try {
      const res = await fetch(`${baseUrl}/models`, { method: 'GET', signal: probe.signal });
      if (res.ok) {
        this.progress = { text: `Servidor local conectado. Modelo alvo: ${model}`, progress: 1 };
      } else {
        // Some servers may not expose /models; still allow
        this.progress = { text: `Servidor respondeu (${res.status}). Modelo alvo: ${model}`, progress: 1 };
      }
    } catch (e: any) {
      // Connection failed - still set as "loaded" target? No, be honest.
      // But user may need CORS enabled; provide clear error.
      const msg = e?.message || String(e);
      this.lastError = `Falha ao conectar em ${baseUrl}. Verifique se o servidor local está ativo, porta/CORS. Detalhe: ${msg}`;
      this.progress = { text: this.lastError, progress: 0 };
      options?.onProgress?.(this.progress);
      throw new Error(this.lastError);
    } finally {
      clearTimeout(probeTimer);
    }

    this.loadedModelId = buildLocalTarget(provider, model, baseUrl);
    options?.onProgress?.(this.progress!);
  }

  async unloadModel(): Promise<void> {
    this.abort();
    this.loadedModelId = undefined;
    this.busy = false;
  }

  async generate(messages: ChatMessage[], options: GenerationOptions, onToken?: (token: string) => void): Promise<string> {
    if (!this.loadedModelId) throw new Error('Nenhum servidor/modelo local configurado.');
    if (this.busy) throw new Error('O servidor local já está gerando uma resposta.');
    const { model, baseUrl } = parseTarget(this.loadedModelId);
    assertUrlAllowed(baseUrl);
    this.busy = true;
    this.abortController = new AbortController();
    try {
      const formatted = messages
        .filter(m => m.role === 'user' || m.role === 'assistant' || m.role === 'system')
        .map(m => ({ role: m.role, content: m.content }));
      if (options.systemPrompt && !formatted.some(m => m.role === 'system')) {
        formatted.unshift({ role: 'system', content: options.systemPrompt });
      }

      const body: any = {
        model,
        messages: formatted,
        temperature: options.temperature ?? 0.7,
        top_p: options.topP ?? 0.95,
        max_tokens: options.maxTokens ?? 1024,
        stream: !!options.stream,
      };
      if (options.stopSequences?.length) body.stop = options.stopSequences;

      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: this.abortController.signal,
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status} ${res.statusText}${txt ? ` - ${txt.slice(0, 300)}` : ''}`);
      }

      if (options.stream) {
        if (!res.body) throw new Error('Resposta sem stream.');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let out = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const data = trimmed.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            try {
              const json = JSON.parse(data);
              const delta = json?.choices?.[0]?.delta?.content || json?.choices?.[0]?.message?.content || '';
              if (delta) { out += delta; onToken?.(delta); }
            } catch { /* ignore partial JSON */ }
          }
        }
        return out;
      } else {
        const json: any = await res.json();
        const text = json?.choices?.[0]?.message?.content || '';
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
      formats: ['gguf', 'onnx', 'safetensors', 'mlc', 'unknown'],
      tasks: ['text-generation'],
      streaming: true,
      requiresWebGPU: false,
      supportsWorker: false,
      notes: [
        'Conecta a servidor local OpenAI-compatible (Ollama/LM Studio).',
        'Provedor trocável: Ollama (11434), LM Studio (1234) ou personalizado — formato interno provider::modelo::URL.',
        'Requer servidor ativo e CORS permitido para a origem da página.',
      ],
    };
  }

  async dispose(): Promise<void> {
    await this.unloadModel();
    this.ready = false;
  }
}
