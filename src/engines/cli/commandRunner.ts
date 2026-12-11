import type { AppPage, InstalledModel } from '../../types';
import { isDir, listAllDirs, listDir, mkdir, normalizePath, parentDir, readFile, removePath, treeLines, writeFile, type FsRecord } from './virtualFs';
import { benchmarkWasm, compressTextToBase64, decompressBase64ToText, getAudioInfo, getWebGLInfo, getWebGPUInfo, instantiateWasmAdd, minifyText, playBeep, sha256Hex } from './systemInfo';
import { detectLocalModels, getLocalProviderPrefs, providerDef, saveLocalProviderPrefs, type LocalProviderId } from '../providers/localProviders';
import { getFolderMemory } from '../../chat/contextMemory';
import { assertUrlAllowed } from '../../security/urlGuard';
import { cliEngine } from './CliEngine';
import { parseBinary, readBinaryMemory } from '../reverse/PeParser';
import { extractStrings, hexDump } from '../reverse/BinaryInspector';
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
  shutdownDesktop?(): void;
  startPcEmulator(): Promise<string[]>;
  stopPcEmulator(): void;
  pickBinaryFolder(): Promise<{ name: string; files: Array<{ path: string; buffer: ArrayBuffer }> } | null>;
  writeVirtualFile(path: string, content: string): void;
  openDevConsole?(): void;
  signal?: AbortSignal;
  runNode(code: string, files: Record<string, string>, args: string[]): Promise<{ logs: string[]; files: Record<string, string> }>;
  pickBinaryFile(): Promise<{ name: string; buffer: ArrayBuffer } | null>;
  setLastBinary(b: { name: string; buffer: ArrayBuffer }): void;
  getLastBinary(): { name: string; buffer: ArrayBuffer } | null;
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

export type CliLineKind = 'out' | 'err' | 'sys';
export interface CliLine { text: string; kind: CliLineKind }
export interface CliResult { lines: CliLine[]; clear?: boolean }

