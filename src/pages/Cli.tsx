import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { engineManager } from '../engines/core/EngineManager';
import { execCommand, type CliContext, type McpServer } from '../engines/cli/commandRunner';
import { listDir, loadFs, readFile, saveFs, writeFile, type FsRecord } from '../engines/cli/virtualFs';
import { pcEmulator } from '../engines/emulator/V86Engine';
import { runInSandboxFrame } from '../engines/cli/SandboxFrame';
import { buildSuggestions } from '../engines/cli/suggest';
import { getAudioInfo, getWebGLInfo, getWebGPUInfo, instantiateWasmAdd } from '../engines/cli/systemInfo';
import { getServerRunning, setServerRunning } from '../engines/providers/localProviders';
import { cliEngine } from '../engines/cli/CliEngine';
import { progressBar, type VlFile } from '../engines/loader';
import type { GuiWidget } from '../engines/csharp/ImmediateGui';
import { formatBytes } from '../utils/format';

interface Line { kind: 'in' | 'out' | 'err' | 'sys'; text: string }

function loadMcp(): McpServer[] {
  try { return JSON.parse(localStorage.getItem('vessie-cli-mcp') || '[]'); } catch { return []; }
}

export function CliPage(props: { onExitRequest?: () => void; onOpenDevConsole?: () => void }) {
  const app = useApp();
  const exitCli = () => { if (props.onExitRequest) props.onExitRequest(); else app.setPage('chat'); };
  const [lines, setLines] = useState<Line[]>([
    { kind: 'sys', text: 'Vessie AI Studio — Terminal Web (sandbox)' },
    { kind: 'sys', text: 'WASM · WebGL · WebGPU · WebAudio · REST/MCP · digite "help"' },
    { kind: 'out', text: '' },
  ]);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [sel, setSel] = useState(-1);
  const [busyCmd, setBusyCmd] = useState(false);
  const busyRef = useRef(false);
  const ctxRef = useRef<CliContext | null>(null);
  const [caps, setCaps] = useState<{ wasm: boolean; webgl: boolean; webgpu: boolean | null; audio: boolean }>({ wasm: false, webgl: false, webgpu: null, audio: false });
  const [guiWidgets, setGuiWidgets] = useState<GuiWidget[]>([]);
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null);
  const [htmlPreview, setHtmlPreview] = useState<{ html: string; title: string } | null>(null);
  const [pcOpen, setPcOpen] = useState(false);
  const [pcKeys, setPcKeys] = useState('');
  const pcCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [fsVersion, setFsVersion] = useState(0);
  const [cwdState, setCwdState] = useState('/');
  const [previewRequest, setPreviewRequest] = useState<{ html: string; title: string; nonce: number } | null>(null);
  const [shuttingDown, setShuttingDown] = useState(false);
  const shuttingRef = useRef(false);
  const dirInputRef = useRef<HTMLInputElement | null>(null);
  const binaryInputRef = useRef<HTMLInputElement | null>(null);
  const binaryDirRef = useRef<HTMLInputElement | null>(null);
  const binaryDirResolverRef = useRef<((v: { name: string; files: Array<{ path: string; buffer: ArrayBuffer }> } | null) => void) | null>(null);
  const binaryResolverRef = useRef<((v: { name: string; buffer: ArrayBuffer } | null) => void) | null>(null);
  const lastBinaryRef = useRef<{ name: string; buffer: ArrayBuffer } | null>(null);
  const folderResolverRef = useRef<((v: { name: string; files: VlFile[] } | null) => void) | null>(null);
  const guiVarsRef = useRef<Record<string, number>>({});
  const guiClickedRef = useRef<string | null>(null);
  const lastGuiCodeRef = useRef('');
  const cwdRef = useRef('/');
  const fsRef = useRef<FsRecord>(loadFs());
  const mcpRef = useRef<McpServer[]>(loadMcp());
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    (async () => {
      let wasm = false;
      try { const add = await instantiateWasmAdd(); wasm = add(1, 2) === 3; } catch { /* ignore */ }
      const gl = getWebGLInfo();
      const gpu = await getWebGPUInfo();
      setCaps({ wasm, webgl: gl.available, webgpu: gpu.available, audio: getAudioInfo().supported });
    })();
    inputRef.current?.focus();
  }, []);

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }); }, [lines]);

  useEffect(() => {
    const onCancel = (ref: React.RefObject<((v: never) => void) | null>) => () => {
      const r = ref.current as any;
      if (r) { (ref as any).current = null; r(null); }
    };
    const dirEl = dirInputRef.current; const binEl = binaryInputRef.current; const binDirEl = binaryDirRef.current;
    const h1 = onCancel(folderResolverRef as never); const h2 = onCancel(binaryResolverRef as never); const h3 = onCancel(binaryDirResolverRef as never);
    dirEl?.addEventListener('cancel', h1); binEl?.addEventListener('cancel', h2); binDirEl?.addEventListener('cancel', h3);
    return () => { dirEl?.removeEventListener('cancel', h1); binEl?.removeEventListener('cancel', h2); binDirEl?.removeEventListener('cancel', h3); };
  }, []);

  // shutdown vindo do DevConsole/bridge (console): executa o encerramento completo aqui.
  useEffect(() => {
    const handler = () => { void shutdownDesktop(false); };
    window.addEventListener('vessie-shutdown-request', handler);
    return () => window.removeEventListener('vessie-shutdown-request', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function runNode(code: string, files: Record<string, string>, nodeArgs: string[]): Promise<{ logs: string[]; files: Record<string, string> }> {
    return new Promise(resolve => {
      const worker = new Worker(new URL('../workers/sandbox.worker.ts', import.meta.url), { type: 'module' });
      const timer = setTimeout(() => { worker.terminate(); resolve({ logs: ['(node sandbox: tempo esgotado — 5s)'], files }); }, 5000);
      worker.onmessage = e => {
        clearTimeout(timer);
        worker.terminate();
        resolve({
          logs: Array.isArray(e.data?.logs) ? e.data.logs : ['(sem saída)'],
          files: (e.data?.files && typeof e.data.files === 'object') ? e.data.files : files,
        });
      };
      worker.onerror = e => { clearTimeout(timer); worker.terminate(); resolve({ logs: [`Erro no sandbox Node: ${e.message}`], files }); };
      worker.postMessage({ type: 'run-node', code, files, args: nodeArgs });
    });
  }

  // JS não confiável: iframe sandboxado (origem opaca). Node-compat continua no Worker (ver runNode).
  function runSandbox(code: string): Promise<string[]> {
    return runInSandboxFrame(code);
  }

  function runCSharpLocal(code: string) {
    const r = cliEngine.runCSharp(code, { clickedLabel: guiClickedRef.current, vars: { ...guiVarsRef.current } });
    guiVarsRef.current = { ...r.vars };
    return r;
  }

  async function shutdownDesktop(restart = false) {
    if (shuttingRef.current) return;
    shuttingRef.current = true;
    setShuttingDown(true);
    setGuiWidgets([]);
    setHtmlPreview(null);
    setProgress(null);
    try { await engineManager.unloadActive(); } catch { /* ignore */ }
    void app.log('warning', 'Shutdown: pacotes .VL, batch, PC emulado e engines encerrados', undefined, 'cli');
    await new Promise<void>(r => setTimeout(r, 1400));
    pcEmulator.stop();
    setPcOpen(false);
    setLines([
      { kind: 'sys', text: 'Vessie AI Studio — Terminal Web (sandbox)' },
      { kind: 'sys', text: 'Shutdown concluído: PC emulado, pacotes .VL, processos batch e engines foram encerrados. Sessão do CLI reiniciada.' },
      { kind: 'out', text: '' },
    ]);
    setShuttingDown(false);
    shuttingRef.current = false;
    inputRef.current?.focus();
  }

  function onWriteVirtualFile(path: string, content: string) {
    const full = path.startsWith('/') ? `/saida${path}` : `/saida/${path}`;
    fsRef.current = writeFile(fsRef.current, full, content);
    saveFs(fsRef.current);
    setFsVersion(v => v + 1);
  }

  const ctx: CliContext = {
    getCwd: () => cwdRef.current,
    setCwd: p => { cwdRef.current = p; setCwdState(p); },
    getFs: () => fsRef.current,
    setFs: fs => { fsRef.current = fs; saveFs(fs); setFsVersion(v => v + 1); },
    navigate: p => { if (p === 'chat') exitCli(); else app.setPage(p); },
    ai: async prompt => {
      const engine = engineManager.getActive();
      if (!engine?.getStatus().loadedModelId) throw new Error('Nenhum modelo carregado. Use "open model-server" e carregue um modelo.');
      let acc = '';
      const out = await engineManager.generate([{ id: 'cli', role: 'user', content: prompt, createdAt: Date.now() }], { temperature: 0.7, maxTokens: 512, stream: true }, t => { acc += t; });
      return out || acc || '(resposta vazia)';
    },
    runSandbox: code => runSandbox(code),
    runNode: (code, files, nodeArgs) => runNode(code, files, nodeArgs),
    runCSharp: code => runCSharpLocal(code),
    showGui: (code, widgets) => { lastGuiCodeRef.current = code; setGuiWidgets(widgets); },
    pickLocalFolder: () => new Promise(resolve => {
      folderResolverRef.current = resolve;
      dirInputRef.current?.click();
    }),
    onProgress: (pct, label) => setProgress({ pct, label }),
    showHtmlPreview: (html, title) => setHtmlPreview({ html, title }),
    onTitle: t => { document.title = `${t} — Vessie AI Studio`; },
    shutdownDesktop: () => { void shutdownDesktop(false); },
    openDevConsole: () => props.onOpenDevConsole?.(),
    startPcEmulator: async () => {
      setPcOpen(true);
      await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      const canvas = pcCanvasRef.current;
      if (!canvas) return ['pc: tela indisponível (canvas não montado)'];
      const disk = await new Promise<{ name: string; buffer: ArrayBuffer } | null>(res => { binaryResolverRef.current = res; binaryInputRef.current?.click(); });
      try {
        await pcEmulator.start({ canvas, memoryMB: 64, diskImage: disk?.buffer, diskIsCd: !!disk && /\.iso$/i.test(disk.name), onProgress: (pct, label) => setProgress({ pct, label }) });
        return [`pc: ligado${disk ? ` com ${disk.name}` : ' sem imagem de disco (BIOS sem boot — escolha um .img/.iso)'}`];
      } catch (e: any) { setPcOpen(false); return [`pc: falha ao ligar — ${e?.message || String(e)}`]; }
    },
    stopPcEmulator: () => { pcEmulator.stop(); setPcOpen(false); },
    pickBinaryFolder: () => new Promise(resolve => { binaryDirResolverRef.current = resolve; binaryDirRef.current?.click(); }),
    writeVirtualFile: (path, content) => { fsRef.current = writeFile(fsRef.current, path.startsWith('/') ? path : `/${path}`, content); saveFs(fsRef.current); setFsVersion(v => v + 1); },
    pickBinaryFile: () => new Promise(resolve => {
      binaryResolverRef.current = resolve;
      binaryInputRef.current?.click();
    }),
    setLastBinary: b => { lastBinaryRef.current = b; },
    getLastBinary: () => lastBinaryRef.current,
    models: app.models,
    downloadsActive: app.downloads.filter(d => d.status === 'downloading' || d.status === 'queued').length,
    conversationsCount: app.conversations.length,
    storage: { usage: app.hardware?.storage.usage || 0, quota: app.hardware?.storage.quota || 0 },
    serverRunning: getServerRunning(),
    setServerRunning: v => setServerRunning(v),
    getMcpServers: () => mcpRef.current,
    setMcpServers: list => { mcpRef.current = list; try { localStorage.setItem('vessie-cli-mcp', JSON.stringify(list)); } catch { /* ignore */ } },
    engineStatus: () => {
      const s = engineManager.getStatuses().find(x => x.loadedModelId);
      return s ? `${s.name} — ${s.loadedModelId}` : 'nenhum modelo carregado';
    },
  };
  ctxRef.current = ctx;

  async function run(raw: string) {
    const cmd = raw.trim();
    if (!cmd) return;
    if (busyRef.current) {
      // Apenas 1 comando por vez — mas shutdown SEMPRE fura a fila (encerra tudo).
      if (cmd.toLowerCase().startsWith('shutdown')) {
        busyRef.current = false;
        setBusyCmd(false);
      } else {
        setLines(prev => [...prev, { kind: 'sys', text: `⏳ ocupado: "${cmd}" ignorado (1 comando por vez) — digite shutdown p/ forçar o encerramento.` }]);
        return;
      }
    }
    busyRef.current = true;
    setBusyCmd(true);
    try {
      setHistory(h => [...h, cmd].slice(-100));
      setHistIdx(-1);
      setLines(prev => [...prev, { kind: 'in', text: `vessie@web:${cwdRef.current}$ ${cmd}` }]);
      const activeCtx = ctxRef.current;
      if (!activeCtx) return;
      const result = await execCommand(cmd, activeCtx, [...history, cmd]);
      if (result.clear) { setLines([]); return; }
      if (result.lines.length) setLines(prev => [...prev, ...result.lines.map((text): Line => ({ kind: 'out', text }))]);
    } finally {
      busyRef.current = false;
      setBusyCmd(false);
      setTimeout(() => setProgress(p => (p && p.pct >= 100 ? null : p)), 800);
      inputRef.current?.focus();
    }
  }

  function rerunGui() {
    const code = lastGuiCodeRef.current;
    if (!code) return;
    const r = cliEngine.runCSharp(code, { clickedLabel: guiClickedRef.current, vars: { ...guiVarsRef.current } });
    guiVarsRef.current = { ...r.vars };
    setGuiWidgets(r.widgets);
    if (r.logs.length) setLines(prev => [...prev, ...r.logs.map((text): Line => ({ kind: 'out', text }))]);
  }

  function onGuiButton(label: string) {
    guiClickedRef.current = label;
    setLines(prev => [...prev, { kind: 'sys', text: `[ImGui] Button "${label}" clicado → reexecutando código (retorno true)` }]);
    rerunGui();
    guiClickedRef.current = null;
  }

  function onGuiSlider(varName: string, value: number) {
    guiVarsRef.current[varName] = value;
    rerunGui();
  }

  async function onBinaryChange(files: FileList | null) {
    const resolve = binaryResolverRef.current;
    binaryResolverRef.current = null;
    if (!resolve) return;
    const f = files?.[0];
    if (!f) { resolve(null); return; }
    try { resolve({ name: f.name, buffer: await f.arrayBuffer() }); }
    catch { resolve(null); }
    if (binaryInputRef.current) binaryInputRef.current.value = '';
  }

  async function onBinaryDirChange(files: FileList | null) {
    const resolve = binaryDirResolverRef.current;
    binaryDirResolverRef.current = null;
    if (!resolve) return;
    if (!files?.length) { resolve(null); return; }
    const out: Array<{ path: string; buffer: ArrayBuffer }> = [];
    let total = 0;
    for (const f of Array.from(files)) {
      if (f.size > 256 * 1024 * 1024 || total + f.size > 1024 * 1024 * 1024) continue;
      total += f.size;
      out.push({ path: (f as any).webkitRelativePath || f.name, buffer: await f.arrayBuffer() });
    }
    const first = out[0]?.path || '';
    resolve({ name: first.includes('/') ? first.split('/')[0] : 'pasta', files: out });
    if (binaryDirRef.current) binaryDirRef.current.value = '';
  }

  async function onDirChange(files: FileList | null) {
    const resolve = folderResolverRef.current;
    folderResolverRef.current = null;
    if (!resolve) return;
    if (!files?.length) { resolve(null); return; }
    const out: VlFile[] = [];
    for (const f of Array.from(files)) {
      if (f.size > 512 * 1024) continue;
      try {
        const content = await f.text();
        out.push({ path: (f as any).webkitRelativePath || f.name, content });
      } catch { /* arquivo binário ignorado */ }
    }
    const firstPath = out[0]?.path || '';
    resolve({ name: firstPath.includes('/') ? firstPath.split('/')[0] : 'pasta local', files: out });
    if (dirInputRef.current) dirInputRef.current.value = '';
  }

  function downloadLog() {
    const text = lines.map(l => l.text).join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'vessie-terminal.log'; a.click();
    URL.revokeObjectURL(url);
  }

  const suggestions = useMemo(
    () => buildSuggestions(input, { history, paths: listDir(fsRef.current, cwdRef.current) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [input, history, lines.length],
  );

  const activeSuggestion = suggestions[sel >= 0 ? sel : 0];
  const ghostSuffix = suggestOpen && activeSuggestion?.text.startsWith(input) ? activeSuggestion.text.slice(input.length) : '';

  function acceptSuggestion(idx: number) {
    const s = suggestions[idx];
    if (!s) return;
    setInput(s.text);
    setSel(-1);
    setSuggestOpen(true);
    inputRef.current?.focus();
  }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') { exitCli(); return; }
    if (e.key === 'Enter') {
      if (e.repeat) return;
      if (sel >= 0 && suggestions[sel]) { acceptSuggestion(sel); return; }
      void run(input); setInput(''); setselReset();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (suggestions.length && suggestOpen) setSel(s => (s + 1) % suggestions.length);
      else {
        if (histIdx === -1) return;
        const idx = histIdx + 1;
        if (idx >= history.length) { setHistIdx(-1); setInput(''); }
        else { setHistIdx(idx); setInput(history[idx]); }
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (suggestions.length && suggestOpen) setSel(s => (s <= 0 ? suggestions.length - 1 : s - 1));
      else {
        if (!history.length) return;
        const idx = histIdx === -1 ? history.length - 1 : Math.max(0, histIdx - 1);
        setHistIdx(idx); setInput(history[idx]);
      }
    } else if (e.key === 'Tab' || (e.key === 'ArrowRight' && inputRef.current && inputRef.current.selectionStart === input.length)) {
      e.preventDefault();
      acceptSuggestion(sel >= 0 ? sel : 0);
    }
  }

  function setselReset() { setSel(-1); }

  const capPill = (label: string, ok: boolean | null) => (
    <span className="lm-tag"><span className={`lm-dot ${ok ? 'ok' : ok === false ? 'off' : ''}`} />{label}: {ok === null ? '…' : ok ? 'ON' : 'OFF'}</span>
  );

  return (
    <div className="lm-cli-full">
      <>

      <div className="lm-terminal" onClick={() => inputRef.current?.focus()}>
        <div className="lm-term-head">
          <span className="lm-term-dots"><i /><i /><i /></span>
          <span>vessie@web — sandbox</span>
          <span className="lm-row" style={{ gap: 4, flexWrap: 'nowrap' }}>
            {capPill('WASM', caps.wasm)}
            {capPill('WebGL', caps.webgl)}
            {capPill('WebGPU', caps.webgpu)}
            {capPill('Áudio', caps.audio)}
          </span>
          <span className="sp" />
          <button className="lm-btn sm ghost" onClick={() => setLines([])}>Limpar</button>
          <button className="lm-btn sm ghost" onClick={() => void navigator.clipboard?.writeText(lines.map(l => l.text).join('\n'))}>Copiar</button>
          <button className="lm-btn sm ghost" onClick={downloadLog}>Baixar log</button>
          <button className="lm-btn sm primary" onClick={e => { e.stopPropagation(); exitCli(); }} title="Sair para o Chat (comando: exit)">✕ exit</button>
        </div>
        <div className="lm-term-body" ref={scrollRef}>
          {lines.map((l, i) => (
            <div key={i} className={`lm-term-line ${l.kind}`}>{l.text || ' '}</div>
          ))}
          {progress && (
            <div className="lm-setup-bar">
              <span>Carregando {progressBar(progress.pct)}</span>
              <span className="lm-muted">{progress.label}</span>
              <div className="lm-progress" style={{ flex: 1, minWidth: 120 }}><span style={{ width: `${progress.pct}%` }} /></div>
            </div>
          )}
          <input
            ref={el => { if (el) { (el as any).webkitdirectory = true; dirInputRef.current = el; } }}
            type="file" multiple hidden aria-hidden="true" tabIndex={-1}
            onChange={e => void onDirChange(e.target.files)}
          />
          <input
            ref={binaryInputRef}
            type="file" accept=".exe,.dll,.sys,.com,.elf,.so,.dylib,.bin,application/octet-stream" hidden aria-hidden="true" tabIndex={-1}
            onChange={e => void onBinaryChange(e.target.files)}
          />
          <input
            ref={el => { if (el) { (el as any).webkitdirectory = true; binaryDirRef.current = el; } }}
            type="file" multiple hidden aria-hidden="true" tabIndex={-1}
            onChange={e => void onBinaryDirChange(e.target.files)}
          />
          <div className="lm-term-inputrow">
            <span className="lm-term-prompt">vessie@web:{cwdRef.current}$</span>
            {busyCmd && <span className="lm-muted" style={{ whiteSpace: 'nowrap' }}>executando…</span>}
            <div className="lm-term-inputwrap">
              <span className="lm-ghost-overlay" aria-hidden="true">
                <span className="lm-ghost-prefix">{input}</span>
                <span className="lm-ghost-suffix">{ghostSuffix}</span>
              </span>
              <input ref={inputRef} className="lm-term-input" value={input}
                onChange={e => { setInput(e.target.value); setSel(-1); setSuggestOpen(true); }}
                onFocus={() => setSuggestOpen(true)}
                onKeyDown={onKey}
                placeholder="digite um comando…"
                aria-label="Comando do terminal" autoComplete="off" spellCheck={false} />
            </div>
          </div>
        </div>
        <div className="lm-term-foot">
          <span>exit → Chat · Esc sai · ↓↑ previsão · Tab/→ aceita · csharp/gui rodam C# real (subconjunto) · storage {formatBytes(app.hardware?.storage.usage || 0)}/{formatBytes(app.hardware?.storage.quota || 0)}</span>
        </div>
      </div>
      {htmlPreview && (
        <div className="lm-gui-panel">
          <div className="lm-gui-head">
            <strong>{htmlPreview.title}</strong>
            <span className="lm-muted">HTML renderizado (iframe isolado, sem acesso à página)</span>
            <span className="sp" />
            <button className="lm-btn sm ghost" onClick={() => setHtmlPreview(null)}>Fechar</button>
          </div>
          <iframe title={htmlPreview.title} sandbox="allow-scripts allow-modals" srcDoc={htmlPreview.html} style={{ width: '100%', height: 320, border: 0, background: '#111', display: 'block' }} />
        </div>
      )}
      {guiWidgets.length > 0 && (
        <div className="lm-gui-panel">
          <div className="lm-gui-head">
            <strong>ImGui — GUI imediata</strong>
            <span className="lm-muted">renderizada da última execução C# · interagir reexecuta o código</span>
            <span className="sp" />
            <button className="lm-btn sm ghost" onClick={() => setGuiWidgets([])}>Fechar</button>
          </div>
          <div className="lm-gui-body">
            {guiWidgets.map((w, i) => w.type === 'text'
              ? <div key={i} className="lm-gui-text">{w.label}</div>
              : w.type === 'button'
                ? <button key={i} className="lm-btn sm" onClick={() => onGuiButton(w.label)}>{w.label}</button>
                : (
                  <label key={i} className="lm-gui-slider">
                    <span>{w.label}: <strong>{w.value}</strong></span>
                    <input type="range" min={w.min} max={w.max} step={0.1} value={w.value} onChange={e => onGuiSlider(w.varName, Number(e.target.value))} />
                  </label>
                ))}
          </div>
        </div>
      )}
      </>
      {pcOpen && (
        <div className="lm-gui-panel">
          <div className="lm-gui-head">
            <strong>PC (v86) — emulador x86/WASM</strong>
            <span className="lm-muted">{pcEmulator.status}</span>
            <span className="sp" />
            <button className="lm-btn sm danger" onClick={() => { pcEmulator.stop(); setPcOpen(false); }}>Desligar PC</button>
          </div>
          <div style={{ background: '#000', display: 'flex', justifyContent: 'center' }}>
            <canvas ref={pcCanvasRef} width={720} height={400} tabIndex={0} aria-label="Tela do PC emulado" style={{ width: '100%', maxWidth: 720, height: 'auto', display: 'block', outline: 'none' }} />
          </div>
          <div className="lm-row" style={{ padding: '10px 14px' }}>
            <input className="lm-input" style={{ flex: 1, minWidth: 160 }} value={pcKeys} onChange={e => setPcKeys(e.target.value)} placeholder="Texto p/ o teclado virtual…" aria-label="Texto para o teclado virtual"
              onKeyDown={e => { if (e.key === 'Enter') { pcEmulator.sendText(pcKeys); setPcKeys(''); } }} />
            <button className="lm-btn sm" onClick={() => { pcEmulator.sendText(pcKeys); setPcKeys(''); }}>Enviar teclas</button>
            <button className="lm-btn sm" onClick={() => pcEmulator.sendEnter()}>Enter ↵</button>
          </div>
        </div>
      )}
      {shuttingDown && (
        <div className="sd-overlay" role="status" aria-label="Desligando">
          <span className="lm-spin" style={{ width: 34, height: 34 }} />
          <div className="sd-title">Desligando…</div>
          <div className="lm-muted">fechando pacotes .VL, comandos batch e engines secundários</div>
        </div>
      )}
    </div>
  );
}
