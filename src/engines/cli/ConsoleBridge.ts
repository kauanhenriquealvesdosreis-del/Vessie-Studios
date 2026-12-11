/* Bridge do terminal para o console do DevTools:
   vessie.cli("git status") · cli("help") · vessie.help() — mesmos comandos do CLI `#/CLI`,
   executados pelos módulos de engines/, em qualquer aba do app. */

import { execCommand, type CliContext } from './commandRunner';
import { loadFs, saveFs, type FsRecord } from './virtualFs';
import { engineManager } from '../core/EngineManager';
import { cliEngine } from './CliEngine';
import { getAllModels } from '../../storage/db';
import { getAllConversations } from '../../storage/db';
import { getServerRunning, setServerRunning } from '../providers/localProviders';
import type { AppPage } from '../../types';

export function consoleHelpLines(): string[] {
  return [
    'Vessie CLI no console do DevTools:',
    '  await vessie.cli("help")          — lista todos os comandos',
    '  await vessie.cli("git status")    — executa como no terminal #/CLI',
    '  await vessie.cli("node -e \\"console.log(1+1)\\"")',
    '  vessie.help()                     — atalho para help',
    '  vessie.mcp.call("vessie.status")  — bridge MCP do site',
    'Use apenas o namespace vessie.* (nada de comandos extras do console).',
    'UI própria completa: botão de terminal na barra superior ou Ctrl+` (console estilo DevTools dentro do app)',
  ];
}

function pickFiles(opts: { directory?: boolean; accept?: string }): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (opts.accept) input.accept = opts.accept;
    if (opts.directory) (input as any).webkitdirectory = true;
    input.addEventListener('change', () => resolve(input.files ? [...input.files] : []), { once: true });
    input.click();
  });
}

import { runInSandboxFrame } from './SandboxFrame';

