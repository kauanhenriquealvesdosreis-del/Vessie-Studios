/* Loader/Setup da engine: barra de progresso, pasta local, pacotes .VL
   (HTML + JS + C# + .bat/.cmd embutidos) renderizados/executados de verdade. */

import { kindOfPath, parseVlPackage, type VlFile, type VlKind } from './VlPackage';
import { parseBatchTitle, runBatch } from './BatchRunner';
import type { GuiWidget } from '../csharp/ImmediateGui';

export interface LoaderCallbacks {
  onProgress?: (pct: number, label: string) => void;
  runJs?: (code: string) => Promise<string[]>;
  runCSharp?: (code: string) => { logs: string[]; widgets: GuiWidget[] };
  showGui?: (code: string, widgets: GuiWidget[]) => void;
  showHtml?: (html: string, title: string) => void;
  onTitle?: (title: string) => void;
  /** Sincroniza a pasta escolhida para um destino (ex.: workspace git) — uso obrigatório de pastas. */
  onFolderFiles?: (name: string, files: VlFile[]) => Promise<string[]>;
  signal?: AbortSignal;
}

export function progressBar(pct: number, width = 26): string {
  const filled = Math.round((Math.max(0, Math.min(100, pct)) / 100) * width);
  return `[${'█'.repeat(filled)}${'░'.repeat(width - filled)}] ${Math.round(pct)}%`;
}

export interface LoadedSummary {
  lines: string[];
  html?: { html: string; title: string };
  counts: Record<VlKind, number>;
}

function countKinds(files: VlFile[]): Record<VlKind, number> {
  const counts: Record<VlKind, number> = { html: 0, js: 0, csharp: 0, batch: 0, vl: 0, text: 0, other: 0 };
  for (const f of files) counts[kindOfPath(f.path)]++;
  return counts;
}

/** Expande pacotes .VL aninhados recursivamente (profundidade ≤3, sem ciclos, tetos de arquivos/tamanho). */
export function expandVlFiles(files: VlFile[]): { files: VlFile[]; notes: string[] } {
  const notes: string[] = [];
  const out: VlFile[] = [];
  const seenContents = new Set<string>();
  let totalChars = 0;
  const MAX_FILES = 500;
  const MAX_TOTAL_CHARS = 20 * 1024 * 1024;

  const visit = (list: VlFile[], depth: number) => {
    for (const f of list) {
      if (out.length >= MAX_FILES) { notes.push('[VL] limite de 500 arquivos atingido; restante ignorado.'); return; }
      if (kindOfPath(f.path) === 'vl') {
        if (depth >= 3) { notes.push(`[VL] ${f.path}: profundidade máxima (3) — pacote aninhado não expandido.`); continue; }
        const fingerprint = `${f.content.length}:${f.content.slice(0, 64)}`;
        if (seenContents.has(fingerprint)) { notes.push(`[VL] ${f.path}: ciclo de pacote detectado — expansão interrompida.`); continue; }
        seenContents.add(fingerprint);
        const parsed = parseVlPackage(f.content);
        notes.push(...parsed.errors.map(e => `[VL] ${f.path}: ${e}`));
        visit(parsed.files, depth + 1);
      } else {
        totalChars += f.content.length;
        if (totalChars > MAX_TOTAL_CHARS) { notes.push(`[VL] ${f.path}: limite total de ~20MB do pacote excedido — ignorado.`); continue; }
        out.push(f);
      }
    }
  };
  visit(files, 0);
  return { files: out, notes };
}

