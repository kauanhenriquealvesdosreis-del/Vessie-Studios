import { pipeline, env, TextStreamer, type TextGenerationPipeline } from '@huggingface/transformers';

// Configure for browser
env.allowLocalModels = false;

type WorkerMsg =
  | { type: 'load'; modelId: string; task: string; dtype?: string; device?: string }
  | { type: 'generate'; requestId: string; messages: Array<{ role: string; content: string }>; options: any }
  | { type: 'abort'; requestId: string }
  | { type: 'dispose' };

let generator: any = null;
let loadedModelId: string | null = null;
let abortFlag = false;

function post(msg: any) { (self as any).postMessage(msg); }

self.onmessage = async (e: MessageEvent<WorkerMsg>) => {
  const msg = e.data;
  try {
    if (msg.type === 'load') {
      abortFlag = false;
      if (generator) {
        try { await (generator as any).dispose?.(); } catch { /* */ }
        generator = null;
        loadedModelId = null;
      }
      post({ type: 'progress', text: `Baixando/carregando ${msg.modelId}...`, progress: 0.05 });
      const task = (msg.task || 'text-generation') as any;
      const opts: any = {
        progress_callback: (p: any) => {
          if (p?.status === 'progress') {
            const pct = typeof p.progress === 'number' ? p.progress / 100 : undefined;
            post({ type: 'progress', text: `Baixando ${p.file || ''} ${Math.round(p.progress || 0)}%`, progress: pct });
          } else if (p?.status) {
            post({ type: 'progress', text: `${p.status}: ${p.file || ''}`.trim() });
          }
        },
      };
      // prefer webgpu if available, fallback to wasm
      if (msg.device) opts.device = msg.device;
      else {
        // try webgpu
        try {
          // @ts-ignore
          if (self.navigator?.gpu) opts.device = 'webgpu';
        } catch { /* */ }
      }
      if (msg.dtype) opts.dtype = msg.dtype;

      try {
        generator = await pipeline(task, msg.modelId, opts);
      } catch (err) {
        // fallback to wasm if webgpu failed
        if (opts.device === 'webgpu') {
          post({ type: 'progress', text: 'WebGPU falhou, tentando WASM...', progress: 0.1 });
          const opts2 = { ...opts, device: 'wasm' };
          generator = await pipeline(task, msg.modelId, opts2);
        } else {
          throw err;
        }
      }
      loadedModelId = msg.modelId;
      post({ type: 'loaded', modelId: msg.modelId });
      return;
    }

    if (msg.type === 'generate') {
      if (!generator) { post({ type: 'error', requestId: msg.requestId, error: 'Nenhum modelo Transformers.js carregado.' }); return; }
      abortFlag = false;
      const { requestId, messages, options } = msg;
      const input = messages; // chat format
      const maxNewTokens = options?.maxTokens ?? 256;
      const temperature = options?.temperature ?? 0.7;
      const top_p = options?.topP ?? 0.95;
      const doSample = temperature > 0;
      let accumulated = '';

      const streamer = new TextStreamer(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (text: string) => {
          if (abortFlag) return;
          accumulated += text;
          post({ type: 'token', requestId, token: text });
        },
      });

      const result = await generator(input, {
        max_new_tokens: maxNewTokens,
        temperature,
        top_p,
        do_sample: doSample,
        return_full_text: false,
        streamer,
        repetition_penalty: options?.repetitionPenalty ?? 1.1,
      });

      // result can be array
      let finalText = accumulated;
      if (!finalText && Array.isArray(result) && result[0]) {
        const r = result[0] as any;
        if (r.generated_text) {
          if (Array.isArray(r.generated_text)) {
            const last = r.generated_text[r.generated_text.length - 1];
            finalText = typeof last === 'string' ? last : (last?.content || '');
          } else {
            finalText = String(r.generated_text);
          }
        }
      }
      post({ type: 'done', requestId, text: finalText });
      return;
    }

    if (msg.type === 'abort') {
      abortFlag = true;
      post({ type: 'aborted', requestId: msg.requestId });
      return;
    }

    if (msg.type === 'dispose') {
      if (generator) { try { await (generator as any).dispose?.(); } catch { /* */ } }
      generator = null;
      loadedModelId = null;
      post({ type: 'disposed' });
      return;
    }
  } catch (err: any) {
    post({ type: 'error', requestId: (msg as any).requestId, error: err?.message || String(err), stack: err?.stack });
  }
};
