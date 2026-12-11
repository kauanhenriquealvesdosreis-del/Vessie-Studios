import { useEffect, useMemo, useState } from 'react';
import { engineManager } from '../../engines/core/EngineManager';
import type { AppPage } from '../../types';
import { useApp } from '../../contexts/AppContext';
import { chatManager, isStartedConversation } from '../../chat/ChatManager';
import { formatBytes } from '../../utils/format';

const Icon = ({ d }: { d: React.ReactNode }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
const icons: Record<AppPage, React.ReactNode> = {
  chat: <><path d="M12 3v3M12 18v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M3 12h3M18 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/><circle cx="12" cy="12" r="3.2"/></>,
  'model-server': <><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/></>,
  library: <><path d="M4 4v16M8 4v16M12 4l7 2-4 14-7-2"/></>,
  'lm-link': <><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></>,
  'model-search': <><circle cx="10.5" cy="10.5" r="6"/><path d="m15.5 15.5 4.5 4.5"/><path d="M10.5 8v2.5l1.8 1.8"/></>,
  cli: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/></>,
};
const items: Array<{ id: AppPage; label: string }> = [
  { id: 'chat', label: 'Chat' },
  { id: 'model-server', label: 'Model Server' },
  { id: 'library', label: 'Library' },
  { id: 'lm-link', label: 'LM Link' },
  { id: 'model-search', label: 'Model Search' },
  { id: 'cli', label: 'CLI' },
];

export const DOC_ITEMS: Array<{ id: string; label: string; method?: string; section?: string }> = [
  { id: 'overview', label: 'Overview', section: 'REST API' },
  { id: 'quickstart', label: 'Quickstart', section: 'REST API' },
  { id: 'stateful', label: 'Stateful Chats' },
  { id: 'streaming', label: 'Streaming events' },
  { id: 'chat', label: 'Chat with a model', method: 'POST' },
  { id: 'list-models', label: 'List your models', method: 'GET' },
  { id: 'load', label: 'Load a model', method: 'POST' },
  { id: 'download', label: 'Download a model', method: 'POST' },
  { id: 'unload', label: 'Unload a model', method: 'POST' },
  { id: 'download-status', label: 'Get download status', method: 'GET' },
  { id: 'v0', label: 'REST API v0', section: 'OpenAI Compatibility' },
  { id: 'oa-overview', label: 'Overview', section: 'OpenAI Compatibility' },
  { id: 'completions', label: 'Chat Completions', method: 'POST' },
  { id: 'completions-legacy', label: 'Completions (Legacy)', method: 'POST' },
  { id: 'decisions', label: 'Decisions', method: 'POST' },
  { id: 'embeddings', label: 'Embeddings', method: 'POST' },
  { id: 'list-models-oa', label: 'List Models', method: 'GET' },
  { id: 'responses', label: 'Responses', method: 'POST' },
  { id: 'structured', label: 'Structured Output' },
  { id: 'tools', label: 'Tools and Function Calling' },
  { id: 'anthropic-overview', label: 'Overview', section: 'Anthropic Compatibility' },
  { id: 'messages', label: 'Messages', method: 'POST' },
  { id: 'jev-overview', label: 'Overview', section: 'JEV Compatibility' },
  { id: 'jev-decisions', label: 'Decisions (System One)', method: 'POST' },
];

function loadFolders(): string[] {
  try { return JSON.parse(localStorage.getItem('vessie-folders') || '[]'); } catch { return []; }
}

export function Sidebar(props: { page: AppPage; onNavigate: (p: AppPage) => void; collapsed: boolean; onToggleCollapse: () => void; onOpenSettings: () => void }) {
  const app = useApp();
  const [search, setSearch] = useState('');
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [folders, setFolders] = useState<string[]>(loadFolders);
  const [docId, setDocId] = useState<string | null>(null);

  function openDoc(id: string | null) {
    setDocId(id);
    try { window.dispatchEvent(new CustomEvent('vessie-open-docs', { detail: id })); } catch { /* ignore */ }
  }

  const convFolders = useMemo(() => [...new Set(app.conversations.map(c => c.folder).filter(Boolean) as string[])], [app.conversations]);
  const allFolders = useMemo(() => [...new Set([...folders, ...convFolders])], [folders, convFolders]);

  const visible = app.conversations.filter(c => {
    if (!isStartedConversation(c)) return false;
    if (folderFilter && c.folder !== folderFilter) return false;
    if (search && !c.title.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  async function newChat() {
    const draft = app.conversations.find(c => !isStartedConversation(c) && (folderFilter ? c.folder === folderFilter : true));
    if (draft) {
      app.setActiveConversationId(draft.id);
      props.onNavigate('chat');
      return;
    }
    const c = await chatManager.create({
      folder: folderFilter || undefined,
      systemPrompt: 'Você é um assistente útil, claro e objetivo.',
      settings: { temperature: app.settings.defaultTemperature, topP: app.settings.defaultTopP, maxTokens: app.settings.defaultMaxTokens, stream: true },
    });
    app.setActiveConversationId(c.id);
    props.onNavigate('chat');
  }

  function newFolder() {
    const name = window.prompt('Nome da nova pasta:')?.trim();
    if (!name) return;
    const next = [...new Set([...folders, name])];
    setFolders(next);
    try { localStorage.setItem('vessie-folders', JSON.stringify(next)); } catch { /* ignore */ }
    setFolderFilter(name);
  }

  async function askFolderMove(id: string) {
    const opts = ['(sem pasta)', ...allFolders].join('\n');
    const choice = window.prompt(`Mover conversa para:\n${opts}\nDigite o nome exato:`, '(sem pasta)');
    if (choice === null) return;
    const c = await chatManager.get(id);
    if (!c) return;
    c.folder = choice === '(sem pasta)' || !choice.trim() ? undefined : choice.trim();
    await chatManager.save(c);
  }

  const usage = app.hardware?.storage.usage || 0;
  const quota = app.hardware?.storage.quota || 0;
  const [cpuPct, setCpuPct] = useState<number | null>(null);
  const aiBusy = engineManager.getStatuses().some(s => s.busy);

  /* Processamento em tempo real da thread principal (long tasks; fallback: excesso do orçamento de frame).
     Workers/WebGPU processam fora da thread principal e não entram nesta conta. */
  useEffect(() => {
    let busyMs = 0;
    let windowStart = performance.now();
    let last = performance.now();
    let raf = 0;
    let observer: PerformanceObserver | null = null;
    try {
      observer = new PerformanceObserver(list => { for (const e of list.getEntries()) busyMs += e.duration; });
      observer.observe({ entryTypes: ['longtask'] });
    } catch { observer = null; }
    const loop = (t: number) => {
      const delta = t - last; last = t;
      if (!observer) busyMs += Math.max(0, delta - 16.7);
      const now = performance.now();
      if (now - windowStart >= 1200) {
        setCpuPct(Math.min(100, Math.round((busyMs / (now - windowStart)) * 100)));
        busyMs = 0; windowStart = now;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); observer?.disconnect(); };
  }, []);

  return (
    <aside className="lm-sidebar">
      <div className="lm-sb-top">
        <img src={`${import.meta.env.BASE_URL}icons/vessie.svg`} alt="" width={22} height={22} style={{ borderRadius: 6, marginRight: 2 }} />
        <button className="lm-icon-btn" onClick={props.onToggleCollapse} aria-label="Recolher/expandir menu" title="Menu">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9.5 4v16"/></svg>
        </button>
      </div>

      <nav className="lm-nav" aria-label="Principal">
        {items.map(item => (
          <button key={item.id} className={`lm-nav-item ${props.page === item.id ? 'active' : ''}`} onClick={() => props.onNavigate(item.id)} title={item.label}>
            <Icon d={icons[item.id]} />
            <span className="lm-hide-c">{item.label}</span>
          </button>
        ))}
      </nav>

      {props.page === 'model-server' && (
        <div className="lm-hide-c">
          <div className="lm-conv-head"><span>Developer</span></div>
          <button className={`lm-nav-item ${docId === null ? 'active' : ''}`} onClick={() => openDoc(null)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/></svg>
            <span>Local Server</span>
          </button>
          <button className={`lm-nav-item ${docId !== null ? 'active' : ''}`} onClick={() => openDoc('__home__')}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5Z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/></svg>
            <span>Developer Docs</span>
          </button>
          {docId !== null && (
            <div style={{ marginTop: 10 }}>
              {DOC_ITEMS.map((d, i) => (
                <span key={d.id}>
                  {(d.section && DOC_ITEMS[i - 1]?.section !== d.section) && <div className="lm-doc-section">{d.section}</div>}
                  <button className={`lm-doc-item ${docId === d.id ? 'active' : ''}`} onClick={() => openDoc(d.id)}>
                    <span className="t">{d.label}</span>
                    {d.method && <span className={`lm-method ${d.method === 'GET' ? 'get' : ''}`}>{d.method}</span>}
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {props.page === 'chat' && (
      <div className="lm-hide-c">
        <div className="lm-conv-head">
          <span>Conversas</span>
          <span className="lm-row" style={{ gap: 2 }}>
            <button className="lm-icon-btn" onClick={newFolder} aria-label="Nova pasta" title="Nova pasta">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 5v14M5 12h14"/></svg>
            </button>
            <button className="lm-icon-btn" onClick={() => void newChat()} aria-label="Nova conversa" title="Nova conversa">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            </button>
          </span>
        </div>

        <label className="lm-search">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="6.5"/><path d="m16.2 16.2 4.3 4.3"/></svg>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search" aria-label="Pesquisar conversas" />
        </label>

        <button className={`lm-folder-row ${folderFilter === null ? 'active' : ''}`} onClick={() => setFolderFilter(null)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>
          <span>Todas</span>
        </button>
        {allFolders.map(f => (
          <button key={f} className={`lm-folder-row ${folderFilter === f ? 'active' : ''}`} onClick={() => setFolderFilter(f)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f}</span>
          </button>
        ))}

        <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {visible.map(c => (
            <div key={c.id} className={`lm-conv-item ${c.id === app.activeConversationId && props.page === 'chat' ? 'active' : ''}`}
              onClick={() => { app.setActiveConversationId(c.id); props.onNavigate('chat'); }} role="button" tabIndex={0}
              onKeyDown={e => { if (e.key === 'Enter') { app.setActiveConversationId(c.id); props.onNavigate('chat'); } }}>
              <span className="t" title={c.title}>{c.folder ? `${c.folder} / ` : ''}{c.title}</span>
              <button className="lm-conv-del" aria-label="Opções da conversa" title="Mover de pasta"
                onClick={e => { e.stopPropagation(); void askFolderMove(c.id); }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>
              </button>
              <button className="lm-conv-del" aria-label="Excluir conversa"
                onClick={e => { e.stopPropagation(); void chatManager.delete(c.id); if (app.activeConversationId === c.id) app.setActiveConversationId(null); }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>
              </button>
            </div>
          ))}
          {visible.length === 0 && <div className="lm-muted" style={{ padding: '6px 8px' }}>Nenhuma conversa.</div>}
        </div>
      </div>
      )}

      <div className="lm-sb-spacer" />
      <div className="lm-sb-foot">
        <button className="lm-icon-btn" onClick={props.onOpenSettings} aria-label="Configurações" title="Configurações">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
        </button>
        <span className="lm-foot-pill lm-hide-c" title={`Consumo geral do site: ${formatBytes(usage)} de ${formatBytes(quota)} (${quota ? ((usage / quota) * 100).toFixed(1) : '0'}% da quota) — armazenamento real da origem (IndexedDB + OPFS + cache)`}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/></svg>
          {formatBytes(usage)}
        </span>
        <span className="lm-foot-pill lm-hide-c" title={`Processamento em tempo real${aiBusy ? ' — modelo gerando agora' : ''}: ${cpuPct ?? '—'}% da thread principal nesta janela (long tasks dos últimos ~1,2s). Inferência em Worker/WebGPU roda fora da thread principal e não entra aqui. WebGPU: ${app.hardware?.webgpu.available ? 'ON' : 'OFF'}`}>
          <span className={`lm-dot ${aiBusy ? 'ok' : ''}`} style={aiBusy ? { animation: 'pulseDot 1s ease-in-out infinite' } : undefined} />
          CPU {cpuPct === null ? '…' : `${cpuPct}%`}
        </span>
      </div>
    </aside>
  );
}
