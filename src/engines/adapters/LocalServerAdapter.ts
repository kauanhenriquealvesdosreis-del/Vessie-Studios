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
      if (res.status === 401 || res.status === 403) throw new Error(`HTTP ${res.status}: provedor recusou acesso (autenticação/permissão).`);
      if (res.status === 404) throw new Error(`HTTP 404: endpoint /models não encontrado em ${baseUrl} — confirme que é um provedor OpenAI-compatible (Ollama/LM Studio).`);
      if (res.status === 429) throw new Error('HTTP 429: provedor limitando requisições — aguarde e tente de novo.');
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} ao listar modelos do provedor.`);
      // Se a API lista modelos, o solicitado PRECISA estar nela para ser dado como carregado.
      let available: string[] = [];
      try {
        const data: any = await res.clone().json();
        if (Array.isArray(data?.data)) available = data.data.map((m: any) => String(m?.id || m?.name || '')).filter(Boolean);
        if (Array.isArray(data?.models)) available = data.models.map((m: any) => String(m?.name || m?.model || m?.id || '')).filter(Boolean);
      } catch { /* corpo não-JSON: segue só com a validação HTTP */ }
      if (available.length && !available.includes(model)) {
        throw new Error(`Modelo "${model}" não está no provedor ${providerDef(provider).name}. Disponíveis: ${available.slice(0, 12).join(', ')}${available.length > 12 ? ` (+${available.length - 12})` : ''}.`);
      }
      this.progress = { text: `Servidor local conectado. Modelo confirmado: ${model}`, progress: 1 };
    } catch (e: any) {
      if (e?.message?.startsWith('HTTP ') || e?.message?.startsWith('Modelo ')) {
        this.lastError = e.message;
        this.progress = { text: this.lastError, progress: 0 };
        options?.onProgress?.(this.progress);
        throw e;
      }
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
        let eventType = '';
        const processLine = (line: string) => {
          const trimmed = line.trim();
          if (trimmed.startsWith('event:')) { eventType = trimmed.slice(6).trim(); return; }
          if (!trimmed.startsWith('data:')) return;
          const data = trimmed.slice(5).trim();
          const ev = eventType; eventType = '';
          if (!data) return;
          if (data === '[DONE]') return;
          let json: any;
          try { json = JSON.parse(data); }
          catch { throw new Error(`SSE inválido (JSON malformado): ${data.slice(0, 120)}`); }
          if (ev === 'error' || json?.error) {
            throw new Error(`Erro do servidor (SSE): ${json?.error?.message || json?.error || data.slice(0, 200)}`);
          }
          const delta = json?.choices?.[0]?.delta?.content || json?.choices?.[0]?.message?.content || '';
          if (delta) { out += delta; onToken?.(delta); }
        };
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) processLine(line);
        }
        buffer += decoder.decode();
        if (buffer.trim()) processLine(buffer); // flush do que restou sem newline final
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
