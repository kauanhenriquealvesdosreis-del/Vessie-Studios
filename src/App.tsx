import { useEffect, useMemo, useState } from 'react';
import { AppProvider, useApp } from './contexts/AppContext';
import { Sidebar } from './components/layout/Sidebar';
import { Topbar } from './components/layout/Topbar';
import { ChatPage } from './pages/Chat';
import { Runtime } from './pages/Runtime';
import { MyModels } from './pages/MyModels';
import { Discover } from './pages/Discover';
import { LmLinkPage } from './pages/LmLink';
import { CliPage } from './pages/Cli';
import { ExitTransition } from './components/layout/ExitTransition';
import { getMcpUrl, handleMcpCall } from './engines/api/McpBridge';
import { installConsoleBridge } from './engines/cli/ConsoleBridge';
import { DevConsole } from './components/console/DevConsole';
import { ErrorBoundary } from './components/ErrorBoundary';
import { engineManager } from './engines/core/EngineManager';
import { downloadManager } from './downloads/DownloadManager';
import { modelManager } from './models/ModelManager';
import { StorageManager } from './storage/StorageManager';
import { formatBytes } from './utils/format';
import './App.css';

function SettingsModal(props: { onClose: () => void }) {
  const app = useApp();
  const s = app.settings;
  const [msg, setMsg] = useState<string | null>(null);

  async function persist() {
    const ok = await StorageManager.persist();
    await app.refreshHardware();
    setMsg(ok ? 'Persistência concedida.' : 'O navegador não concedeu persistência desta vez.');
  }

  return (
    <div className="lm-backdrop" onClick={props.onClose}>
      <div className="lm-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="Configurações">
        <div className="lm-modal-h"><span>Configurações</span>
          <button className="lm-icon-btn" onClick={props.onClose} aria-label="Fechar"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </div>
        <div className="lm-modal-b">
          {msg && <div className="lm-banner ok">{msg}</div>}
          <div className="lm-kv">
            <span className="k">Ferramenta</span><span className="v">Vessie AI Studio</span>
            <span className="k">Runtime</span><span className="v">100% no navegador — sem backend próprio</span>
            <span className="k">Engines</span><span className="v">WebLLM · Transformers.js · Ollama/LM Studio</span>
            <span className="k">Armazenamento</span><span className="v">{formatBytes(app.hardware?.storage.usage || 0)} / {formatBytes(app.hardware?.storage.quota || 0)} {app.hardware?.storage.persisted ? '(persistente)' : ''}</span>
          </div>
          <div className="lm-divider" />
          <div className="lm-row">
            <label className="lm-field" style={{ flex: 1 }}><span className="lm-label">Temperatura padrão</span>
              <input className="lm-input" type="number" step="0.1" min="0" max="2" value={s.defaultTemperature} onChange={e => void app.updateSettings({ defaultTemperature: Number(e.target.value) })} /></label>
            <label className="lm-field" style={{ flex: 1 }}><span className="lm-label">Top P padrão</span>
              <input className="lm-input" type="number" step="0.05" min="0" max="1" value={s.defaultTopP} onChange={e => void app.updateSettings({ defaultTopP: Number(e.target.value) })} /></label>
          </div>
          <div className="lm-row">
            <label className="lm-field" style={{ flex: 1 }}><span className="lm-label">Max tokens padrão</span>
              <input className="lm-input" type="number" step="64" min="64" max="8192" value={s.defaultMaxTokens} onChange={e => void app.updateSettings({ defaultMaxTokens: Number(e.target.value) })} /></label>
            <label className="lm-field" style={{ flex: 1 }}><span className="lm-label">Downloads simultâneos</span>
              <input className="lm-input" type="number" step="1" min="1" max="6" value={s.maxConcurrentDownloads} onChange={e => void app.updateSettings({ maxConcurrentDownloads: Number(e.target.value) })} /></label>
          </div>
          <div className="lm-row" style={{ justifyContent: 'space-between' }}>
            <span><span style={{ display: 'block', fontWeight: 600 }}>Salvar histórico</span><span className="lm-hint">Conversas no IndexedDB local.</span></span>
            <button className={`lm-toggle ${s.persistHistory ? 'on' : ''}`} onClick={() => void app.updateSettings({ persistHistory: !s.persistHistory })} aria-label="Salvar histórico" />
          </div>
          <div className="lm-row">
            <button className="lm-btn" onClick={() => void persist()}>Solicitar persistência</button>
            <button className="lm-btn ghost" onClick={props.onClose}>Fechar</button>
          </div>
          <div className="lm-hint">Telemetria desativada. Serviços externos só são usados quando você busca/baixa modelos (Hugging Face) ou conecta um servidor local.</div>
        </div>
      </div>
    </div>
  );
}

