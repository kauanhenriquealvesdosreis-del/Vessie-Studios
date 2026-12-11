import { useState } from 'react';
import { createPortal } from 'react-dom';
import { engineManager } from '../../engines/core/EngineManager';
import { useEngineStatuses } from '../../engines/core/useEngineStatuses';
import { displayModelName } from '../../engines/providers/localProviders';
import { useApp } from '../../contexts/AppContext';
import { ProviderCatalog } from '../ProviderCatalog';
import { formatBytes } from '../../utils/format';
import type { InstalledModel } from '../../types';

export function Topbar(props: { onMenu: () => void; onToggleSidebar: () => void; onToggleConsole?: () => void; onUnload: () => void; onOpenModelServer: () => void; onOpenSearch: () => void; onOpenSettings: () => void }) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const statuses = useEngineStatuses();
  const active = statuses.find(s => s.loadedModelId);
  const label = active?.loadedModelId ? displayModelName(active.loadedModelId) : 'Carregar modelo';

  async function loadInstalled(m: InstalledModel) {
    setBusyId(m.id); setError(null);
    try {
      if (m.format === 'onnx' || m.format === 'safetensors') {
        await engineManager.loadModel('transformers', m.id);
        setOpen(false);
      } else {
        // GGUF/outros: carregamento completo fica no Model Server (provedor local etc.)
        app.setPendingLoadModelId(m.id);
        setOpen(false);
        app.setPage('model-server');
      }
    } catch (e: any) { setError(e?.message || String(e)); }
    finally { setBusyId(null); }
  }

  const menu = open && createPortal((
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 290 }} onClick={() => setOpen(false)} />
      <div className="lm-load-menu" role="menu" aria-label="Carregar modelo">
        <div className="lm-row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 13 }}>Carregar modelo</strong>
          <button className="lm-icon-btn" onClick={() => setOpen(false)} aria-label="Fechar menu">×</button>
        </div>
        {active && (
          <div className="lm-row">
            <span className="lm-muted">Atual:</span>
            <strong style={{ fontSize: 12.5 }}>{displayModelName(active.loadedModelId)}</strong>
            <span className="lm-tag">{active.name}</span>
            <button className="lm-btn sm ghost" onClick={() => { props.onUnload(); setOpen(false); }}>Ejetar</button>
          </div>
        )}
        {error && <div className="lm-banner err">{error}</div>}

        <div>
          <div className="lm-label" style={{ marginBottom: 4 }}>Meus modelos instalados</div>
          <div className="lm-list" style={{ maxHeight: 190, overflow: 'auto' }}>
            {app.models.map(m => (
              <button key={m.id} className="lm-list-item" style={{ textAlign: 'left', width: '100%' }} disabled={busyId !== null} onClick={() => void loadInstalled(m)}>
                <span className="lm-grow" style={{ minWidth: 0 }}>
                  <span style={{ fontWeight: 600, display: 'block' }}>{m.name}</span>
                  <span className="lm-muted">{m.format} · {formatBytes(m.totalSize || 0)}</span>
                </span>
                <span className="lm-tag">{busyId === m.id ? '…' : 'Carregar'}</span>
              </button>
            ))}
            {app.models.length === 0 && <div className="lm-muted" style={{ padding: '4px 2px' }}>Nenhum modelo na Library ainda.</div>}
          </div>
        </div>

        <div className="lm-divider" />
        <ProviderCatalog onLoaded={() => setOpen(false)} />

        <div className="lm-divider" />
        <div className="lm-row">
          <button className="lm-btn sm primary" onClick={() => { setOpen(false); props.onOpenModelServer(); }}>Abrir Model Server</button>
          <button className="lm-btn sm ghost" onClick={() => { setOpen(false); props.onOpenSearch(); }}>Buscar modelo</button>
        </div>
        <span className="lm-hint">O carregamento usa os engines do Model Server (WebLLM, Transformers.js e provedor local).</span>
      </div>
    </>
  ), document.body);

  return (
    <header className="lm-tabbar">
      <button className="lm-icon-btn lm-menu-btn" onClick={props.onMenu} aria-label="Abrir menu">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
      </button>
      <button className="lm-icon-btn" onClick={props.onToggleConsole} aria-label="Abrir console DevTools do app" title="Console DevTools (Ctrl+`)">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3.5 3L7 15M13 15.5h4"/></svg>
      </button>
      <button className="lm-icon-btn" onClick={props.onOpenSettings} aria-label="Configurações do modelo" title="Configurações">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2"/></svg>
      </button>

      <div className="sp" />
      <button className="lm-model-tab" onClick={() => setOpen(v => !v)} title={active?.loadedModelId || 'Carregar modelo'} aria-haspopup="menu" aria-expanded={open}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M19.1 4.9l-2.8 2.8M7.7 16.3l-2.8 2.8"/></svg>
        <span className="name">{label}</span>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      {active && (
        <button className="lm-tab-x" onClick={props.onUnload} aria-label="Descarregar modelo" title="Descarregar modelo">×</button>
      )}
      <div className="sp" />

      <button className="lm-icon-btn" onClick={props.onOpenSearch} aria-label="Buscar modelo" title="Model Search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 19h16"/></svg>
      </button>
      <button className="lm-icon-btn" onClick={props.onToggleSidebar} aria-label="Alternar painel" title="Alternar painel">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/></svg>
      </button>
      {menu}
    </header>
  );
}
