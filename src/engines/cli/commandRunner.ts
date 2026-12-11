import type { AppPage, InstalledModel } from '../../types';
import { isDir, listDir, mkdir, normalizePath, parentDir, readFile, removePath, treeLines, writeFile, type FsRecord } from './virtualFs';
import { benchmarkWasm, compressTextToBase64, decompressBase64ToText, getAudioInfo, getWebGLInfo, getWebGPUInfo, instantiateWasmAdd, minifyText, playBeep, sha256Hex } from './systemInfo';
import { detectLocalModels, getLocalProviderPrefs, providerDef, saveLocalProviderPrefs, type LocalProviderId } from '../providers/localProviders';
import { getFolderMemory } from '../../chat/contextMemory';
import { assertUrlAllowed } from '../../security/urlGuard';
import { cliEngine } from './CliEngine';
import type { GuiWidget } from '../csharp/ImmediateGui';

export interface McpServer { name: string; url: string }

export interface CliContext {
  getCwd(): string;
  setCwd(p: string): void;
  getFs(): FsRecord;
  setFs(fs: FsRecord): void;
  navigate(page: AppPage): void;
  ai(prompt: string): Promise<string>;
  runSandbox(code: string): Promise<string[]>;
  runCSharp(code: string): { logs: string[]; widgets: GuiWidget[] };
  showGui(code: string, widgets: GuiWidget[]): void;
  pickLocalFolder(): Promise<{ name: string; files: Array<{ path: string; content: string }> } | null>;
  onProgress?(pct: number, label: string): void;
  showHtmlPreview?(html: string, title: string): void;
  onTitle?(title: string): void;
  models: InstalledModel[];
  downloadsActive: number;
  conversationsCount: number;
  storage: { usage: number; quota: number };
  serverRunning: boolean;
  setServerRunning(v: boolean): void;
  getMcpServers(): McpServer[];
  setMcpServers(list: McpServer[]): void;
  engineStatus(): string;
}

export interface CliResult { lines: string[]; clear?: boolean }

