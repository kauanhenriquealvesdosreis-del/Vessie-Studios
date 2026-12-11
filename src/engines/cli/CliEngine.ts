/* CliEngine: responsável pelos comandos dinâmicos (WASM + WebGPU + C# + deploy) do terminal.
   O commandRunner delega para cá; cada subsistema vive em seu módulo dentro de src/engines/. */

import { benchmarkWasmAdd, instantiateWasmAdd, wasmSupported, wasmSupportsSimd } from '../wasm/WasmRuntime';
import { getWebGpuInfo, runVectorAddKernel } from '../webgpu/WebGpuRuntime';
import { runCSharp } from '../csharp/CSharpSandbox';
import type { GuiState, GuiWidget } from '../csharp/ImmediateGui';
import { detectPagesInfo, downloadTextFile, workflowYaml } from '../deploy/GitHubPagesDeploy';
import { buildMcpConfig, buildMcpManifest, getAppRouteUrls, getMcpUrl, getRestBaseUrl, getSiteBaseUrl, handleMcpCall, MCP_TOOLS } from '../api/McpBridge';
import { parseVlPackage, runVessieSetup, runVlContent, type LoaderCallbacks, type VlFile } from '../loader';
import { buildIntegrationPrompt } from '../api/PromptMaster';
import interfaceVl from '../Interface.vl?raw';
import { getWebGLInfo } from './systemInfo';

function fmtBytes(n: number): string {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0; let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}

class CliEngineImpl {
  async wasmInfo(): Promise<string[]> {
    if (!wasmSupported()) return ['WASM: indisponível neste navegador'];
    const add = await instantiateWasmAdd();
    return [
      `WASM: suportado · SIMD: ${wasmSupportsSimd() ? 'suportado' : 'não detectado'} · threads: ${typeof SharedArrayBuffer !== 'undefined' ? 'SharedArrayBuffer presente' : 'sem SharedArrayBuffer (crossOriginIsolated necessário)'}`,
      `módulo embutido: add(20, 22) = ${add(20, 22)} (execute wasm bench)`,
    ];
  }

  async wasmBench(n: number): Promise<string[]> {
    const r = await benchmarkWasmAdd(n);
    return [
      `WASM add: ${r.opsPerSec.toLocaleString('pt-BR')} ops/s (${r.ms.toFixed(1)} ms / ${n.toLocaleString()} chamadas)`,
      `checksum: ${r.checksum} · sanidade add(20,22)=${r.check}`,
    ];
  }

  async gpuInfo(): Promise<string[]> {
    const [gpu, gl] = [await getWebGpuInfo(), getWebGLInfo()];
    return [
      `WebGPU: ${gpu.available ? `disponível${gpu.adapterName ? ` (${gpu.adapterName})` : ''}${gpu.isFallbackAdapter ? ' [fallback adapter]' : ''}` : `indisponível — ${gpu.error}`}`,
      gpu.features.length ? `features (${gpu.features.length}): ${gpu.features.slice(0, 14).join(', ')}${gpu.features.length > 14 ? ` (+${gpu.features.length - 14})` : ''}` : 'features: —',
      `WebGL: ${gl.available ? `${gl.version} — ${gl.renderer} (teste de desenho: ${gl.drawnPixels} px)` : `indisponível — ${gl.error}`}`,
    ];
  }

  /** Kernel de compute real na WebGPU: out = a + b com readback e verificação. */
  async gpuKernel(n: number): Promise<string[]> {
    const r = await runVectorAddKernel(n);
    return [
      `WebGPU compute (vector-add): n=${r.n.toLocaleString()} em ${r.ms.toFixed(1)} ms${r.adapterName ? ` — ${r.adapterName}` : ''}`,
      `readback: out[0]=${r.first} out[${r.n - 1}]=${r.last} · verificação: ${r.verified ? 'OK' : 'FALHOU'}`,
    ];
  }

  /** Soma 1..n no JS (referência) para comparar com WASM. */
  sumJs(n: number): { ms: number; sum: number } {
    const t0 = performance.now();
    let s = 0;
    for (let i = 1; i <= n; i++) s += i;
    return { ms: performance.now() - t0, sum: s };
  }

  matrixJs(m: number): { ms: number; checksum: number } {
    const A = Array.from({ length: m }, () => Array.from({ length: m }, () => Math.random() * 2 - 1));
    const B = Array.from({ length: m }, () => Array.from({ length: m }, () => Math.random() * 2 - 1));
    const t0 = performance.now();
    let acc = 0;
    for (let i = 0; i < m; i++) for (let k = 0; k < m; k++) { const aik = A[i][k]; for (let j = 0; j < m; j++) acc += aik * B[k][j]; }
    return { ms: performance.now() - t0, checksum: acc };
  }

