import { useEffect, useMemo, useRef, useState } from 'react';
import { execCommand } from '../../engines/cli/commandRunner';
import { buildConsoleCliContext, filterConsoleLines } from '../../engines/cli/ConsoleBridge';
import { buildSuggestions } from '../../engines/cli/suggest';
import { listDir, loadFs } from '../../engines/cli/virtualFs';
import type { AppPage } from '../../types';

interface Line { kind: 'in' | 'out' | 'err' | 'sys'; text: string }

/** Console estilo DevTools, próprio do app: drawer inferior multi-linha com histórico, sugestões e resize. */
export function DevConsole(props: { open: boolean; onClose(): void; navigate(p: AppPage): void }) {
  const [lines, setLines] = useState<Line[]>([
    { kind: 'sys', text: 'Vessie DevTools Console — digite um comando (os mesmos do terminal #/CLI).' },
    { kind: 'sys', text: 'Enter executa · Shift+Enter quebra linha · ↑↓ histórico · Tab aceita a sugestão · Esc fecha.' },
  ]);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [heightVh, setHeightVh] = useState(46);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const busyRef = useRef(false);

  const visible = useMemo(() => filterConsoleLines(lines, filter), [lines, filter]);
  const errCount = lines.filter(l => l.kind === 'err').length;
  const suggestions = useMemo(() => {
    const firstLine = input.split('\n')[0];
    if (!firstLine.trim()) return [];
    try { return buildSuggestions(firstLine, { history, paths: listDir(loadFs(), '/') }).slice(0, 5); } catch { return []; }
  }, [input, history]);

  useEffect(() => { if (props.open) inputRef.current?.focus(); }, [props.open]);
  useEffect(() => { bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight }); }, [lines, props.open]);

  async function run(raw: string) {
    const cmd = raw.trim();
    if (!cmd || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    setHistory(h => [...h, cmd].slice(-200));
    setHistIdx(-1);
    setLines(prev => [...prev, { kind: 'in', text: `> ${cmd}` }]);
    try {
      const ctx = await buildConsoleCliContext(props.navigate);
      const result = await execCommand(cmd, ctx, [...history, cmd]);
      if (result.clear) setLines([]);
      else if (result.lines.length) {
        setLines(prev => [...prev, ...result.lines.map((l): Line => ({ kind: l.kind === 'sys' ? 'sys' : l.kind, text: l.text }))]);
      }
    } catch (e: any) {
      setLines(prev => [...prev, { kind: 'err', text: `Erro: ${e?.message || String(e)}` }]);
    } finally {
      busyRef.current = false; setBusy(false);
      inputRef.current?.focus();
    }
  }

  function acceptSuggestion(text: string) {
    const parts = input.split('\n');
    parts[0] = text;
    setInput(parts.join('\n'));
    inputRef.current?.focus();
  }

  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Escape') { props.onClose(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.repeat) {
      e.preventDefault();
      void run(input);
      setInput('');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      if (suggestions[0]) acceptSuggestion(suggestions[0].text);
    } else if (e.key === 'ArrowUp' && !input.includes('\n')) {
      e.preventDefault();
      if (!history.length) return;
      const idx = histIdx === -1 ? history.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(idx); setInput(history[idx]);
    } else if (e.key === 'ArrowDown' && !input.includes('\n')) {
      e.preventDefault();
      if (histIdx === -1) return;
      const idx = histIdx + 1;
      if (idx >= history.length) { setHistIdx(-1); setInput(''); }
      else { setHistIdx(idx); setInput(history[idx]); }
    }
  }

  function startResize(e: React.PointerEvent) {
    e.preventDefault();
    const move = (ev: PointerEvent) => {
      const vh = 100 - (ev.clientY / window.innerHeight) * 100;
      setHeightVh(Math.max(22, Math.min(82, vh)));
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  if (!props.open) return null;

  return (
    <section className="dc-root" style={{ height: `${heightVh}dvh` }} aria-label="Console DevTools do Vessie">
      <div className="dc-resize" onPointerDown={startResize} title="Arraste para redimensionar" />
      <header className="dc-head">
        <span className="dc-tab on">Console</span>
        {errCount > 0 && <span className="dc-err-badge" title="Linhas com erro nesta sessão">✕ {errCount}</span>}
        <span className="sp" />
        <input className="dc-filter" placeholder="Filter" value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filtrar saída do console" />
        <button className="dc-btn" onClick={() => setLines([])} title="Limpar console">⊘ Limpar</button>
        <button className="dc-btn" onClick={() => void navigator.clipboard?.writeText(lines.map(l => l.text).join('\n'))} title="Copiar log">Copiar log</button>
        <button className="dc-btn" onClick={() => void run('help')} disabled={busy}>help</button>
        <button className="dc-btn" onClick={props.onClose} aria-label="Fechar console" title="Fechar (Esc)">✕</button>
      </header>
      <div className="dc-body" ref={bodyRef} onClick={() => inputRef.current?.focus()}>
        {visible.map((l, i) => <div key={i} className={`dc-line ${l.kind}`}>{l.text || ' '}</div>)}
        {visible.length === 0 && <div className="dc-line sys">(sem linhas para este filtro)</div>}
      </div>
      {suggestions.length > 0 && (
        <div className="dc-suggests">
          {suggestions.map(s => (
            <button key={s.text} className="dc-suggest" onMouseDown={e => { e.preventDefault(); acceptSuggestion(s.text); }} title={`${s.kind} — Tab também aceita`}>
              <span className="lm-tag">{s.kind}</span>{s.text}
            </button>
          ))}
        </div>
      )}
      <div className="dc-inputrow">
        <span className="dc-prompt">&gt;</span>
        {busy && <span className="lm-muted" style={{ whiteSpace: 'nowrap' }}>executando…</span>}
        <textarea
          ref={inputRef}
          className="dc-input"
          rows={input.includes('\n') ? Math.min(6, input.split('\n').length) : 1}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={onKey}
          placeholder="Digite um comando… (Enter executa · Shift+Enter quebra linha)"
          aria-label="Comando do console"
          autoComplete="off" spellCheck={false}
        />
      </div>
    </section>
  );
}
