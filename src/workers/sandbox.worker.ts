/// <reference lib="webworker" />
// Sandbox JS/Node-compat: executa código do usuário em Worker isolado (sem acesso ao DOM/UI).
// host WASM: módulo mínimo embutido (add) exposto como __vessieWasmAdd.

type Msg =
  | { type: 'run'; code: string }
  | { type: 'run-node'; code: string; files: Record<string, string>; args?: string[] };

function post(msg: unknown) { (self as any).postMessage(msg); }

const WASM_ADD_HEX = '0061736d0100000001070160027f7f017f030201000707010361646400000a09010700200020016a0b';
let wasmAdd: ((a: number, b: number) => number) | null = null;
const wasmReady = (async () => {
  try {
    const bytes = new Uint8Array(WASM_ADD_HEX.match(/.{2}/g)!.map(h => parseInt(h, 16)));
    const { instance } = await WebAssembly.instantiate(bytes, {});
    wasmAdd = instance.exports.add as (a: number, b: number) => number;
  } catch { wasmAdd = null; }
})();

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

self.onmessage = async (e: MessageEvent<Msg>) => {
  await wasmReady;
  const data = e.data as Msg;

  if (data.type === 'run-node') {
    const logs: string[] = [];
    const files: Record<string, string> = { ...(data.files || {}) };
    const norm = (p: string) => (p.startsWith('/') ? p : `/${p}`);
    const lookup = (p: string): string | undefined => {
      if (files[p] !== undefined) return files[p];
      const n = norm(p);
      if (files[n] !== undefined) return files[n];
      const key = Object.keys(files).find(k => k === p || k.endsWith(`/${n.replace(/^\//, '')}`) || norm(k) === n);
      return key ? files[key] : undefined;
    };
    const fs = {
      readFileSync(p: string, enc?: string) {
        const c = lookup(String(p));
        if (c === undefined) throw new Error(`ENOENT: arquivo não encontrado: ${p}`);
        return enc ? c : c;
      },
      writeFileSync(p: string, content: unknown) { files[norm(String(p))] = String(content); },
      appendFileSync(p: string, content: unknown) { const k = norm(String(p)); files[k] = (lookup(String(p)) || '') + String(content); },
      existsSync(p: string) { return lookup(String(p)) !== undefined; },
      readdirSync(dir = '.') {
        const base = norm(String(dir)).replace(/\/$/, '');
        const names = new Set<string>();
        for (const k of Object.keys(files)) {
          const kk = norm(k);
          if (base !== '/' && !kk.startsWith(`${base}/`)) continue;
          const rest = kk.slice(base === '/' ? 1 : base.length + 1);
          if (rest) names.add(rest.split('/')[0]);
        }
        return [...names];
      },
      mkdirSync() { return undefined; },
    };
    const pathApi = {
      join: (...parts: string[]) => '/' + parts.map(p => String(p).replace(/^\/|\/$/g, '')).filter(Boolean).join('/'),
      dirname: (p: string) => { const s = String(p).replace(/\/$/, ''); const i = s.lastIndexOf('/'); return i <= 0 ? '/' : s.slice(0, i); },
      basename: (p: string) => String(p).replace(/\/$/, '').split('/').pop() || '',
      extname: (p: string) => { const b = String(p).split('/').pop() || ''; const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
      resolve: (...parts: string[]) => pathApi.join(...parts),
    };
    const processShim = {
      argv: ['node', 'sandbox', ...(data.args || [])],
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
        return new TextEncoder().encode(s);
      },
      concat(list: Uint8Array[]) {
        const total = list.reduce((sum, b) => sum + b.length, 0);
        const out = new Uint8Array(total);
        let o = 0;
        for (const b of list) { out.set(b, o); o += b.length; }
        return out;
      },
    };
    const requireShim = (id: string) => {
      if (id === 'fs' || id === 'node:fs') return fs;
      if (id === 'path' || id === 'node:path') return pathApi;
      if (id === 'os' || id === 'node:os') return {
        platform: () => 'browser', arch: () => 'wasm32',
        cpus: () => Array.from({ length: (self as any).navigator?.hardwareConcurrency || 4 }, () => ({ model: 'worker' })),
        homedir: () => '/',
        tmpdir: () => '/tmp',
      };
      if (id === 'process' || id === 'node:process') return processShim;
      if (id === 'buffer' || id === 'node:buffer') return { Buffer: bufferShim };
      if (id === 'crypto' || id === 'node:crypto') return {
        randomBytes: (n: number) => { const a = new Uint8Array(n); (self as any).crypto.getRandomValues(a); return a; },
        randomUUID: () => (self as any).crypto.randomUUID(),
      };
      throw new Error(`require('${id}') não suportado no sandbox Node-compat`);
    };

    // Node-compat roda em Worker same-origin (sem DOM/cookies), mas com rede/IDB do Worker:
    // removemos os globais óbvios por defesa em profundidade (não é isolamento de origem).
    try {
      const g = self as any;
      g.fetch = undefined;
      g.XMLHttpRequest = undefined;
      g.WebSocket = undefined;
      g.indexedDB = undefined;
      g.caches = undefined;
      g.localStorage = undefined;
      g.sessionStorage = undefined;
    } catch { /* ignore */ }

    try {
      const moduleObj: { exports: unknown } = { exports: {} };
      const fn = new Function('module', 'exports', 'require', 'process', 'Buffer', '__vessieWasmAdd', 'console', `"use strict";\n${data.code}`);
      const result = fn(moduleObj, moduleObj.exports, requireShim, processShim, bufferShim, wasmAdd, makeConsole(logs));
      if (result !== undefined) logs.push(String(result));
      if (moduleObj.exports && Object.keys(moduleObj.exports as object).length) {
        try { logs.push('[exports] ' + JSON.stringify(moduleObj.exports)); } catch { /* ignore */ }
      }
      post({ type: 'done', logs, files });
    } catch (err: any) {
      if (err && typeof err === 'object' && '__exit' in err) { logs.push(`[process.exit(${err.__exit})]`); post({ type: 'done', logs, files }); }
      else { logs.push(`Erro: ${err?.message || String(err)}`); post({ type: 'error', logs, files }); }
    }
    return;
  }

  if (data.type !== 'run') return;
  const logs: string[] = [];
  try {
    const fn = new Function('console', `"use strict";\n${data.code}`);
    const result = fn(makeConsole(logs));
    if (result !== undefined) logs.push(String(result));
    post({ type: 'done', logs });
  } catch (err: any) {
    logs.push(`Erro: ${err?.message || String(err)}`);
    post({ type: 'error', logs });
  }
};