export const COMMANDS: Array<{ name: string; usage: string; desc: string }> = [
  { name: 'help', usage: 'help [comando]', desc: 'Lista comandos ou ajuda de um comando' },
  { name: 'ls', usage: 'ls [caminho]', desc: 'Lista o FS virtual' },
  { name: 'cd/pwd', usage: 'cd <path> · pwd', desc: 'Navega / mostra diretório atual' },
  { name: 'cat', usage: 'cat <arquivo>', desc: 'Mostra conteúdo de arquivo' },
  { name: 'echo', usage: 'echo <texto> [> arquivo]', desc: 'Imprime texto ou grava em arquivo' },
  { name: 'write/mkdir/rm/tree', usage: 'write <arq> <texto> · mkdir <dir> · rm <path> · tree', desc: 'Manipula o FS virtual' },
  { name: 'compress', usage: 'compress <texto>', desc: 'Comprime (gzip+base64) e mostra tamanho/ratio' },
  { name: 'decompress', usage: 'decompress <base64>', desc: 'Descomprime saída de compress' },
  { name: 'optimize', usage: 'optimize <json|css|js|text> <texto|@arquivo>', desc: 'Minimiza conteúdo e mostra economia' },
  { name: 'hash', usage: 'hash <texto>', desc: 'SHA-256 do texto' },
  { name: 'encode/decode', usage: 'encode|decode <texto>', desc: 'Base64 encode/decode' },
  { name: 'js', usage: 'js <código>', desc: 'Executa JS no sandbox (Web Worker)' },
  { name: 'ai', usage: 'ai <prompt>', desc: 'Pergunta ao modelo carregado' },
  { name: 'models', usage: 'models', desc: 'Modelos instalados + engine ativa' },
  { name: 'server', usage: 'server status|start|stop', desc: 'Status Running/stopped do Model Server' },
  { name: 'open', usage: 'open chat|library|model-server|lm-link|model-search|cli', desc: 'Abre uma aba do app' },
  { name: 'gpu', usage: 'gpu', desc: 'WebGPU + WebGL (renderer real)' },
  { name: 'audio', usage: 'audio [beep <freq>]', desc: 'Info WebAudio e beep de teste' },
  { name: 'wasm', usage: 'wasm info|bench [n]', desc: 'Engine WASM: instancia módulo real e mede ops/s' },
  { name: 'gpu', usage: 'gpu info | gpu kernel <n>', desc: 'Engine WebGPU: adaptador + kernel de compute com readback' },
  { name: 'kernels', usage: 'kernels list | kernel run sum <n> | kernel run matrix <n> | kernel run gpu-add <n>', desc: 'Kernels JS/WASM/WebGPU executados de verdade' },
  { name: 'csharp/cs', usage: 'csharp <código> | csharp file <arq.cs>', desc: 'Executa C# (subconjunto) na sandbox — Console, loops, Math' },
  { name: 'gui/imgui', usage: 'gui <código C# com ImGui.*>', desc: 'Executa C# com ImGui.* e renderiza a GUI imediata' },
  { name: 'deploy', usage: 'deploy status|preflight|workflow', desc: 'GitHub Pages: status, pré-voo e baixa o workflow de deploy automático' },
  { name: 'Vessie-Setup', usage: 'Vessie-Setup', desc: 'Loader: barra de progresso, escolhe uma pasta local e renderiza/executa o conteúdo (HTML/JS/C#/bat)' },
  { name: 'vl', usage: 'vl info|open|run <arquivo.vl> (do FS virtual)', desc: 'Pacote .VL: lista, renderiza HTML e executa JS/C#/.bat embutidos' },
  { name: 'Start-Desktop', usage: 'Start-Desktop', desc: 'Abre o Interface.vl embutido (desktop HTML + JS + C# + start.bat com title/cls)' },
  { name: 'api prompt', usage: 'api prompt', desc: 'Gera e baixa o PROMPT-MASTER.md de integração REST+MCP para outro projeto' },
  { name: 'mem', usage: 'mem', desc: 'Memória JS, storage, pastas, RAG e conversas' },
  { name: 'resources', usage: 'resources', desc: 'Resumo de recursos de terceiros (APIs/libs)' },
  { name: 'rest', usage: 'rest endpoints | rest call GET <url>', desc: 'Endpoints REST do provedor + chamada HTTP real' },
  { name: 'mcp/api', usage: 'mcp url|json|manifest|call <ferramenta> [json] · api status', desc: 'API+MCP pela URL real do site (GitHub Pages), ferramentas executáveis no navegador' },
  { name: 'fetch', usage: 'fetch <url>', desc: 'Busca URL de terceiros (status/tempo/prévia)' },
  { name: 'sysinfo', usage: 'sysinfo', desc: 'Diagnóstico completo do navegador' },
  { name: 'chat', usage: 'chat', desc: 'Abre o Chat (sai do terminal)' },
  { name: 'history/clear/exit', usage: 'history · clear · exit', desc: 'Histórico, limpa tela, exit volta ao Chat' },
];

export function tokenize(input: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) tokens.push(m[1] ?? m[2] ?? m[3]);
  return tokens;
}

function fmtBytes(n: number): string {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0; let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}