function runSandboxWorker(code: string, mode: 'run' | 'run-node', files?: Record<string, string>, nodeArgs: string[] = []): Promise<{ logs: string[]; files?: Record<string, string> }> {
  if (mode === 'run') return runInSandboxFrame(code).then(logs => ({ logs }));
  return new Promise(resolve => {
    const worker = new Worker(new URL('../../workers/sandbox.worker.ts', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => { worker.terminate(); resolve({ logs: ['(sandbox: tempo esgotado)'], files }); }, 5000);
    worker.onmessage = e => {
      clearTimeout(timer);
      worker.terminate();
      resolve({ logs: Array.isArray(e.data?.logs) ? e.data.logs : ['(sem saída)'], files: e.data?.files || files });
    };
    worker.onerror = e => { clearTimeout(timer); worker.terminate(); resolve({ logs: [`Erro no sandbox: ${e.message}`], files }); };
    worker.postMessage(mode === 'run-node' ? { type: 'run-node', code, files: files || {}, args: nodeArgs } : { type: 'run', code });
  });
}

export function filterConsoleLines<T extends { text: string }>(lines: T[], filter: string): T[] {
  const f = filter.trim().toLowerCase();
  return f ? lines.filter(l => l.text.toLowerCase().includes(f)) : lines;
}

export async function buildConsoleCliContext(navigate: (p: AppPage) => void): Promise<CliContext> {
  const [models, conversations, estimate] = await Promise.all([
    getAllModels().catch(() => []),
    getAllConversations().catch(() => []),
    navigator.storage?.estimate?.().catch(() => ({ usage: 0, quota: 0 })) || Promise.resolve({ usage: 0, quota: 0 }),
  ]);
  let lastBinary: { name: string; buffer: ArrayBuffer } | null = null;
  const mcpLoad = () => { try { return JSON.parse(localStorage.getItem('vessie-cli-mcp') || '[]'); } catch { return []; } };

  return {
    getCwd: () => { try { return localStorage.getItem('vessie-console-cwd') || '/'; } catch { return '/'; } },
    setCwd: p => { try { localStorage.setItem('vessie-console-cwd', p); } catch { /* ignore */ } },
    getFs: () => loadFs(),
    setFs: (fs: FsRecord) => saveFs(fs),
    navigate,
    ai: async prompt => {
      const engine = engineManager.getActive();
      if (!engine?.getStatus().loadedModelId) throw new Error('Nenhum modelo carregado. Carregue um modelo no Model Server.');
      let acc = '';
      const out = await engineManager.generate([{ id: 'console', role: 'user', content: prompt, createdAt: Date.now() }], { temperature: 0.7, maxTokens: 512, stream: true }, t => { acc += t; });
      return out || acc || '(resposta vazia)';
    },
    runSandbox: async code => (await runSandboxWorker(code, 'run')).logs,
    runNode: async (code, files, nodeArgs) => {
      const r = await runSandboxWorker(code, 'run-node', files, nodeArgs);
      return { logs: r.logs, files: r.files || files };
    },
    runCSharp: code => cliEngine.runCSharp(code),
    showGui: () => undefined,
    pickLocalFolder: async () => {
      const files = await pickFiles({ directory: true });
      if (!files.length) return null;
      const out: Array<{ path: string; content: string }> = [];
      for (const f of files) {
        if (f.size > 512 * 1024) continue;
        try { out.push({ path: (f as any).webkitRelativePath || f.name, content: await f.text() }); } catch { /* binário */ }
      }
      const first = out[0]?.path || '';
      return { name: first.includes('/') ? first.split('/')[0] : 'pasta local', files: out };
    },
    onProgress: (pct, label) => console.log(`Carregando ${pct}% — ${label}`),
    showHtmlPreview: () => undefined,
    onTitle: t => { document.title = `${t} — Vessie AI Studio`; },
    startPcEmulator: async () => { navigate('cli'); return ['pc: abra a aba #/CLI e rode "pc start" — a tela do PC aparece dentro do terminal.']; },
    stopPcEmulator: () => { try { window.dispatchEvent(new CustomEvent('vessie-pc-stop')); } catch { /* ignore */ } },
    pickBinaryFolder: async () => {
      const files = await pickFiles({ directory: true });
      if (!files.length) return null;
      const out: Array<{ path: string; buffer: ArrayBuffer }> = [];
      for (const f of files) { if (f.size <= 256 * 1024 * 1024) out.push({ path: (f as any).webkitRelativePath || f.name, buffer: await f.arrayBuffer() }); }
      const first = out[0]?.path || '';
      return { name: first.includes('/') ? first.split('/')[0] : 'pasta', files: out };
    },
    writeVirtualFile: (path, content) => {
      const { writeFile: wf } = { writeFile: (fs: Record<string, string>, p: string, c: string) => ({ ...fs, [p]: c }) };
      saveFs(wf(loadFs(), path.startsWith('/') ? path : `/${path}`, content));
    },
    shutdownDesktop: () => {
      // CliPage (quando montada) executa o shutdown completo; App navega p/ CLI se preciso e redispara.
      try { window.dispatchEvent(new CustomEvent('vessie-shutdown-request')); } catch { /* ignore */ }
    },
    pickBinaryFile: async () => {
      const files = await pickFiles({ accept: '.exe,.dll,.sys,.com,.elf,.so,.dylib,.bin,application/octet-stream' });
      const f = files[0];
      return f ? { name: f.name, buffer: await f.arrayBuffer() } : null;
    },
    setLastBinary: b => { lastBinary = b; },
    getLastBinary: () => lastBinary,
    models: models as never,
    downloadsActive: 0,
    conversationsCount: conversations.length,
    storage: { usage: estimate.usage || 0, quota: estimate.quota || 0 },
    serverRunning: getServerRunning(),
    setServerRunning: v => setServerRunning(v),
    getMcpServers: mcpLoad,
    setMcpServers: list => { try { localStorage.setItem('vessie-cli-mcp', JSON.stringify(list)); } catch { /* ignore */ } },
    engineStatus: () => {
      const s = engineManager.getStatuses().find(x => x.loadedModelId);
      return s ? `${s.name} — ${s.loadedModelId}` : 'nenhum modelo carregado';
    },
  };
}

export function installConsoleBridge(navigate: (p: AppPage) => void): void {
  if (typeof window === 'undefined') return;
  const run = async (command: string): Promise<string[]> => {
    const ctx = await buildConsoleCliContext(navigate);
    const result = await execCommand(command, ctx, []);
    if (result.clear) console.clear();
    for (const line of result.lines) console.log(line);
    return result.lines;
  };
  const w = window as any;
  w.vessie = { ...(w.vessie || {}), cli: run, exec: run, run, help: () => run('help') };
  // Apenas o namespace vessie.* — sem aliases globais extras poluindo o console.
  try {
    console.log('%cVessie CLI%c disponível no console: vessie.cli("help")', 'font-weight:bold', '');
  } catch { /* ignore */ }
}
