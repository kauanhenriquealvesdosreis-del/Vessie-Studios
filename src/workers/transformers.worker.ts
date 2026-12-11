import { pipeline, env, TextStreamer, InterruptableStoppingCriteria, StoppingCriteriaList } from '@huggingface/transformers';

// Arquivos locais (OPFS) têm prioridade via interceptador de fetch abaixo;
// o que não estiver no OPFS continua vindo do cache/remoto do Transformers.js.
env.allowLocalModels = true;
env.allowRemoteModels = true;

let currentModelId = '';

function sanitizeSegment(s: string): string {
  return s.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').slice(0, 180);
}
function modelDirName(modelId: string): string {
  return sanitizeSegment(modelId.replace(/\//g, '__'));
}

async function tryOpfsFile(url: string): Promise<Response | null> {
  if (!currentModelId) return null;
  let pathname: string;
  try { pathname = new URL(url).pathname; } catch { return null; }
  const marker = `/${currentModelId}/`;
  const idx = pathname.indexOf(marker);
  let rel = '';
  if (idx >= 0) {
    rel = pathname.slice(idx + marker.length);
    rel = rel.replace(/^resolve\/[^/]+\//, '');
  } else {
    rel = pathname.split('/').pop() || '';
  }
  if (!rel) return null;
  try {
    const root = await (navigator.storage as any).getDirectory();
    let dir: FileSystemDirectoryHandle = await (await root.getDirectoryHandle('models', { create: false })).getDirectoryHandle(modelDirName(currentModelId), { create: false });
    const parts = rel.split('/').filter(Boolean).map(decodeURIComponent);
    const fileName = sanitizeSegment(parts.pop() || '');
    for (const part of parts) dir = await dir.getDirectoryHandle(sanitizeSegment(part), { create: false });
    const handle = await dir.getFileHandle(fileName, { create: false });
    const file = await handle.getFile();
    return new Response(file, { headers: { 'Content-Type': file.type || 'application/octet-stream' } });
  } catch { return null; }
}

const originalFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
  if (typeof url === 'string') {
    const local = await tryOpfsFile(url).catch(() => null);
    if (local) return local;
  }
  return originalFetch(input, init);
}) as typeof fetch;

type WorkerMsg =
  | { type: 'load'; modelId: string; task: string; dtype?: string; device?: string }
  | { type: 'generate'; requestId: string; messages: Array<{ role: string; content: string }>; options: any }
  | { type: 'abort'; requestId: string }
  | { type: 'dispose' };

let generator: any = null;
let abortFlag = false;
let currentInterrupter: InstanceType<typeof InterruptableStoppingCriteria> | null = null;

function post(msg: any) { (self as any).postMessage(msg); }

self.onmessage = async (e: MessageEvent<WorkerMsg>) => {
  const msg = e.data;
  try {
    if (msg.type === 'load') {
      abortFlag = false;
      if (generator) {
        try { await (generator as any).dispose?.(); } catch { /* */ }
        generator = null;
      }
      currentModelId = msg.modelId;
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
          if ((self.navigator as any)?.gpu) opts.device = 'webgpu';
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

      const interrupter = new InterruptableStoppingCriteria();
      currentInterrupter = interrupter;
      const stoppingCriteria = new StoppingCriteriaList();
      stoppingCriteria.push(interrupter);
      const result = await generator(input, {
        max_new_tokens: maxNewTokens,
        temperature,
        top_p,
        do_sample: doSample,
        return_full_text: false,
        streamer,
        repetition_penalty: options?.repetitionPenalty ?? 1.1,
        stopping_criteria: stoppingCriteria,
      });
      currentInterrupter = null;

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
      try { currentInterrupter?.interrupt(); } catch { /* critério indisponível nesta build */ }
      post({ type: 'aborted', requestId: msg.requestId });
      return;
    }

    if (msg.type === 'dispose') {
      if (generator) { try { await (generator as any).dispose?.(); } catch { /* */ } }
      generator = null;
      currentModelId = '';
      post({ type: 'disposed' });
      return;
    }
  } catch (err: any) {
    post({ type: 'error', requestId: (msg as any).requestId, error: err?.message || String(err), stack: err?.stack });
  }
};
