/// <reference lib="webworker" />
// Executor sandbox em Worker terminável: mensagens validadas por runId, limites de código/saída,
// rede negada por padrão (fetch/XHR/WebSocket removidos), timeout encerrado pelo host (terminate).
// Limitação residual honesta: Worker same-origin não é isolamento de origem — código aqui pode
// alcançar APIs do Worker (ex.: navigator.storage) se não forem removidas; por isso o host também
// valida limites e o FS exposto é apenas o mapa passado. Não execute código de terceiros não confiáveis.

type RunMsg = { type: 'run'; runId: string; code: string };
type RunNodeMsg = { type: 'run-node'; runId: string; code: string; files: Record<string, string>; args?: string[] };
type Msg = RunMsg | RunNodeMsg;

const MAX_CODE_CHARS = 64 * 1024;
const MAX_LOG_LINES = 500;
const MAX_LOG_CHARS = 64 * 1024;

function post(msg: Record<string, unknown>) { (self as any).postMessage(msg); }

const WASM_ADD_HEX = '0061736d0100000001070160027f7f017f030201000707010361646400000a09010700200020016a0b';
let wasmAdd: ((a: number, b: number) => number) | null = null;
const wasmReady = (async () => {
  try {
    const bytes = new Uint8Array(WASM_ADD_HEX.match(/.{2}/g)!.map(h => parseInt(h, 16)));
    const { instance } = await WebAssembly.instantiate(bytes, {});
    wasmAdd = instance.exports.add as (a: number, b: number) => number;
  } catch { wasmAdd = null; }
})();

function capLogs(logs: string[]): string[] {
  if (logs.length > MAX_LOG_LINES) logs = [...logs.slice(0, MAX_LOG_LINES), `…(saída truncada: ${logs.length - MAX_LOG_LINES} linha(s) removidas)`];
  let total = 0;
  const out: string[] = [];
  for (const l of logs) {
    if (total + l.length > MAX_LOG_CHARS) { out.push('…(saída truncada por limite de 64KB)'); break; }
    total += l.length;
    out.push(l);
  }
  return out;
}

function makeConsole(logs: string[]) {
  const fmt = (v: unknown) => {
    try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? String(v); }
    catch { return String(v); }
  };
  return {
    log: (...a: unknown[]) => logs.push(a.map(fmt).join(' ')),
    info: (...a: unknown[]) => logs.push(a.map(fmt).join(' ')),
    warn: (...a: unknown[]) => logs.push('[warn] ' + a.map(fmt).join(' ')),
    error: (...a: unknown[]) => logs.push('[erro] ' + a.map(fmt).join(' ')),
  };
}

function denyNetworkAndStorage() {
  const g = self as any;
  for (const key of ['fetch', 'XMLHttpRequest', 'WebSocket', 'indexedDB', 'caches', 'localStorage', 'sessionStorage']) {
    try { g[key] = undefined; } catch { /* ignore */ }
  }
}

function validateMsg(data: unknown): Msg | null {
  if (!data || typeof data !== 'object') return null;
  const m = data as Record<string, unknown>;
  if (typeof m.runId !== 'string' || !m.runId) return null;
  if (typeof m.code !== 'string' || m.code.length > MAX_CODE_CHARS) return null;
  if (m.type === 'run') return { type: 'run', runId: m.runId, code: m.code };
  if (m.type === 'run-node') {
    if (!m.files || typeof m.files !== 'object') return null;
    const entries = Object.entries(m.files as Record<string, unknown>);
    if (entries.length > 500) return null;
    const files: Record<string, string> = {};
    let total = 0;
    for (const [k, v] of entries) {
      if (typeof v !== 'string') return null;
      total += v.length;
      if (total > 2 * 1024 * 1024) return null;
      files[k] = v;
    }
    return { type: 'run-node', runId: m.runId, code: m.code, files, args: Array.isArray(m.args) ? m.args.filter(a => typeof a === 'string') as string[] : [] };
  }
  return null;
}

