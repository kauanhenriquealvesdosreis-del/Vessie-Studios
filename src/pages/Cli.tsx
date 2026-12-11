import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { engineManager } from '../engines/core/EngineManager';
import { execCommand, type CliContext, type McpServer } from '../engines/cli/commandRunner';
import { listDir, loadFs, saveFs, type FsRecord } from '../engines/cli/virtualFs';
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

export function CliPage(props: { onExitRequest?: () => void }) {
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
  const [caps, setCaps] = useState<{ wasm: boolean; webgl: boolean; webgpu: boolean | null; audio: boolean }>({ wasm: false, webgl: false, webgpu: null, audio: false });
  const [guiWidgets, setGuiWidgets] = useState<GuiWidget[]>([]);
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null);
  const [htmlPreview, setHtmlPreview] = useState<{ html: string; title: string } | null>(null);
  const dirInputRef = useRef<HTMLInputElement | null>(null);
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

  function runSandbox(code: string): Promise<string[]> {
    return new Promise(resolve => {
      const worker = new Worker(new URL('../workers/sandbox.worker.ts', import.meta.url), { type: 'module' });
      const timer = setTimeout(() => { worker.terminate(); resolve(['(sandbox: tempo esgotado — 3s)']); }, 3000);
      worker.onmessage = e => {
        clearTimeout(timer);
        worker.terminate();
        resolve(Array.isArray(e.data?.logs) ? e.data.logs : ['(sem saída)']);
      };
      worker.onerror = e => { clearTimeout(timer); worker.terminate(); resolve([`Erro no sandbox: ${e.message}`]); };
      worker.postMessage({ type: 'run', code });
    });
  }

  const ctx: CliContext = {
    getCwd: () => cwdRef.current,
    setCwd: p => { cwdRef.current = p; },
    getFs: () => fsRef.current,
    setFs: fs => { fsRef.current = fs; saveFs(fs); },
    navigate: p => { if (p === 'chat') exitCli(); else app.setPage(p); },
    ai: async prompt => {
      const engine = engineManager.getActive();
      if (!engine?.getStatus().loadedModelId) throw new Error('Nenhum modelo carregado. Use "open model-server" e carregue um modelo.');
      let acc = '';
      const out = await engineManager.generate([{ id: 'cli', role: 'user', content: prompt, createdAt: Date.now() }], { temperature: 0.7, maxTokens: 512, stream: true }, t => { acc += t; });
      return out || acc || '(resposta vazia)';
    },
    runSandbox,
    runCSharp: code => {
      const r = cliEngine.runCSharp(code, { clickedLabel: guiClickedRef.current, vars: { ...guiVarsRef.current } });
      guiVarsRef.current = { ...r.vars };
      return r;
    },
    showGui: (code, widgets) => { lastGuiCodeRef.current = code; setGuiWidgets(widgets); },
    pickLocalFolder: () => new Promise(resolve => {
      folderResolverRef.current = resolve;
      dirInputRef.current?.click();
    }),
    onProgress: (pct, label) => setProgress({ pct, label }),
    showHtmlPreview: (html, title) => setHtmlPreview({ html, title }),
    onTitle: t => { document.title = `${t} — Vessie AI Studio`; },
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

  async function run(raw: string) {
    const cmd = raw.trim();
    if (!cmd || busyRef.current) return; // apenas 1 comando por vez (Enter repetido/tecla segurada não empilha execuções)
    busyRef.current = true;
    setBusyCmd(true);
    try {
      setHistory(h => [...h, cmd].slice(-100));
      setHistIdx(-1);
      setLines(prev => [...prev, { kind: 'in', text: `vessie@web:${cwdRef.current}$ ${cmd}` }]);
      const result = await execCommand(cmd, ctx, [...history, cmd]);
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
      if (e.repeat || busyRef.current) return;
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
    </div>
  );
}