export const COMMANDS: Array<{ name: string; usage: string; desc: string }> = [
  { name: 'help', usage: 'help [comando]', desc: 'Lista comandos ou ajuda de um comando' },
  { name: 'ls/dirs/dir', usage: 'ls [caminho] [-la] · dir [caminho] · dirs', desc: 'ls/dir listam uma pasta (-la detalhado); dirs lista todas as pastas do VFS Linux do sandbox' },
  { name: 'cd/pwd', usage: 'cd <path> · pwd', desc: 'Navega / mostra diretório atual' },
  { name: 'cat', usage: 'cat <arquivo>', desc: 'Mostra conteúdo de arquivo' },
  { name: 'echo', usage: 'echo <texto> [> arquivo]', desc: 'Imprime texto ou grava em arquivo' },
  { name: 'write/mkdir/rm/tree', usage: 'write <arq> <texto> · mkdir <dir> · rm <path> · tree', desc: 'Manipula o FS virtual' },
  { name: 'compress', usage: 'compress <texto>', desc: 'Comprime (gzip+base64) e mostra tamanho/ratio' },
  { name: 'decompress', usage: 'decompress <base64>', desc: 'Descomprime saída de compress' },
  { name: 'hash', usage: 'hash <texto>', desc: 'SHA-256 do texto' },
  { name: 'encode/decode', usage: 'encode|decode <texto>', desc: 'Base64 encode/decode' },
  { name: 'js', usage: 'js <código>', desc: 'Executa JS no sandbox (Web Worker)' },
  { name: 'ai', usage: 'ai <prompt>', desc: 'Pergunta ao modelo carregado' },
  { name: 'models', usage: 'models', desc: 'Modelos instalados + engine ativa' },
  { name: 'server', usage: 'server status|start|stop', desc: 'Status Running/stopped do Model Server' },
  { name: 'open', usage: 'open chat|library|model-server|lm-link|model-search|cli', desc: 'Abre uma aba do app' },
  { name: 'audio', usage: 'audio [beep <freq>]', desc: 'Info WebAudio e beep de teste' },
  { name: 'wasm', usage: 'wasm info|bench [n]', desc: 'Engine WASM: instancia módulo real e mede ops/s' },
  { name: 'gpu', usage: 'gpu info | gpu kernel <n>', desc: 'Engine WebGPU: adaptador + kernel de compute com readback' },
  { name: 'kernels', usage: 'kernels list | kernel run sum <n> | kernel run matrix <n> | kernel run gpu-add <n>', desc: 'Kernels JS/WASM/WebGPU executados de verdade' },
  { name: 'csharp/cs', usage: 'csharp <código> | csharp file <arq.cs>', desc: 'Executa C# (subconjunto) na sandbox — Console, loops, Math' },
  { name: 'gui/imgui', usage: 'gui <código C# com ImGui.*>', desc: 'Executa C# com ImGui.* e renderiza a GUI imediata' },
  { name: 'deploy', usage: 'deploy status|preflight|workflow', desc: 'GitHub Pages: status, pré-voo e baixa o workflow de deploy automático' },
  { name: 'Vessie-Setup', usage: 'Vessie-Setup', desc: 'Loader: barra de progresso, escolhe uma pasta local e renderiza/executa o conteúdo (HTML/JS/C#/bat)' },
  { name: 'vl', usage: 'vl info|open|run <arquivo.vl> (do FS virtual)', desc: 'Pacote .VL: lista, renderiza HTML e executa JS/C#/.bat embutidos' },
  { name: 'shutdown', usage: 'shutdown', desc: 'Encerra desktop/.VL/batch/engines e reinicia a sessão do CLI' },
  { name: 'api prompt', usage: 'api prompt', desc: 'Gera e baixa o PROMPT-MASTER.md de integração REST+MCP para outro projeto' },
  { name: 'devtools', usage: 'devtools', desc: 'Mostra como enviar comandos pelo console do DevTools (vessie.cli(...))' },
  { name: 'revm', usage: 'revm [folder]', desc: 'Engenharia reversa: revm analisa 1 executável; revm folder analisa a pasta Input inteira e grava relatórios em /saida' },
  { name: 'memread/strings', usage: 'memread <offset|end> [len] · strings', desc: 'Lê memória do último binário analisado (offset ou RVA) e extrai strings' },
  { name: 'optimize', usage: 'optimize system | optimize code <arquivo>', desc: 'Otimiza dados locais reais (system) ou analisa/otimiza código do FS (code → /saida)' },
  { name: 'pc', usage: 'pc start|stop|status|check', desc: 'Emulador de PC v86 (WASM) DENTRO do CLI: tela abaixo do terminal, BIOS/imagem escolhidos ao ligar' },
  { name: 'mcp remote', usage: 'mcp remote <nome> <ferramenta> [json] · mcp connect <nome>', desc: 'Chama servidor MCP externo registrado via HTTP (JSON-RPC) com diagnóstico' },
  { name: 'git', usage: 'git init|status|add|commit -m|log|diff|clone|remote', desc: 'Git local real no workspace (sincronizado pelo Vessie-Setup); clone baixa snapshot do GitHub' },
  { name: 'node', usage: 'node --version | node -e <código> | node <arq.js> | node bench', desc: 'Runtime Node-compat em sandbox (Worker + host WASM; require fs/path/os/process) — não é o binário oficial' },
  { name: 'mem/storage', usage: 'mem · storage audit', desc: 'Memória JS/storage; audit lista órfãos OPFS e arquivos ausentes (somente leitura)' },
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
  const L = (lines: string | string[]): CliResult => ({ lines: (Array.isArray(lines) ? lines : [lines]).map(text => ({ text, kind: 'out' as const })) });
  const E = (text: string): CliResult => ({ lines: [{ text, kind: 'err' as const }] });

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
      case 'ls':
      case 'dir': {
        const flagArgs = args.filter(a => a.startsWith('-'));
        const long = flagArgs.some(a => a.includes('l'));
        const pathArg = args.find(a => !a.startsWith('-'));
        const target = normalizePath(cwd, pathArg || '.');
        if (!isDir(ctx.getFs(), target)) return L(`ls: não é diretório: ${target}`);
        const entries = listDir(ctx.getFs(), target);
        if (!entries.length) return L('(vazio)');
        if (!long) return L(entries.join('   '));
        return L(entries.map(name => {
          const child = normalizePath(target, name);
          const isd = name.endsWith('/');
          const size = isd ? 0 : (readFile(ctx.getFs(), child)?.length || 0);
          return `${isd ? 'd' : '-'} ${String(size).padStart(8)} ${name}`;
        }));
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
        if (target === '/dev/null') return L(['']);
        if (target === '/dev/zero') return L('(dispositivo /dev/zero: leitura infinita não suportada no sandbox)')
        if (target === '/proc/meminfo') {
          const mem = (performance as any).memory;
          return L([`MemAvailable: ${ctx.storage ? '' : ''}${mem ? `${Math.round(mem.usedJSHeapSize / 1024)} kB (heap JS usado)` : 'não exposto'}`, `Storage: ${ctx.storage.usage}B usados / ${ctx.storage.quota}B quota`]);
        }
        if (target === '/proc/cpuinfo') return L([`processor\t: ${navigator.hardwareConcurrency || '?'} núcleo(s) lógico(s) (hardwareConcurrency)`, 'modelo\t: thread principal do navegador + workers/WASM/WebGPU']);
        const content = readFile(ctx.getFs(), target);
        return content === undefined ? L(`cat: arquivo não encontrado: ${target}`) : L(content.split('\n'));
      }
      case 'dirs': {
        return L(listAllDirs(ctx.getFs()));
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
      case 'storage': {
        return L(await cliEngine.storageAudit());
      }
      case 'optimize': {
        const sub0 = (args[0] || '').toLowerCase();
        if (sub0 === 'code') {
          if (!args[1]) return L('uso: optimize code <arquivo do FS virtual>');
          const path = normalizePath(cwd, args[1]);
          const content = readFile(ctx.getFs(), path);
          if (content === undefined) return L(`optimize code: arquivo não encontrado: ${path}`);
          const { lines, optimized } = cliEngine.analyzeCodeFile(content, path);
          const base = path.split('/').pop() || 'saida.txt';
          const dest = `/saida/${base}`;
          ctx.setFs(writeFile(ctx.getFs(), dest, optimized));
          return L([...lines, `versão otimizada gravada em: ${dest}`]);
        }
        if (sub0 === 'system' || sub0 === '') {
          if (sub0 === '') {
            // sem subcomando: cai no modo texto legado abaixo apenas se houver texto; senão sistema
            if (args.length === 0) return L(await cliEngine.optimizeSystem());
          } else {
            return L(await cliEngine.optimizeSystem());
          }
        }
        const kind = sub0 as 'json' | 'css' | 'js' | 'text';
        let text = args.slice(1).join(' ');
        if (text.startsWith('@')) {
          const content = readFile(ctx.getFs(), normalizePath(cwd, text.slice(1)));
          if (content === undefined) return L('optimize: arquivo não encontrado');
          text = content;
        }
        if (!text) return L('uso: optimize system | optimize code <arquivo> | optimize <json|css|js|text> <texto|@arquivo>');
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
        if (sub === 'start' || sub === 'on') return L(await cliEngine.serverSetRunning(true));
        if (sub === 'stop' || sub === 'off') return L(await cliEngine.serverSetRunning(false));
        return L(`Status: ${ctx.serverRunning ? 'Running' : 'stopped'} (flag da sessão — o servidor em si é o provedor externo)`);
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
          onFolderFiles: (name: string, files) => cliEngine.gitSyncFolder(name, files),
          signal: ctx.signal,
        };
        return L(await cliEngine.vessieSetup(() => ctx.pickLocalFolder(), cb));
      }
      case 'shutdown': {
        ctx.shutdownDesktop?.();
        return L('shutdown: encerrando desktop, pacotes .VL, comandos batch e engines secundários…');
      }
      case 'git': {
        const sub = (args[0] || 'status').toLowerCase();
        if (sub === 'init') return L(await cliEngine.gitInit(args[1]));
        if (sub === 'status') return L(await cliEngine.gitStatus());
        if (sub === 'add') return L(await cliEngine.gitAdd(args[1] || '.'));
        if (sub === 'commit') {
          const msg = args.includes('-m') ? args.slice(args.indexOf('-m') + 1).join(' ') : args.slice(1).join(' ');
          return L(await cliEngine.gitCommit(msg || 'commit'));
        }
        if (sub === 'log') return L(await cliEngine.gitLog());
        if (sub === 'diff') return L(await cliEngine.gitDiff(args[1]));
        if (sub === 'clone') {
          if (!args[1]) return L('uso: git clone <https://github.com/dono/repo> [pasta]');
          ctx.onProgress?.(10, `clonando ${args[1]}…`);
          const lines = await cliEngine.gitClone(args[1], args[2]);
          ctx.onProgress?.(100, 'clone concluído');
          return L(lines);
        }
        if (sub === 'remote') {
          if ((args[1] || '').toLowerCase() === 'add' && args[2] && args[3]) return L(await cliEngine.gitRemoteAdd(args[2], args[3]));
          return L(await cliEngine.gitRemotes());
        }
        return L('uso: git init|status|add <path|.> | commit -m "msg" | log | diff [path] | clone <url> [pasta] | remote [add nome url]');
      }
      case 'node': {
        const first = (args[0] || '').toLowerCase();
        if (first === '--version' || first === '-v' || first === 'version' || !args.length) return L(cliEngine.nodeVersion());
        if (first === 'bench') return L(['runtime: Worker sandbox + host WASM (módulo add embutido)', ...(await cliEngine.wasmBench(200_000))]);
        let code = '';
        if (first === '-e') {
          const idx = raw.indexOf('-e');
          code = raw.slice(idx + 2).trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
        } else {
          const content = readFile(ctx.getFs(), normalizePath(cwd, args[0]));
          if (content === undefined) return L(`node: arquivo não encontrado no FS virtual: ${args[0]} — use write <arq.js> "..." ou Vessie-Setup`);
          code = content;
        }
        if (!code) return L('node: nenhum código informado (node -e "<codigo>" ou node <arquivo.js>)');
        const res = await ctx.runNode(code, { ...ctx.getFs() }, args.slice(first === '-e' ? 0 : 1));
        ctx.setFs(res.files);
        return L(res.logs.length ? res.logs : ['(sem saída)']);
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
          signal: ctx.signal,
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
      case 'devtools': {
        ctx.openDevConsole?.();
        const { consoleHelpLines } = await import('./ConsoleBridge');
        return L([...consoleHelpLines(), 'Console visual aberto (drawer inferior) — feche com Esc.']);
      }
      case 'revm': {
        if ((args[0] || '').toLowerCase() === 'folder') {
          const folder = await ctx.pickBinaryFolder();
          if (!folder) return L('revm folder cancelado — nenhuma pasta Input selecionada.');
          const out: string[] = [`revm folder: Input="${folder.name}" (${folder.files.length} arquivo(s)) → Output=/saida`];
          let doneCount = 0;
          for (const f of folder.files) {
            doneCount++;
            ctx.onProgress?.(Math.round((doneCount / Math.max(1, folder.files.length)) * 100), `analisando ${f.path}`);
            const base = f.path.split('/').pop()?.replace(/\.(exe|dll|sys|com|elf|so|dylib|bin)$/i, '') || 'binario';
            if (/\.(exe|dll|sys|com|elf|so|dylib|bin)$/i.test(f.path)) {
              ctx.setLastBinary({ name: f.path, buffer: f.buffer });
              const report = cliEngine.analyzeBinary(f.buffer, f.path).join('\n');
              ctx.writeVirtualFile(`/saida/${base}/relatorio.txt`, report);
              const { extractStrings, hexDump } = await import('../reverse/BinaryInspector');
              ctx.writeVirtualFile(`/saida/${base}/strings.txt`, extractStrings(f.buffer, 5, 5000).join('\n'));
              const info = parseBinary(f.buffer);
              for (const sec of info.sections) {
                const slice = readBinaryMemory(f.buffer, info, sec.virtualAddress, Math.min(sec.rawSize, 65536), 'rva');
                if (slice) ctx.writeVirtualFile(`/saida/${base}/secao-${sec.name || 'raw'}.hex.txt`, hexDump(Uint8Array.from(slice).buffer as ArrayBuffer, 0, slice.byteLength).join('\n'));
              }
              out.push(`[revm] ${f.path} → /saida/${base}/ (relatorio.txt, strings.txt, seções)`);
            } else if (/\.(txt|md|json|js|ts|cs|bat|cmd|html?|css|xml|ini|cfg|log)$/i.test(f.path)) {
              ctx.writeVirtualFile(`/saida/${f.path}`, new TextDecoder().decode(f.buffer));
              out.push(`[copia] ${f.path} → /saida/${f.path}`);
            } else {
              out.push(`[ignorado] ${f.path} (binário não executável — só análise p/ .exe/.dll/ELF)`);
            }
          }
          ctx.onProgress?.(100, 'revm folder concluído');
          return L(out);
        }
        const picked = await ctx.pickBinaryFile();
        if (!picked) return L('revm cancelado — nenhum arquivo selecionado.');
        ctx.setLastBinary(picked);
        return L(cliEngine.analyzeBinary(picked.buffer, picked.name));
      }
      case 'memread': {
        const last = ctx.getLastBinary();
        if (!last) return L('memread: nenhum binário carregado — rode revm primeiro.');
        const mode = (args[2] || 'offset').toLowerCase() === 'rva' ? 'rva' as const : 'offset' as const;
        const offset = parseInt(args[0] || '0', 0);
        const len = Math.min(4096, Math.max(16, parseInt(args[1] || '256', 10) || 256));
        if (Number.isNaN(offset)) return L('uso: memread <offset|0x...> [len] [rva]');
        const info = parseBinary(last.buffer);
        const slice = readBinaryMemory(last.buffer, info, offset, len, mode);
        if (!slice) return L(`memread: endereço fora do binário (${mode} 0x${offset.toString(16)}). Endereço via seções do revm.`);
        const copy = Uint8Array.from(slice).buffer as ArrayBuffer;
        return L([`memread ${last.name} @ ${mode} 0x${offset.toString(16)} (${slice.byteLength} bytes):`, ...hexDump(copy, 0, slice.byteLength)]);
      }
      case 'strings': {
        const last = ctx.getLastBinary();
        if (!last) return L('strings: nenhum binário carregado — rode revm primeiro.');
        const found = extractStrings(last.buffer, 4, 60);
        return L(found.length ? found : ['(nenhuma string ASCII/UTF-16 com 4+ caracteres)']);
      }
      case 'pc': {
        const sub = (args[0] || 'status').toLowerCase();
        if (sub === 'start') return L(await ctx.startPcEmulator());
        if (sub === 'stop') { ctx.stopPcEmulator(); return L('pc: desligado.'); }
        return L(await cliEngine.pcStatus());
      }
      case 'mcp': {
        const sub = (args[0] || 'url').toLowerCase();
        const list = ctx.getMcpServers();
        if (sub === 'url') return L(cliEngine.siteApiInfo().slice(0, 3));
        if (sub === 'manifest') return L(cliEngine.mcpManifest());
        if (sub === 'connect' || sub === 'remote') {
          const server = list.find(s => s.name === args[1]);
          if (!server) return L(`mcp ${sub}: servidor não registrado "${args[1] || ''}" — use mcp add <nome> <url> antes.`);
          if (sub === 'connect') return L(await cliEngine.mcpConnect(server));
          if (!args[2]) return L('uso: mcp remote <nome> <ferramenta> [json]');
          return L(await cliEngine.mcpRemoteCallTool(server, args[2], args.slice(3).join(' ')));
        }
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
    return E(`erro: ${e?.message || String(e)}`);
  }
}