/** Executa/renderiza o conjunto: C# (ImGui), JS (sandbox), .bat (subconjunto) e HTML (iframe isolado). */
export async function processLoadedFiles(rawFiles: VlFile[], cb: LoaderCallbacks = {}): Promise<LoadedSummary> {
  const { files, notes } = expandVlFiles(rawFiles);
  const lines: string[] = [...notes];
  const counts = countKinds(files);
  const total = Math.max(1, files.length);
  let done = 0;
  const tick = (label: string) => { done++; cb.onProgress?.(Math.round((done / total) * 100), label); };

  let html: LoadedSummary['html'];

  for (const f of files) {
    if (cb.signal?.aborted) { lines.push('[loader] cancelado (shutdown)'); break; }
    const kind = kindOfPath(f.path);
    cb.onProgress?.(Math.round((done / total) * 100), `processando ${f.path}`);
    try {
      if (kind === 'csharp' && cb.runCSharp) {
        const r = cb.runCSharp(f.content);
        lines.push(`[C#] ${f.path}:`, ...(r.logs.length ? r.logs : ['(sem saída)']));
        if (r.widgets.length && cb.showGui) cb.showGui(f.content, r.widgets);
      } else if (kind === 'js' && cb.runJs) {
        const logs = await cb.runJs(f.content);
        lines.push(`[JS] ${f.path}:`, ...(logs.length ? logs : ['(sem saída)']));
      } else if (kind === 'batch') {
        const batchTitle = parseBatchTitle(f.content);
        if (batchTitle) cb.onTitle?.(batchTitle);
        lines.push(`[batch] ${f.path}:`, ...runBatch(f.content, files));
      } else if (kind === 'html' && !html) {
        html = { html: f.content, title: f.path };
      }
    } catch (e: any) {
      lines.push(`[erro] ${f.path}: ${e?.message || String(e)}`);
    }
    tick(f.path);
  }

  if (html) cb.showHtml?.(html.html, html.title);
  return { lines, html, counts };
}

/** Fluxo do comando Vessie-Setup: barra de progresso + pasta local escolhida pelo usuário. */
export async function runVessieSetup(opts: {
  pickLocalFolder: () => Promise<{ name: string; files: VlFile[] } | null>;
  cb?: LoaderCallbacks;
}): Promise<string[]> {
  const cb = opts.cb || {};
  const progress = (pct: number, label: string) => cb.onProgress?.(pct, label);

  progress(0, 'inicializando o loader…');
  progress(8, 'verificando ambiente (WASM/WebGPU/Workers)…');
  const picked = await opts.pickLocalFolder();
  if (!picked) {
    progress(100, 'cancelado');
    return ['Vessie-Setup cancelado — nenhuma pasta selecionada. Barra: ' + progressBar(100)];
  }

  progress(18, `pasta selecionada: ${picked.name} (${picked.files.length} arquivo(s))`);
  let syncLines: string[] = [];
  if (cb.onFolderFiles) {
    progress(24, `sincronizando pasta → workspace git (${picked.name})…`);
    try { syncLines = await cb.onFolderFiles(picked.name, picked.files); } catch (e: any) { syncLines = [`[git sync] erro: ${e?.message || String(e)}`]; }
  }
  const summary = await processLoadedFiles(picked.files, {
    ...cb,
    onProgress: (pct, label) => progress(18 + Math.round(pct * 0.72), label),
  });

  progress(96, 'finalizando renderização…');
  progress(100, 'concluído');
  const rendered = summary.html ? `HTML renderizado: ${summary.html.title}` : 'nenhum HTML para renderizar';
  return [
    `Carregando ${progressBar(100)} — concluído`,
    `Pasta/pacote: ${picked.name} · arquivos: ${summary.lines.length ? '' : ''}${picked.files.length}`,
    `Tipos: HTML ${summary.counts.html} · JS ${summary.counts.js} · C# ${summary.counts.csharp} · bat/cmd ${summary.counts.batch} · VL ${summary.counts.vl} · outros ${summary.counts.other}`,
    rendered,
    ...syncLines,
    ...summary.lines,
  ];
}

/** Carrega um .VL (ou arquivo único) já lido (ex.: do FS virtual via `vl open`). */
export async function runVlContent(content: string, sourceName: string, cb: LoaderCallbacks = {}): Promise<LoadedSummary> {
  const parsed = parseVlPackage(content);
  cb.onProgress?.(10, `abrindo ${sourceName}…`);
  const summary = await processLoadedFiles([{ path: sourceName, content }], cb);
  cb.onProgress?.(100, 'concluído');
  return {
    ...summary,
    lines: [...parsed.errors.map(e => `[VL] ${e}`), ...summary.lines],
  };
}