export async function execCommand(raw: string, ctx: CliContext, history: string[]): Promise<CliResult> {
  const input = raw.trim();
  if (!input) return { lines: [] };
  const tokens = tokenize(input);
  const cmd = (tokens[0] || '').toLowerCase();
  const args = tokens.slice(1);
  const cwd = ctx.getCwd();
  const L = (lines: string | string[]): CliResult => ({ lines: Array.isArray(lines) ? lines : [lines] });

  try {
    switch (cmd) {
      case 'help': {
        if (args[0]) {
          const c = COMMANDS.find(x => x.name.split('/').includes(args[0].toLowerCase()));
          return c ? L([`${c.name} — ${c.desc}`, `uso: ${c.usage}`]) : L(`Comando não encontrado: ${args[0]}`);
        }
        return L(['Comandos disponíveis:', ...COMMANDS.map(c => `  ${c.name.padEnd(22)} ${c.desc}`)]);
      }
      case 'clear': return { lines: [], clear: true };
      case 'pwd': return L(cwd);
      case 'history': return L(history.length ? history.map((h, i) => `${String(i + 1).padStart(3)}  ${h}`) : '(histórico vazio)');
      case 'exit':
      case 'quit': ctx.navigate('chat'); return L('Saindo do terminal → aba Chat (UI restaurada)');
      case 'chat': ctx.navigate('chat'); return L('Abrindo o Chat…');
      case 'ls': {
        const target = normalizePath(cwd, args[0] || '.');
        if (!isDir(ctx.getFs(), target)) return L(`ls: não é diretório: ${target}`);
        const entries = listDir(ctx.getFs(), target);
        return L(entries.length ? entries.join('   ') : '(vazio)');
      }
      case 'cd': {
        if (!args[0]) { ctx.setCwd('/'); return L('/'); }
        const target = normalizePath(cwd, args[0]);
        if (!isDir(ctx.getFs(), target)) return L(`cd: diretório não encontrado: ${target}`);
        ctx.setCwd(target); return L(`cwd: ${target}`);
      }
      case 'cat': {
        if (!args[0]) return L('uso: cat <arquivo>');
        const target = normalizePath(cwd, args[0]);
        const content = readFile(ctx.getFs(), target);
        return content === undefined ? L(`cat: arquivo não encontrado: ${target}`) : L(content.split('\n'));
      }
      case 'echo': {
        const redir = args.indexOf('>');
        if (redir > -1 && args[redir + 1]) {
          const path = normalizePath(cwd, args[redir + 1]);
          ctx.setFs(writeFile(ctx.getFs(), path, args.slice(0, redir).join(' ')));
          return L(`gravado: ${path}`);
        }
        return L(args.join(' '));
      }
      case 'write': {
        if (!args[0]) return L('uso: write <arquivo> <texto...>');
        const path = normalizePath(cwd, args[0]);
        ctx.setFs(writeFile(ctx.getFs(), path, args.slice(1).join(' ')));
        return L(`ok: ${path}`);
      }
      case 'mkdir': {
        if (!args[0]) return L('uso: mkdir <diretório>');
        const path = normalizePath(cwd, args[0]);
        ctx.setFs(mkdir(ctx.getFs(), path));
        return L(`ok: ${path}/`);
      }
      case 'rm': {
        if (!args[0]) return L('uso: rm <path>');
        const path = normalizePath(cwd, args[0]);
        ctx.setFs(removePath(ctx.getFs(), path));
        return L(`removido: ${path}`);
      }
      case 'tree': return L(treeLines(ctx.getFs(), normalizePath(cwd, args[0] || '.')));
      case 'compress': {
        const text = args.join(' ');
        if (!text) return L('uso: compress <texto>');
        const { base64, bytes } = await compressTextToBase64(text);
        const orig = new TextEncoder().encode(text).byteLength;
        return L([base64, `original: ${fmtBytes(orig)} → comprimido: ${fmtBytes(bytes)} (${orig ? Math.round((1 - bytes / orig) * 100) : 0}% menor)`]);
      }
      case 'decompress': {
        if (!args[0]) return L('uso: decompress <base64>');
        return L((await decompressBase64ToText(args.join(''))).split('\n'));
      }
      case 'optimize': {
        const kind = (args[0] || 'text').toLowerCase() as 'json' | 'css' | 'js' | 'text';
        let text = args.slice(1).join(' ');
        if (text.startsWith('@')) {
          const content = readFile(ctx.getFs(), normalizePath(cwd, text.slice(1)));
          if (content === undefined) return L('optimize: arquivo não encontrado');
          text = content;
        }
        if (!text) return L('uso: optimize <json|css|js|text> <texto|@arquivo>');
        const out = minifyText(text, kind);
        const saved = Math.max(0, Math.round((1 - out.length / Math.max(1, text.length)) * 100));
        return L([out, `economia: ${saved}% (${fmtBytes(text.length)} → ${fmtBytes(out.length)})`]);
      }
      case 'hash': return L(await sha256Hex(args.join(' ')));
      case 'encode': return L(btoa(unescape(encodeURIComponent(args.join(' ')))));
      case 'decode': {
        try { return L(decodeURIComponent(escape(atob(args.join(''))))); } catch { return L('decode: base64 inválido'); }
      }
      case 'js': {
        const code = input.slice(2).trim();
        if (!code) return L('uso: js <código>  — console.log disponível');
        const logs = await ctx.runSandbox(code);
        return L(logs.length ? logs : ['(sem saída)']);
      }
      case 'ai': {
        const prompt = input.replace(/^ai\s+/i, '').trim();
        if (!prompt) return L('uso: ai <prompt>');
        return L((await ctx.ai(prompt)).split('\n'));
      }
      case 'models': {
        const lines = [`Engine: ${ctx.engineStatus()}`, `Instalados (${ctx.models.length}):`];
        for (const m of ctx.models) lines.push(`  ${m.id}  [${m.format}]  ${fmtBytes(m.totalSize || 0)}  ${m.files.length} arq.`);
        if (!ctx.models.length) lines.push('  (nenhum — baixe em Model Search ou importe na Library)');
        return L(lines);
      }
      case 'server': {
        const sub = (args[0] || 'status').toLowerCase();
        if (sub === 'start' || sub === 'on') { ctx.setServerRunning(true); return L('Status: Running'); }
        if (sub === 'stop' || sub === 'off') { ctx.setServerRunning(false); return L('Status: stopped'); }
        return L(`Status: ${ctx.serverRunning ? 'Running' : 'stopped'}`);
      }
      case 'open': {
        const page = (args[0] || '') as AppPage;
        if (!['chat', 'library', 'model-server', 'lm-link', 'model-search', 'cli'].includes(page)) return L('uso: open chat|library|model-server|lm-link|model-search|cli');
        ctx.navigate(page); return L(`abrindo: ${page}`);
      }
      case 'gpu': {
        if ((args[0] || '').toLowerCase() === 'kernel') {
          const n = Math.min(1 << 20, Math.max(64, Number(args[1]) || 65536));
          return L(await cliEngine.gpuKernel(n));
        }
        return L(await cliEngine.gpuInfo());
      }
      case 'csharp':
      case 'cs':
      case 'gui':
      case 'imgui': {
        const sp = raw.indexOf(' ');
        let code = sp > -1 ? raw.slice(sp + 1).trim() : '';
        if (code.toLowerCase().startsWith('file ')) {
          const content = readFile(ctx.getFs(), normalizePath(cwd, code.slice(5).trim()));
          if (content === undefined) return L('csharp: arquivo não encontrado (use write <arq.cs> <código> ou cat)');
          code = content;
        }
        if (!code) return L(`uso: ${cmd} <código C#> · ${cmd} file <arq.cs>`);
        const r = ctx.runCSharp(code);
        const lines = r.logs.length ? [...r.logs] : ['(sem saída — use Console.WriteLine(...))'];
        if (cmd === 'gui' || cmd === 'imgui') {
          ctx.showGui(code, r.widgets);
          lines.push(`[GUI imediata] ${r.widgets.length} widget(s) renderizados abaixo do terminal.`);
        }
        return L(lines);
      }
      case 'vessie-setup': {
        const cb = {
          onProgress: (pct: number, label: string) => ctx.onProgress?.(pct, label),
          runJs: (code: string) => ctx.runSandbox(code),
          runCSharp: (code: string) => ctx.runCSharp(code),
          showGui: (code: string, widgets: GuiWidget[]) => ctx.showGui(code, widgets),
          showHtml: (html: string, title: string) => ctx.showHtmlPreview?.(html, title),
          onTitle: (t: string) => ctx.onTitle?.(t),
        };
        return L(await cliEngine.vessieSetup(() => ctx.pickLocalFolder(), cb));
      }
      case 'start-desktop': {
        return L(await cliEngine.startDesktop({
          onProgress: (pct: number, label: string) => ctx.onProgress?.(pct, label),
          runJs: (code: string) => ctx.runSandbox(code),
          runCSharp: (code: string) => ctx.runCSharp(code),
          showGui: (code: string, widgets: GuiWidget[]) => ctx.showGui(code, widgets),
          showHtml: (html: string, title: string) => ctx.showHtmlPreview?.(html, title),
          onTitle: (t: string) => ctx.onTitle?.(t),
        }));
      }
      case 'vl': {
        const sub = (args[0] || 'info').toLowerCase();
        const fileArg = args[1];
        if (!fileArg || !['info', 'open', 'run'].includes(sub)) return L('uso: vl info|open|run <arquivo>  (escreva com write <arq.vl> "..." ou rode Vessie-Setup)');
        const path = normalizePath(cwd, fileArg);
        const content = readFile(ctx.getFs(), path);
        if (content === undefined) return L(`vl: arquivo não encontrado no FS virtual: ${path} — use "write ${fileArg} <conteúdo>" antes, ou Vessie-Setup para escolher uma pasta`);
        if (sub === 'info') return L(cliEngine.vlInfo(content, path));
        const cb = {
          onProgress: (pct: number, label: string) => ctx.onProgress?.(pct, label),
          runJs: (code: string) => ctx.runSandbox(code),
          runCSharp: (code: string) => ctx.runCSharp(code),
          showGui: (code: string, widgets: GuiWidget[]) => ctx.showGui(code, widgets),
          showHtml: (html: string, title: string) => ctx.showHtmlPreview?.(html, title),
          onTitle: (t: string) => ctx.onTitle?.(t),
        };
        return L(await cliEngine.vlRun(content, path, cb));
      }
      case 'deploy': {
        const sub = (args[0] || 'status').toLowerCase();
        if (sub === 'preflight') return L(cliEngine.deployPreflight());
        if (sub === 'workflow' || sub === 'init') return L(cliEngine.deployWorkflow());
        return L(cliEngine.deployStatus());
      }
      case 'audio': {
        if (args[0]?.toLowerCase() === 'beep') {
          const freq = Number(args[1]) || 880;
          return L(playBeep(freq) ? `beep ${freq} Hz emitido (WebAudio)` : 'WebAudio indisponível');
        }
        const a = getAudioInfo();
        return L(a.supported ? `WebAudio: suportado · sampleRate ${a.sampleRate} Hz · state ${a.state}` : 'WebAudio: indisponível');
      }
      case 'wasm': {
        const sub = (args[0] || 'info').toLowerCase();
        if (sub === 'bench') {
          const n = Math.min(5_000_000, Math.max(1000, Number(args[1]) || 200_000));
          return L(await cliEngine.wasmBench(n));
        }
        return L([...(await cliEngine.wasmInfo()), ...(await cliEngine.wasmBench(50_000))]);
      }
      case 'kernels': {
        const sub = (args[0] || 'list').toLowerCase();
        if (sub === 'list') return L(['Kernels (src/engines):', '  sum     JS soma 1..n + WASM add em loop', '  matrix  multiplicação n×n (JS)', '  gpu-add vector-add real na WebGPU com readback', 'Uso: kernel run sum <n> · kernel run matrix <n> · kernel run gpu-add <n>']);
        return L('uso: kernels list');
      }
      case 'kernel': {
        if ((args[0] || '').toLowerCase() !== 'run') return L('uso: kernel run sum <n> | kernel run matrix <n> | kernel run gpu-add <n>');
        const what = (args[1] || '').toLowerCase();
        const n = Math.min(2_000_000, Math.max(10, Number(args[2]) || 100_000));
        if (what === 'sum') {
          const js = cliEngine.sumJs(n);
          const lines = await cliEngine.wasmBench(n);
          return L([`sum(${n}) JS: ${js.ms.toFixed(1)} ms → ${js.sum}`, ...lines]);
        }
        if (what === 'matrix') {
          const m = Math.min(200, Math.max(2, Number(args[2]) || 60));
          const r = cliEngine.matrixJs(m);
          return L(`matrix ${m}×${m} (JS): ${r.ms.toFixed(1)} ms · checksum ${r.checksum.toFixed(3)}`);
        }
        if (what === 'gpu-add' || what === 'gpu') {
          return L(await cliEngine.gpuKernel(n));
        }
        return L('kernel: use sum <n>, matrix <n> ou gpu-add <n>');
      }
      case 'mem': {
        const mem = (performance as any).memory;
        const rag = (() => { try { return (JSON.parse(localStorage.getItem('vessie-rag-docs') || '[]') as unknown[]).length; } catch { return 0; } })();
        const folders = Object.entries(getFolderMemory()).map(([f, notes]) => `${f} (${notes.length} notas)`);
        return L([
          `JS heap: ${mem ? `${fmtBytes(mem.usedJSHeapSize)} / ${fmtBytes(mem.jsHeapSizeLimit)}` : 'não exposto'}`,
          `Storage: ${fmtBytes(ctx.storage.usage)} usados / ${fmtBytes(ctx.storage.quota)} quota`,
          `Conversas: ${ctx.conversationsCount} · Downloads ativos: ${ctx.downloadsActive}`,
          `Documentos RAG: ${rag}`,
          `Pastas com memória: ${folders.length ? folders.join(', ') : 'nenhuma'}`,
          `FS virtual: ${Object.keys(ctx.getFs()).length} entrada(s) em ${cwd}`,
        ]);
      }
      case 'resources': {
        const prefs = getLocalProviderPrefs();
        return L([
          `Engine ativa: ${ctx.engineStatus()}`,
          `Provedor local: ${providerDef(prefs.provider).name} (${prefs.urls[prefs.provider] || '—'}) · Status: ${ctx.serverRunning ? 'Running' : 'stopped'}`,
          `WASM: ${typeof WebAssembly !== 'undefined' ? 'suportado' : 'indisponível'} · crossOriginIsolated: ${String((globalThis as any).crossOriginIsolated)}`,
          `Cores (hardwareConcurrency): ${navigator.hardwareConcurrency || '—'}`,
          `WebGL: ${getWebGLInfo().available ? 'disponível' : 'indisponível'} · WebAudio: ${getAudioInfo().supported ? 'disponível' : 'indisponível'}`,
          `deviceMemory: ${typeof (navigator as any).deviceMemory === 'number' ? `~${(navigator as any).deviceMemory} GB (API limitada)` : 'não exposto'}`,
        ]);
      }
      case 'rest': {
        const prefs = getLocalProviderPrefs();
        const base = (prefs.urls[prefs.provider] || providerDef(prefs.provider).defaultBaseUrl).replace(/\/$/, '');
        if ((args[0] || 'endpoints').toLowerCase() === 'endpoints') {
          return L([`Base do provedor (${providerDef(prefs.provider).name}): ${base}`, '  GET  /models', '  POST /chat/completions', '  POST /embeddings (se o provedor oferecer)', '  (inferência local no navegador não é REST HTTP — use o Model Server)']);
        }
        if ((args[0] || '').toLowerCase() === 'call') {
          const method = (args[1] || 'GET').toUpperCase();
          const url = args[2];
          if (!url) return L('uso: rest call GET <url>');
          assertUrlAllowed(url);
          const t0 = performance.now();
          const res = await fetch(url, { method });
          const text = (await res.text()).slice(0, 4000);
          return L([`${res.status} ${res.statusText} · ${(performance.now() - t0).toFixed(0)} ms`, text]);
        }
        return L('uso: rest endpoints | rest call GET <url>');
      }
      case 'api': {
        if ((args[0] || '').toLowerCase() === 'prompt') return L(cliEngine.apiPrompt());
        return L(cliEngine.siteApiInfo());
      }
      case 'mcp': {
        const sub = (args[0] || 'url').toLowerCase();
        const list = ctx.getMcpServers();
        if (sub === 'url') return L(cliEngine.siteApiInfo().slice(0, 3));
        if (sub === 'manifest') return L(cliEngine.mcpManifest());
        if (sub === 'call') {
          if (!args[1]) return L('uso: mcp call <ferramenta> [json] — ferramentas: vessie.status vessie.models vessie.chat vessie.server vessie.pages');
          const json = args.slice(2).join(' ');
          return L(await cliEngine.mcpCall(args[1], json));
        }
        if (sub === 'list') return L(list.length ? list.map(s => `  ${s.name} → ${s.url}`) : '(nenhum servidor MCP externo — mcp add <nome> <url>; o MCP do site é "mcp url")');
        if (sub === 'add') {
          if (!args[1] || !args[2]) return L('uso: mcp add <nome> <url>');
          ctx.setMcpServers([...list.filter(s => s.name !== args[1]), { name: args[1], url: args[2] }]);
          return L(`MCP registrado: ${args[1]} → ${args[2]}`);
        }
        if (sub === 'remove') {
          ctx.setMcpServers(list.filter(s => s.name !== args[1]));
          return L(`MCP removido: ${args[1] || ''}`);
        }
        if (sub === 'json') {
          // MCP do site (URL publicada) + servidores externos registrados — nunca localhost fixo do provedor
          const lines = cliEngine.mcpConfigLines();
          return L(lines);
        }
        return L('uso: mcp url|json|manifest|call <ferramenta> [json]|list|add <nome> <url>|remove <nome>');
      }
      case 'fetch': {
        const url = args[0];
        if (!url) return L('uso: fetch <url>');
        assertUrlAllowed(url); // URL Security: origens fora do padrão selecionado são bloqueadas
        const t0 = performance.now();
        const res = await fetch(url);
        const text = (await res.text()).slice(0, 3000);
        return L([`${res.status} ${res.statusText} · ${(performance.now() - t0).toFixed(0)} ms · ${res.headers.get('content-type') || ''}`, text]);
      }
      case 'sysinfo': {
        const [gpu, gl, audio] = [await getWebGPUInfo(), getWebGLInfo(), getAudioInfo()];
        return L([
          `userAgent: ${navigator.userAgent}`,
          `platform: ${navigator.platform} · cores: ${navigator.hardwareConcurrency || '—'}`,
          `WebGPU: ${gpu.available ? (gpu.adapterName || 'disponível') : gpu.error}`,
          `WebGL: ${gl.available ? `${gl.version} — ${gl.renderer}` : gl.error}`,
          `WebAudio: ${audio.supported ? `${audio.sampleRate} Hz (${audio.state})` : 'indisponível'}`,
          `WASM: ${typeof WebAssembly !== 'undefined' ? 'suportado' : 'indisponível'} · isolated: ${String((globalThis as any).crossOriginIsolated)}`,
          `Engine: ${ctx.engineStatus()} · Server: ${ctx.serverRunning ? 'Running' : 'stopped'}`,
          `Storage: ${fmtBytes(ctx.storage.usage)} / ${fmtBytes(ctx.storage.quota)}`,
        ]);
      }
      default:
        return L(`comando não encontrado: ${cmd} — digite "help"`);
    }
  } catch (e: any) {
    return L(`erro: ${e?.message || String(e)}`);
  }
}