self.onmessage = async (e: MessageEvent) => {
  await wasmReady;
  const msg = validateMsg(e.data);
  if (!msg) { post({ type: 'error', runId: '', logs: ['Mensagem inválida ou excede limites do sandbox.'] }); return; }
  const logs: string[] = [];
  const fakeConsole = makeConsole(logs);

  if (msg.type === 'run') {
    denyNetworkAndStorage();
    try {
      const fn = new Function('console', `"use strict";\n${msg.code}`);
      const result = fn(fakeConsole);
      if (result !== undefined) logs.push(String(result));
      post({ type: 'done', runId: msg.runId, logs: capLogs(logs) });
    } catch (err: any) {
      logs.push(`Erro: ${err?.message || String(err)}`);
      post({ type: 'error', runId: msg.runId, logs: capLogs(logs) });
    }
    return;
  }

  // ---- run-node: compatível, com FS em memória (mapa passado) e APIs explícitas ----
  denyNetworkAndStorage();
  const files: Record<string, string> = { ...msg.files };
  const norm = (p: string) => (p.startsWith('/') ? p : `/${p}`);
  const lookup = (p: string): string | undefined => {
    if (files[p] !== undefined) return files[p];
    const n = norm(p);
    if (files[n] !== undefined) return files[n];
    const key = Object.keys(files).find(k => k === p || k.endsWith(`/${n.replace(/^\//, '')}`) || norm(k) === n);
    return key ? files[key] : undefined;
  };
  const isDirPath = (p: string) => {
    const n = norm(p).replace(/\/$/, '');
    if (n === '' || n === '/') return true;
    return Object.keys(files).some(k => norm(k).startsWith(`${n}/`)) || files[`${n}/`] !== undefined;
  };
  const fs = {
    readFileSync(p: string) {
      const c = lookup(String(p));
      if (c === undefined) throw new Error(`ENOENT: no such file or directory, open '${p}'`);
      return c;
    },
    writeFileSync(p: string, content: unknown) {
      const key = norm(String(p));
      const parent = key.slice(0, key.lastIndexOf('/')) || '/';
      if (parent !== '/' && !isDirPath(parent)) throw new Error(`ENOENT: no such file or directory, open '${p}' (pasta pai inexistente)`);
      files[key] = String(content);
    },
    appendFileSync(p: string, content: unknown) {
      const key = norm(String(p));
      const existing = lookup(String(p));
      if (existing === undefined) { fs.writeFileSync(p, content); return; }
      files[key] = existing + String(content);
    },
    existsSync(p: string) { return lookup(String(p)) !== undefined || isDirPath(String(p)); },
    readdirSync(dir = '.') {
      const base = norm(String(dir)).replace(/\/$/, '');
      if (base !== '/' && !isDirPath(base)) throw new Error(`ENOENT: no such file or directory, scandir '${dir}'`);
      const names = new Set<string>();
      for (const k of Object.keys(files)) {
        const kk = norm(k);
        if (base !== '/' && !kk.startsWith(`${base}/`)) continue;
        const rest = kk.slice(base === '/' ? 1 : base.length + 1);
        if (rest) names.add(rest.split('/')[0]);
      }
      return [...names];
    },
    mkdirSync(p: string, opts?: { recursive?: boolean }) {
      const key = norm(String(p)).replace(/\/$/, '');
      if (lookup(key) !== undefined && !key.endsWith('/')) throw new Error(`EEXIST: file already exists, mkdir '${p}'`);
      if (isDirPath(key) && files[`${key}/`] !== undefined) {
        if (!opts?.recursive) throw new Error(`EEXIST: file already exists, mkdir '${p}'`);
        return undefined;
      }
      files[`${key}/`] = '';
      return undefined;
    },
  };
  const normalizePosix = (p: string) => {
    const absolute = p.startsWith('/');
    const out: string[] = [];
    for (const seg of p.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') out.pop();
      else out.push(seg);
    }
    const joined = out.join('/');
    return absolute ? `/${joined}` : joined || '.';
  };
  const pathApi = {
    join: (...parts: string[]) => normalizePosix(parts.filter(Boolean).join('/')),
    resolve: (...parts: string[]) => normalizePosix('/' + parts.map(p => String(p).replace(/^\//, '')).join('/')),
    normalize: (p: string) => normalizePosix(String(p)),
    dirname: (p: string) => { const s = normalizePosix(String(p)).replace(/\/$/, ''); const i = s.lastIndexOf('/'); return i <= 0 ? '/' : s.slice(0, i); },
    basename: (p: string) => String(p).replace(/\/$/, '').split('/').pop() || '',
    extname: (p: string) => { const b = String(p).split('/').pop() || ''; const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
    isAbsolute: (p: string) => String(p).startsWith('/'),
  };
  const processShim = {
    argv: ['node', 'sandbox', ...(msg.args || [])],
    env: {} as Record<string, string>,
    platform: 'browser',
    arch: 'wasm32',
    cwd: () => '/',
    exit: (code?: number) => { throw { __exit: code ?? 0 }; },
  };
  const bufferShim = {
    from(dataIn: unknown, enc?: string) {
      if (dataIn instanceof Uint8Array) return dataIn;
      const s = String(dataIn);
      if (enc === 'base64') return Uint8Array.from(atob(s), c => c.charCodeAt(0));
      if (enc === 'hex') return Uint8Array.from(s.match(/.{2}/g) || [], h => parseInt(h, 16));
      return new TextEncoder().encode(s);
    },
    concat(list: Uint8Array[]) {
      const total = list.reduce((sum, b) => sum + b.length, 0);
      const out = new Uint8Array(total);
      let o = 0;
      for (const b of list) { out.set(b, o); o += b.length; }
      return out;
    },
    isBuffer: (v: unknown) => v instanceof Uint8Array,
  };
  const requireShim = (id: string) => {
    if (id === 'fs' || id === 'node:fs') return fs;
    if (id === 'path' || id === 'node:path') return pathApi;
    if (id === 'os' || id === 'node:os') return {
      platform: () => 'browser', arch: () => 'wasm32',
      cpus: () => Array.from({ length: (self as any).navigator?.hardwareConcurrency || 4 }, () => ({ model: 'worker' })),
      homedir: () => '/', tmpdir: () => '/tmp',
    };
    if (id === 'process' || id === 'node:process') return processShim;
    if (id === 'buffer' || id === 'node:buffer') return { Buffer: bufferShim };
    if (id === 'crypto' || id === 'node:crypto') return {
      randomBytes: (n: number) => { const a = new Uint8Array(n); (self as any).crypto.getRandomValues(a); return a; },
      randomUUID: () => (self as any).crypto.randomUUID(),
      createHash: () => { throw new Error('crypto.createHash não suportado no sandbox Node-compat (use hash do CLI)'); },
    };
    throw new Error(`require('${id}') não suportado no sandbox Node-compat`);
  };

  try {
    const moduleObj: { exports: unknown } = { exports: {} };
    const fn = new Function('module', 'exports', 'require', 'process', 'Buffer', '__vessieWasmAdd', 'console', `"use strict";\nreturn (async () => {\n${msg.code}\n})();`);
    const result = await fn(moduleObj, moduleObj.exports, requireShim, processShim, bufferShim, wasmAdd, fakeConsole);
    if (result !== undefined) logs.push(String(result));
    if (moduleObj.exports && typeof moduleObj.exports === 'object' && Object.keys(moduleObj.exports as object).length) {
      try { logs.push('[exports] ' + JSON.stringify(moduleObj.exports)); } catch { /* ignore */ }
    }
    post({ type: 'done', runId: msg.runId, logs: capLogs(logs), files });
  } catch (err: any) {
    if (err && typeof err === 'object' && '__exit' in err) {
      logs.push(`[process.exit(${err.__exit})]`);
      post({ type: 'done', runId: msg.runId, logs: capLogs(logs), files });
    } else {
      logs.push(`Erro: ${err?.message || String(err)}`);
      post({ type: 'error', runId: msg.runId, logs: capLogs(logs), files });
    }
  }
};