  runCSharp(code: string, guiState?: GuiState): { logs: string[]; widgets: GuiWidget[]; vars: Record<string, number> } {
    return runCSharp(code, guiState);
  }

  deployStatus(): string[] {
    const info = detectPagesInfo(window.location);
    return [
      `ambiente: ${info.origin} (${info.isGithubPages ? 'GitHub Pages' : 'local/dev'})`,
      `repositório/base esperados: ${info.repo} → ${info.expectedBase}`,
      'deploy automático: push em main → Actions (.github/workflows/deploy.yml) → GitHub Pages',
    ];
  }

  deployPreflight(): string[] {
    const info = detectPagesInfo(window.location);
    return info.checks.map(c => `${c.ok ? '[ok]' : '[--]'} ${c.label} — ${c.detail}`);
  }

  /* Loader Vessie-Setup + pacotes .VL (HTML/JS/C#/bat) */
  async vessieSetup(pickLocalFolder: () => Promise<{ name: string; files: VlFile[] } | null>, cb: LoaderCallbacks): Promise<string[]> {
    return runVessieSetup({ pickLocalFolder, cb });
  }

  vlInfo(content: string, sourceName: string): string[] {
    const parsed = parseVlPackage(content);
    return [
      `pacote: ${sourceName} (${parsed.files.length} arquivo(s))`,
      ...parsed.files.map(f => `  ${f.path} (${f.content.length} chars)`),
      ...parsed.errors.map(e => `[VL] ${e}`),
    ];
  }

  async vlRun(content: string, sourceName: string, cb: LoaderCallbacks): Promise<string[]> {
    const summary = await runVlContent(content, sourceName, cb);
    return [
      `Carregando pacote ${sourceName}…`,
      `Tipos: HTML ${summary.counts.html} · JS ${summary.counts.js} · C# ${summary.counts.csharp} · bat/cmd ${summary.counts.batch}`,
      ...(summary.html ? [`HTML renderizado abaixo: ${summary.html.title}`] : []),
      ...summary.lines,
    ];
  }

  /** Start-Desktop: equivalente a abrir o pacote embutido Interface.vl. */
  async startDesktop(cb: LoaderCallbacks): Promise<string[]> {
    const lines = await this.vlRun(interfaceVl, 'Interface.vl', cb);
    return ['Start-Desktop → abrindo Interface.vl (HTML+JS+C#+start.bat)', ...lines];
  }

  /** Prompt Master de integração (REST API + MCP) para outro projeto — baixa como .md. */
  apiPrompt(): string[] {
    const md = buildIntegrationPrompt();
    downloadTextFile('PROMPT-MASTER.md', md);
    return [
      `PROMPT-MASTER.md gerado (${md.length} caracteres) e baixado.`,
      `MCP do site: ${getMcpUrl()}`,
      'Cole o conteúdo em outra IA/projeto para integrar pela API REST + MCP.',
    ];
  }

  /* API + MCP pela URL real do site (nunca localhost fixo) */
  siteApiInfo(): string[] {
    return [
      `Site (origem publicada): ${getSiteBaseUrl()}`,
      `MCP endpoint: ${getMcpUrl()}`,
      `REST base: ${getRestBaseUrl()}`,
      ...Object.entries(getAppRouteUrls()).map(([k, v]) => `  ${k}: ${v}`),
      `Ferramentas MCP: ${MCP_TOOLS.map(t => t.name).join(', ')}`,
      'Nota: GitHub Pages é estático — as ferramentas executam no navegador com esta aba aberta (mcp call).',
    ];
  }

  mcpConfigLines(): string[] {
    return JSON.stringify(buildMcpConfig(), null, 2).split('\n');
  }

  mcpManifest(): string[] {
    downloadTextFile('mcp.json', JSON.stringify(buildMcpManifest(), null, 2));
    return [`manifesto MCP baixado como "mcp.json" (url: ${getMcpUrl()})`];
  }

  async mcpCall(tool: string, argsJson: string): Promise<string[]> {
    let args: Record<string, unknown> = {};
    if (argsJson) {
      try { args = JSON.parse(argsJson) as Record<string, unknown>; }
      catch { throw new Error('Argumentos JSON inválidos para mcp call'); }
    }
    const result = await handleMcpCall(tool, args);
    return JSON.stringify(result, null, 2).split('\n');
  }

  deployWorkflow(): string[] {
    const info = detectPagesInfo(window.location);
    downloadTextFile('deploy.yml', workflowYaml(info.repo));
    return [
      `workflow gerado e baixado como "deploy.yml" (repo: ${info.repo})`,
      'para ativar: coloque em .github/workflows/deploy.yml, faça push na main e habilite',
      'Settings → Pages → Source: "GitHub Actions" (uma única vez). Depois é automático.',
      `tamanho do workflow: ${fmtBytes(workflowYaml(info.repo).length)}`,
    ];
  }
}

export const cliEngine = new CliEngineImpl();
