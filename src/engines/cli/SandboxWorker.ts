/* Host do sandbox em Worker: timeout com terminate(), validação de mensagens por runId,
   limites de código/saída e cancelamento via AbortSignal (shutdown). */

export const MAX_SANDBOX_CODE = 64 * 1024;
export const MAX_SANDBOX_LOG_LINES = 500;
export const MAX_SANDBOX_LOG_CHARS = 64 * 1024;

export function truncateLogs(logs: string[]): string[] {
  let out = logs.slice(0, MAX_SANDBOX_LOG_LINES);
  if (logs.length > MAX_SANDBOX_LOG_LINES) out = [...out, `…(saída truncada: ${logs.length - MAX_SANDBOX_LOG_LINES} linha(s) removidas)`];
  let total = 0;
  const final: string[] = [];
  for (const l of out) {
    if (total + l.length > MAX_SANDBOX_LOG_CHARS) { final.push('…(saída truncada por limite de 64KB)'); break; }
    total += l.length;
    final.push(l);
  }
  return final;
}

export function isValidWorkerResponse(data: unknown, runId: string): boolean {
  if (!data || typeof data !== 'object') return false;
  const m = data as Record<string, unknown>;
  return m.runId === runId && (m.type === 'done' || m.type === 'error') && Array.isArray(m.logs) && m.logs.every(l => typeof l === 'string');
}

interface RunOpts { timeoutMs?: number; signal?: AbortSignal }

function runInWorker(payload: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<{ logs: string[]; files?: Record<string, string> }> {
  return new Promise(resolve => {
    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const worker = new Worker(new URL('../../workers/sandbox.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;
    const finish = (logs: string[], files?: Record<string, string>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try { worker.terminate(); } catch { /* ignore */ }
      resolve({ logs: truncateLogs(logs), files });
    };
    const onAbort = () => finish(['(cancelado — shutdown/signal)']);
    if (signal) {
      if (signal.aborted) { try { worker.terminate(); } catch { /* ignore */ } resolve({ logs: ['(cancelado antes de iniciar)'] }); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = setTimeout(() => finish(['(sandbox: tempo esgotado — worker encerrado)']), timeoutMs);
    worker.onmessage = e => {
      if (!isValidWorkerResponse(e.data, runId)) return;
      const files = (e.data as any).files && typeof (e.data as any).files === 'object' ? (e.data as any).files : undefined;
      finish(e.data.logs as string[], files);
    };
    worker.onerror = e => finish([`Erro no worker sandbox: ${e.message}`]);
    worker.postMessage({ ...payload, runId });
  });
}

export async function runSandboxJs(code: string, opts: RunOpts = {}): Promise<string[]> {
  if (code.length > MAX_SANDBOX_CODE) return [`Código excede o limite do sandbox (${MAX_SANDBOX_CODE} caracteres).`];
  const r = await runInWorker({ type: 'run', code }, opts.timeoutMs ?? 3000, opts.signal);
  return r.logs;
}

export async function runNodeSandbox(code: string, files: Record<string, string>, args: string[] = [], opts: RunOpts = {}): Promise<{ logs: string[]; files: Record<string, string> }> {
  if (code.length > MAX_SANDBOX_CODE) return { logs: [`Código excede o limite do sandbox (${MAX_SANDBOX_CODE} caracteres).`], files };
  const totalChars = Object.values(files).reduce((s, v) => s + v.length, 0);
  if (totalChars > 2 * 1024 * 1024) return { logs: ['Arquivos do sandbox excedem o limite (2MB no total).'], files };
  const r = await runInWorker({ type: 'run-node', code, files, args }, opts.timeoutMs ?? 5000, opts.signal);
  return { logs: r.logs, files: r.files || files };
}
