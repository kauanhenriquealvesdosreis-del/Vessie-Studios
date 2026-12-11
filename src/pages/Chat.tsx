import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useApp } from '../contexts/AppContext';
import { chatManager, compactHistory } from '../chat/ChatManager';
import { engineManager } from '../engines/core/EngineManager';
import { modelManager } from '../models/ModelManager';
import { addCustomIntegration, addFolderNote, addRagDoc, buildSharedContext, deleteFolderNote, getFolderNotes, getIntegrations, setIntegrationEnabled, type IntegrationPlugin } from '../chat/contextMemory';
import { displayModelName, getServerRunning } from '../engines/providers/localProviders';
import type { Conversation, ChatMessage, ChatAttachment } from '../types';

export function ChatPage(props: { onRequestLoadModel: () => void }) {
  const app = useApp();
  const [conv, setConv] = useState<Conversation | null>(null);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingText, setPendingText] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [plugins, setPlugins] = useState<IntegrationPlugin[]>(() => getIntegrations());
  const [pluginFilter, setPluginFilter] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [folderNotes, setFolderNotes] = useState<string[]>([]);
  const [showFolderPanel, setShowFolderPanel] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const imageRef = useRef<HTMLInputElement | null>(null);
  const modelRef = useRef<HTMLInputElement | null>(null);
  const activeId = app.activeConversationId;
  const loaded = engineManager.getStatuses().find(s => s.loadedModelId);
  const sandboxOn = plugins.some(p => p.id === 'js-code-sandbox' && p.enabled);
  const ragOn = plugins.some(p => p.id === 'rag-v1' && p.enabled);

  useEffect(() => {
    (async () => {
      if (!activeId) { setConv(null); return; }
      const c = await chatManager.get(activeId);
      if (!c) { setConv(null); app.setActiveConversationId(null); return; }
      setConv(c);
    })();
  }, [activeId]); // eslint-disable-line

  useEffect(() => { if (conv?.folder) setFolderNotes(getFolderNotes(conv.folder)); else setFolderNotes([]); }, [conv?.id, conv?.folder]);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [conv?.messages.length, pendingText]);
  useEffect(() => { setPlugins(getIntegrations()); }, [toolsOpen]);

  async function generateReply(current: Conversation) {
    const engine = engineManager.getActive();
    if (!engine?.getStatus().loadedModelId) throw new Error('Nenhum modelo carregado. Carregue um modelo no Model Server.');
    if (engine.id === 'local-server' && !getServerRunning()) throw new Error('Servidor local parado (Status: stopped). Ligue-o no Model Server.');
    setStreaming(true); setPendingText('');
    const started = performance.now(); let acc = '';
    try {
      const lastUser = [...current.messages].reverse().find(m => m.role === 'user');
      const query = lastUser?.content || '';
      const shared = buildSharedContext({ folder: current.folder, query, useFolderMemory: true, useRag: ragOn });
      const messages = compactHistory(current.messages).map(m => {
        if (m.id !== lastUser?.id) return { ...m };
        const extra: string[] = [];
        if (shared) extra.push(shared);
        for (const a of m.attachments || []) {
          extra.push(a.kind === 'image' ? `[Imagem anexada: ${a.name} — modelo textual não enxerga pixels]` : `[Arquivo anexado: ${a.name}]${a.textExcerpt ? `\n${a.textExcerpt.slice(0, 6000)}` : ''}`);
        }
        return { ...m, content: extra.length ? `${m.content}\n\n${extra.join('\n\n')}` : m.content };
      });
      const out = await engineManager.generate(messages, { ...(current.settings || {}), stream: true, systemPrompt: current.systemPrompt }, t => { acc += t; setPendingText(acc); });
      const final = out || acc;
      const ms = performance.now() - started;
      const toks = Math.max(1, Math.round(final.length / 4));
      await chatManager.addMessage(current.id, { role: 'assistant', content: final || '(resposta vazia)', meta: { latencyMs: Math.round(ms), totalTokens: toks, tokensPerSecond: +(toks / (ms / 1000)).toFixed(2) } });
      const saved = await chatManager.get(current.id);
      if (saved) setConv(saved); // a resposta entra no estado ANTES de o streaming limpar (sem “sumir” entre bolhas)
    } catch (e: any) {
      if (acc) {
        await chatManager.addMessage(current.id, { role: 'assistant', content: acc, meta: { aborted: true } });
        const saved = await chatManager.get(current.id);
        if (saved) setConv(saved);
      }
      throw e;
    } finally { setStreaming(false); setPendingText(''); }
  }

  async function send() {
    if (streaming) return;
    const text = input.trim();
    if (!text && attachments.length === 0) return;
    setError(null); setPlusOpen(false); setToolsOpen(false);
    setInput('');
    const pendingAttachments = attachments; setAttachments([]);
    let target = conv;
    if (!target) {
      target = await chatManager.create({ systemPrompt: 'Você é um assistente útil, claro e objetivo.', settings: { temperature: app.settings.defaultTemperature, topP: app.settings.defaultTopP, maxTokens: app.settings.defaultMaxTokens, stream: true } });
      app.setActiveConversationId(target.id);
      setConv(target);
    }
    await chatManager.addMessage(target.id, { role: 'user', content: text || '(anexo)', attachments: pendingAttachments.length ? pendingAttachments : undefined });
    const fresh = await chatManager.get(target.id); if (fresh) setConv(fresh);
    try { if (fresh) await generateReply(fresh); }
    catch (e: any) { setError(e?.message || String(e)); }
    const upd = await chatManager.get((fresh || target).id); if (upd) setConv(upd);
  }

  async function regenerate(assistantMsgId: string) {
    if (!conv || streaming) return;
    setError(null);
    const idx = conv.messages.findIndex(m => m.id === assistantMsgId);
    if (idx < 0) return;
    const truncated = { ...conv, messages: conv.messages.slice(0, idx) };
    await chatManager.save(truncated);
    setConv(truncated);
    try { await generateReply(truncated); } catch (e: any) { setError(e?.message || String(e)); }
    const upd = await chatManager.get(conv.id); if (upd) setConv(upd);
  }

  async function editUserMessage(msg: ChatMessage) {
    if (!conv) return;
    const next = window.prompt('Editar mensagem:', msg.content);
    if (next === null || !next.trim()) return;
    await chatManager.updateMessage(conv.id, msg.id, { content: next.trim() });
    const upd = await chatManager.get(conv.id); if (upd) setConv(upd);
  }

  async function copyText(text: string) {
    try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
  }

  async function deleteMsg(id: string) {
    if (!conv) return;
    await chatManager.deleteMessage(conv.id, id);
    const upd = await chatManager.get(conv.id); if (upd) setConv(upd);
  }

  function refreshPlugins() { setPlugins(getIntegrations()); }
  function togglePlugin(p: IntegrationPlugin) { setIntegrationEnabled(p.id, !p.enabled); refreshPlugins(); }
  function addPlugin() {
    const name = window.prompt('Nome do plugin/MCP:')?.trim();
    if (!name) return;
    addCustomIntegration(name);
    refreshPlugins();
  }
  function pluginOptions(p: IntegrationPlugin) {
    const act = window.prompt(`${p.name}\n${p.description}\n\nDigite "excluir" para remover um plugin personalizado, ou Enter para fechar:`);
    if (act?.trim().toLowerCase() === 'excluir' && !p.builtin) {
      try {
        const raw = JSON.parse(localStorage.getItem('vessie-integrations') || '{"custom":[],"enabled":{}}');
        raw.custom = (raw.custom || []).filter((c: any) => c.id !== p.id);
        delete raw.enabled[p.id];
        localStorage.setItem('vessie-integrations', JSON.stringify(raw));
      } catch { /* ignore */ }
      refreshPlugins();
    }
  }

  async function onAttachFiles(files: FileList | null, kind: 'file' | 'image') {
    if (!files?.length) return;
    const next: ChatAttachment[] = [];
    for (const f of Array.from(files)) {
      if (kind === 'image') {
        if (f.size > 3 * 1024 * 1024) { setError(`Imagem muito grande (${f.name}). Limite: 3 MB.`); continue; }
        const dataUrl = await new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = reject; r.readAsDataURL(f); });
        next.push({ kind: 'image', name: f.name, size: f.size, dataUrl });
      } else {
        let excerpt: string | undefined;
        if (f.size <= 300 * 1024) { try { excerpt = (await f.text()).slice(0, 8000); } catch { /* binário */ } }
        if (excerpt) addRagDoc(f.name, excerpt);
        next.push({ kind: 'file', name: f.name, size: f.size, textExcerpt: excerpt });
      }
    }
    setAttachments(a => [...a, ...next]);
    setPlusOpen(false);
  }

  async function onAttachModel(files: FileList | null) {
    if (!files?.length) return;
    const id = `local/${files[0].name.replace(/\.[^.]+$/, '')}`;
    await modelManager.importLocalFiles(id, files);
    await app.refreshModels();
    setPlusOpen(false);
    setError(`Modelo importado para a Library: ${id}. Carregue-o no Model Server.`);
  }

  function addMemoryNote() {
    if (!conv?.folder) return;
    const note = window.prompt(`Adicionar à memória compartilhada da pasta "${conv.folder}":`)?.trim();
    if (!note) return;
    addFolderNote(conv.folder, note);
    setFolderNotes(getFolderNotes(conv.folder));
    addRagDoc(`pasta/${conv.folder}`, getFolderNotes(conv.folder).join('\n'));
  }

  async function updateSetting(key: string, value: any) {
    if (!conv) return;
    const next = { ...conv, settings: { ...conv.settings, [key]: value } };
    setConv(next); await chatManager.save(next);
  }

  const estTokens = conv ? Math.round(conv.messages.reduce((s, m) => s + m.content.length, 0) / 4) : 0;
  const ctxPct = Math.min(99, Math.round((estTokens / 4096) * 100));
  const filteredPlugins = plugins.filter(p => !pluginFilter || p.name.toLowerCase().includes(pluginFilter.toLowerCase()));

  return (
    <div className="lm-chat">
      <div className="lm-pagehead">
        <span className="title">{conv ? conv.title : 'Nova conversa'}</span>
        <span className="lm-row" style={{ gap: 4 }}>
          {streaming && <button className="lm-btn sm" onClick={() => engineManager.abort()}>Parar</button>}
          <button className="lm-icon-btn" onClick={() => conv && void chatManager.clearMessages(conv.id).then(async () => setConv(await chatManager.get(conv.id) || null))} aria-label="Limpar mensagens" title="Limpar mensagens">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>
          </button>
        </span>
      </div>

      {conv?.folder && (
        <div className="lm-folder-bar">
          <span className="lm-folder-name" title="Pasta com memória compartilhada entre os chats dela">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>
            {conv.folder}
          </span>
          <span className="lm-muted">{folderNotes.length} nota(s) na memória compartilhada</span>
          <span className="sp" />
          <button className="lm-btn sm ghost" onClick={() => setShowFolderPanel(v => !v)}>Memória da pasta</button>
          <button className="lm-btn sm" onClick={addMemoryNote}>+ Adicionar à memória</button>
        </div>
      )}
      {conv?.folder && showFolderPanel && (
        <div className="lm-folder-panel">
          {folderNotes.length === 0 ? <div className="lm-muted">Nenhuma nota ainda. Adicione fatos/contexto que todos os chats desta pasta devem compartilhar.</div>
            : folderNotes.map((n, i) => (
              <div key={i} className="lm-row" style={{ justifyContent: 'space-between' }}>
                <span style={{ flex: 1, minWidth: 0 }}>{n}</span>
                <button className="lm-icon-btn" aria-label="Remover nota" onClick={() => { deleteFolderNote(conv.folder!, i); setFolderNotes(getFolderNotes(conv.folder!)); }}>×</button>
              </div>
            ))}
        </div>
      )}

      <div className="lm-msgs" ref={listRef}>
        <div className="lm-msgs-inner">
          {error && <div className="lm-banner err">{error}{!loaded && <> <button className="lm-btn sm primary" style={{ marginLeft: 8 }} onClick={props.onRequestLoadModel}>Carregar modelo</button></>}</div>}
          {(!conv || conv.messages.length === 0) && !pendingText && (
            <div className="lm-chat-empty">
              <img src={`${import.meta.env.BASE_URL}icons/vessie.svg`} alt="" width={72} height={72} style={{ borderRadius: 18 }} />
              <p>Envie uma mensagem para o modelo carregado. Use + para anexar arquivo, imagem ou modelo, e a chave para integrações.</p>
              <div className="lm-row" style={{ justifyContent: 'center' }}>
                <button className="lm-btn primary" onClick={props.onRequestLoadModel}>Carregar modelo</button>
                <button className="lm-btn" onClick={() => app.setPage('model-search')}>Explorar modelos</button>
              </div>
            </div>
          )}
          {conv?.messages.map(m => (
            <Bubble key={m.id} msg={m} modelName={loaded ? displayModelName(loaded.loadedModelId) : undefined} sandboxOn={sandboxOn}
              onCopy={() => void copyText(m.content)} onEdit={() => void editUserMessage(m)} onDelete={() => void deleteMsg(m.id)} onRegenerate={() => void regenerate(m.id)} />
          ))}
          {streaming && <div className="lm-msg"><div className="who">{loaded ? displayModelName(loaded.loadedModelId) : 'Assistente'}</div><div className="bubble">{pendingText || 'Gerando…'}</div></div>}
        </div>
      </div>

      {showSettings && conv && (
        <div style={{ padding: '0 22px' }}>
          <div className="lm-chat-settings">
            <div className="lm-row">
              <label className="lm-field" style={{ flex: 1 }}><span className="lm-label">System prompt</span>
                <textarea className="lm-textarea" rows={2} value={conv.systemPrompt} onChange={async e => { const next = { ...conv, systemPrompt: e.target.value }; setConv(next); await chatManager.save(next); }} />
              </label>
            </div>
            <div className="lm-row" style={{ marginTop: 10 }}>
              <label className="lm-muted">Temperatura</label>
              <input className="lm-input" style={{ width: 84 }} type="number" step="0.1" min="0" max="2" value={conv.settings.temperature ?? 0.7} onChange={e => void updateSetting('temperature', Number(e.target.value))} />
              <label className="lm-muted">Top P</label>
              <input className="lm-input" style={{ width: 84 }} type="number" step="0.05" min="0" max="1" value={conv.settings.topP ?? 0.95} onChange={e => void updateSetting('topP', Number(e.target.value))} />
              <label className="lm-muted">Max tokens</label>
              <input className="lm-input" style={{ width: 96 }} type="number" step="64" min="64" max="8192" value={conv.settings.maxTokens ?? 1024} onChange={e => void updateSetting('maxTokens', Number(e.target.value))} />
              <label className="lm-muted">Streaming</label>
              <button className={`lm-toggle ${conv.settings.stream ? 'on' : ''}`} onClick={() => void updateSetting('stream', !conv.settings.stream)} aria-label="Streaming" />
            </div>
          </div>
        </div>
      )}

      <div className="lm-composer-wrap">
        <div className="lm-composer">
          {attachments.length > 0 && (
            <div className="lm-attach-row">
              {attachments.map((a, i) => (
                <span key={i} className="lm-attach-chip" title={a.name}>
                  {a.kind === 'image' && a.dataUrl ? <img src={a.dataUrl} alt={a.name} /> : <span>{a.kind === 'model' ? '◆' : '📎'} {a.name}</span>}
                  <button aria-label={`Remover ${a.name}`} onClick={() => setAttachments(list => list.filter((_, j) => j !== i))}>×</button>
                </span>
              ))}
            </div>
          )}
          <textarea placeholder="Send a message to the model..." value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} rows={2} />
          <input ref={fileRef} type="file" multiple hidden onChange={e => { void onAttachFiles(e.target.files, 'file'); e.target.value = ''; }} />
          <input ref={imageRef} type="file" accept="image/*" multiple hidden onChange={e => { void onAttachFiles(e.target.files, 'image'); e.target.value = ''; }} />
          <input ref={modelRef} type="file" accept=".gguf,.onnx,.safetensors,.bin" multiple hidden onChange={e => { void onAttachModel(e.target.files); e.target.value = ''; }} />
          <div className="lm-composer-bar" style={{ position: 'relative' }}>
            <button className="lm-icon-btn" onClick={() => { setPlusOpen(v => !v); setToolsOpen(false); }} aria-label="Anexar" title="Anexar">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><path d="M12 5v14M5 12h14"/></svg>
            </button>
            {plusOpen && (
              <div className="lm-popover" style={{ left: 0 }}>
                <button className="lm-pop-item" onClick={() => fileRef.current?.click()}><span>📎</span> Attach file</button>
                <button className="lm-pop-item" onClick={() => imageRef.current?.click()}><span>🖼</span> Attach Image</button>
                <button className="lm-pop-item" onClick={() => modelRef.current?.click()}><span>◆</span> Attach Model <span className="lm-muted">(para a Library)</span></button>
              </div>
            )}
            <button className={`lm-icon-btn ${toolsOpen ? 'lm-icon-active' : ''}`} onClick={() => { setToolsOpen(v => !v); setPlusOpen(false); refreshPlugins(); }} aria-label="Integrações e MCPs" title="Integrações / MCPs">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="m15 12-8.5 8.5a2.1 2.1 0 0 1-3-3L12 9"/><path d="m17.6 15 4-4-2.5-2.5-4 4"/><path d="m14 6 4 4 2.5-2.5a2.1 2.1 0 0 0-3-3L14 6Z"/></svg>
            </button>
            {toolsOpen && (
              <div className="lm-popover lm-integrations" style={{ left: 40 }}>
                <div className="lm-row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                  <strong style={{ fontSize: 13 }}>🔧 Integrations</strong>
                  <button className="lm-icon-btn" onClick={addPlugin} aria-label="Adicionar plugin" title="Adicionar plugin/MCP"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><path d="M12 5v14M5 12h14"/></svg></button>
                </div>
                <input className="lm-input" placeholder="Type to filter plugins..." value={pluginFilter} onChange={e => setPluginFilter(e.target.value)} />
                {filteredPlugins.map(p => (
                  <div key={p.id} className="lm-plugin-row">
                    <span className="lm-grow">
                      <span style={{ fontWeight: 600, fontSize: 12.5 }}>{p.name}</span>
                      <span className="lm-muted" style={{ display: 'block', fontSize: 11 }}>{p.description}</span>
                    </span>
                    <button className="lm-icon-btn" aria-label={`Opções de ${p.name}`} onClick={() => pluginOptions(p)}><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button>
                    <button className={`lm-toggle ${p.enabled ? 'on' : ''}`} onClick={() => togglePlugin(p)} aria-label={`Ativar ${p.name}`} />
                  </div>
                ))}
                {filteredPlugins.length === 0 && <div className="lm-muted">Nenhum plugin nesse filtro.</div>}
              </div>
            )}
            <button className="lm-icon-btn" onClick={() => setShowSettings(v => !v)} aria-label="Configurações da conversa" title="Configurações da conversa">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2"/></svg>
            </button>
            <span className="sp" />
            {streaming ? <span className="lm-spin" /> : <span className="lm-ctx"><span className="lm-tag">{ctxPct}%</span></span>}
            <div style={{ width: 1, height: 18, background: '#3d3d3d' }} />
            {streaming
              ? <button className="lm-send" onClick={() => engineManager.abort()} aria-label="Parar geração"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></button>
              : <button className="lm-send" onClick={() => void send()} disabled={!input.trim() && attachments.length === 0} aria-label="Enviar"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Bubble(props: { msg: ChatMessage; modelName?: string; sandboxOn: boolean; onCopy: () => void; onEdit: () => void; onDelete: () => void; onRegenerate: () => void }) {
  const { msg } = props;
  const user = msg.role === 'user';
  const jsBlocks = !user && props.sandboxOn ? [...msg.content.matchAll(/```(?:js|javascript)\n([\s\S]*?)```/g)].map(m => m[1]) : [];
  return (
    <div className={`lm-msg ${user ? 'user' : ''}`}>
      <div className="who">{user ? 'Você' : (props.modelName || 'Assistente')}</div>
      <div className="bubble">
        {msg.attachments?.map((a, i) => (
          <span key={i} className="lm-msg-attach">
            {a.kind === 'image' && a.dataUrl ? <img src={a.dataUrl} alt={a.name} /> : <span className="lm-tag">{a.kind === 'model' ? '◆' : '📎'} {a.name}</span>}
          </span>
        ))}
        {user ? msg.content : <div className="lm-msg-content"><ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown></div>}
      </div>
      {!user && msg.meta && (
        <div className="lm-msg-meta-row">
          {msg.meta.tokensPerSecond ? <span className="lm-meta-pill">⚡ {msg.meta.tokensPerSecond} tok/seg.</span> : null}
          {msg.meta.totalTokens ? <span className="lm-meta-pill">▦ {msg.meta.totalTokens} tokens</span> : null}
          {msg.meta.latencyMs ? <span className="lm-meta-pill">◷ {(msg.meta.latencyMs / 1000).toFixed(2)}s</span> : null}
          <span className="lm-meta-pill">{msg.meta.aborted ? 'Motivo da parada: interrompido' : 'Motivo da parada: Token EOS encontrado'}</span>
        </div>
      )}
      {!user && jsBlocks.map((code, i) => <SandboxRunner key={i} code={code} />)}
      <div className="lm-msg-actions">
        {!user && <button className="lm-icon-btn" onClick={props.onRegenerate} aria-label="Regenerar resposta" title="Regenerar"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg></button>}
        <button className="lm-icon-btn" onClick={props.onCopy} aria-label="Copiar" title="Copiar"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
        {user && <button className="lm-icon-btn" onClick={props.onEdit} aria-label="Editar mensagem" title="Editar"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>}
        <button className="lm-icon-btn" onClick={props.onDelete} aria-label="Excluir mensagem" title="Excluir"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg></button>
      </div>
    </div>
  );
}

function SandboxRunner({ code }: { code: string }) {
  const [output, setOutput] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  function run() {
    setRunning(true); setOutput(null);
    const frame = frameRef.current; if (!frame) { setRunning(false); return; }
    const handler = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return;
      window.removeEventListener('message', handler);
      setOutput(Array.isArray(e.data) ? e.data.join('\n') : String(e.data ?? ''));
      setRunning(false);
    };
    window.addEventListener('message', handler);
    const html = '<!doctype html><script>const o=[];const c=v=>o.push(v.map(x=>{try{return typeof x==="string"?x:JSON.stringify(x)}catch{return String(x)}}).join(" "));console.log=c;console.error=c;try{\n' + code.replace(/<\/script>/gi, '<\\/script>') + '\n}catch(e){o.push("Erro: "+e.message)}parent.postMessage(o,"*");</scr' + 'ipt>';
    frame.srcdoc = html;
    setTimeout(() => { window.removeEventListener('message', handler); setRunning(r => { if (r) setOutput('Tempo esgotado (3s).'); return false; }); }, 3000);
  }

  return (
    <div style={{ marginTop: 8 }}>
      <iframe ref={frameRef} sandbox="allow-scripts" title="js-code-sandbox" style={{ display: 'none' }} />
      <button className="lm-btn sm" onClick={run} disabled={running}>{running ? 'Executando…' : '▶ Executar JS (sandbox)'}</button>
      {output !== null && <pre className="lm-code" style={{ marginTop: 8 }}>{output || '(sem saída)'}</pre>}
    </div>
  );
}