function AppInner() {
  const app = useApp();
  const [collapsed, setCollapsed] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [devConsoleOpen, setDevConsoleOpen] = useState(false);
  const [exitingCli, setExitingCli] = useState(false);
  const [justExited, setJustExited] = useState(false);

  function handleExitCli() {
    if (app.page !== 'cli') { app.setPage('chat'); return; }
    if (exitingCli) return;
    setExitingCli(true);
  }

  function finishExitCli() {
    setExitingCli(false);
    app.setPage('chat');
    setJustExited(true);
    setTimeout(() => setJustExited(false), 700);
  }

  useEffect(() => {
    (window as any).vessie = { engineManager, downloadManager, modelManager, StorageManager, version: '0.2.0', mcp: { url: getMcpUrl(), call: handleMcpCall } };
    installConsoleBridge(p => app.setPage(p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { setNavOpen(false); }, [app.page]);

  // `shutdown` vindo do DevConsole/bridge: se não estiver no CLI, navega p/ lá e redispara (CliPage executa o fechamento).
  useEffect(() => {
    const onShutdownReq = () => {
      if (app.page === 'cli') return;
      app.setPage('cli');
      setTimeout(() => { try { window.dispatchEvent(new CustomEvent('vessie-shutdown-request')); } catch { /* ignore */ } }, 500);
    };
    window.addEventListener('vessie-shutdown-request', onShutdownReq);
    return () => window.removeEventListener('vessie-shutdown-request', onShutdownReq);
  }, [app.page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onResize = () => { if (window.innerWidth > 1024) setNavOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
      if (e.ctrlKey && e.code === 'Backquote') { e.preventDefault(); setDevConsoleOpen(v => !v); }
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('resize', onResize); window.removeEventListener('keydown', onKey); };
  }, []);

  const page = useMemo(() => {
    switch (app.page) {
      case 'chat': return <ChatPage onRequestLoadModel={() => app.setPage('model-server')} />;
      case 'model-server': return <Runtime />;
      case 'library': return <MyModels />;
      case 'lm-link': return <LmLinkPage />;
      case 'model-search': return <Discover />;
      case 'cli': return <CliPage onExitRequest={handleExitCli} onOpenDevConsole={() => setDevConsoleOpen(true)} />;
      default: return <ChatPage onRequestLoadModel={() => app.setPage('model-server')} />;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.page]);

  return (
    <div className={`lm-shell ${collapsed ? 'collapsed' : ''} ${navOpen ? 'nav-open' : ''} ${app.page === 'cli' ? 'cli-full' : ''} ${justExited ? 'just-exited' : ''} ${exitingCli ? 'cli-exiting' : ''}`}>
      <Sidebar
        page={app.page}
        onNavigate={app.setPage}
        collapsed={collapsed}
        onToggleCollapse={() => window.innerWidth <= 1024 ? setNavOpen(false) : setCollapsed(v => !v)}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      {navOpen && <button className="mobile-backdrop" aria-label="Fechar menu" onClick={() => setNavOpen(false)} />}
      <div className="lm-main">
        <Topbar
          onToggleConsole={() => setDevConsoleOpen(v => !v)}
          onMenu={() => setNavOpen(v => !v)}
          onToggleSidebar={() => window.innerWidth <= 1024 ? setNavOpen(v => !v) : setCollapsed(v => !v)}
          onUnload={() => void engineManager.unloadActive()}
          onOpenModelServer={() => app.setPage('model-server')}
          onOpenSearch={() => app.setPage('model-search')}
          onOpenSettings={() => setSettingsOpen(true)}
        />
        <main className="lm-content"><ErrorBoundary label={app.page}>{page}</ErrorBoundary></main>
      </div>
      <DevConsole open={devConsoleOpen} onClose={() => setDevConsoleOpen(false)} navigate={p => app.setPage(p)} />
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      {exitingCli && app.page === 'cli' && <ExitTransition onDone={finishExitCli} />}
    </div>
  );
}

export default function App() {
  return <AppProvider><AppInner /></AppProvider>;
}
