import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ProviderCatalog } from '../components/ProviderCatalog';
import { buildMcpConfig, getMcpUrl } from '../engines/api/McpBridge';
import { useApp } from '../contexts/AppContext';
import { engineManager } from '../engines/core/EngineManager';
import { formatBytes } from '../utils/format';
import { buildLocalTarget, detectLocalModels, displayModelName, getLocalProviderPrefs, getServerRunning, LOCAL_PROVIDERS, parseLocalTarget, providerDef, saveLocalProviderPrefs, setServerRunning, type LocalProviderId } from '../engines/providers/localProviders';
import { DOC_ITEMS } from '../components/layout/Sidebar';
import type { InstalledModel } from '../types';

function quantOf(m: InstalledModel): string | undefined {
  for (const f of m.files) { const hit = f.name.match(/q\d+[a-z0-9_]*|iq\d+_[a-z0-9_]+|f16|bf16|fp16/i); if (hit) return hit[0].toUpperCase(); }
  return undefined;
}

function docEndpoint(id: string, base: string): { path: string; method: string; supported: boolean; desc: string } {
  const b = base.replace(/\/$/, '');
  const map: Record<string, { path: string; method: string; supported: boolean; desc: string }> = {
    overview: { path: b, method: '—', supported: true, desc: 'Resumo da API local servida pelo provedor conectado (Ollama/LM Studio) ou, para inferência no navegador, pelos engines WebLLM/Transformers.js. O Vessie AI Studio é 100% browser-only: não há servidor HTTP próprio embutido.' },
    quickstart: { path: `${b}/chat/completions`, method: 'POST', supported: true, desc: 'Envie messages com model, temperature e stream. Exemplo funcional no Inference do painel do modelo.' },
    stateful: { path: `${b}/chat/completions`, method: 'POST', supported: false, desc: 'Conversas com estado no servidor (previous_response_id) dependem do provedor. Neste app, o histórico é mantido localmente (IndexedDB) e reenviado a cada geração.' },
    streaming: { path: `${b}/chat/completions`, method: 'POST', supported: true, desc: 'Com stream:true, a resposta chega como eventos SSE (data: {...}). O chat consome esse stream tanto do provedor quanto dos engines locais.' },
    chat: { path: `${b}/chat/completions`, method: 'POST', supported: true, desc: 'Cria uma conclusão de chat para o modelo carregado.' },
    'list-models': { path: `${b}/models`, method: 'GET', supported: true, desc: 'Lista os modelos que o provedor local expõe. Use Detectar no LM Link.' },
    load: { path: `${b}/models/load`, method: 'POST', supported: false, desc: 'No LM Studio este endpoint carrega o modelo no servidor. Pelo navegador, use o botão + Load Model desta tela (equivalente local).' },
    download: { path: `${b}/models/download`, method: 'POST', supported: false, desc: 'Download de modelos acontece no Model Search deste app (Hugging Face → IndexedDB/OPFS), não no provedor.' },
    unload: { path: `${b}/models/unload`, method: 'POST', supported: false, desc: 'No provedor, equivale a descarregar o modelo. Neste app, use Eject no card do modelo carregado.' },
    'download-status': { path: '—', method: 'GET', supported: false, desc: 'Status de downloads do provedor não é exposto. O progresso real fica na Library deste app.' },
    v0: { path: `${b}/chat/completions`, method: 'POST', supported: true, desc: 'Compatibilidade com a API legada. Prefira Chat Completions (v1).' },
    'oa-overview': { path: b, method: '—', supported: true, desc: 'Visão geral da compatibilidade OpenAI do provedor conectado.' },
    completions: { path: `${b}/chat/completions`, method: 'POST', supported: true, desc: 'Endpoint principal de chat. Campos: model, messages, temperature, top_p, max_tokens, stream.' },
    'completions-legacy': { path: `${b}/completions`, method: 'POST', supported: false, desc: 'Completions legado (prompt texto) só funciona se o provedor conectado o oferecer.' },
    decisions: { path: `${b}/decisions`, method: 'POST', supported: false, desc: 'Decisions não é suportado pelos engines/provedores integrados atuais.' },
    embeddings: { path: `${b}/embeddings`, method: 'POST', supported: false, desc: 'Embeddings exigem modelo de embeddings carregado no provedor (ou Transformers.js feature-extraction, não exposto como endpoint aqui).' },
    'list-models-oa': { path: `${b}/models`, method: 'GET', supported: true, desc: 'Lista modelos no formato OpenAI (data[].id).' },
    responses: { path: `${b}/responses`, method: 'POST', supported: false, desc: 'Responses API só se o provedor conectado a oferecer; caso contrário use /chat/completions.' },
    structured: { path: `${b}/chat/completions`, method: 'POST', supported: false, desc: 'Saída estruturada (response_format) depende do provedor/modelo conectado.' },
    tools: { path: `${b}/chat/completions`, method: 'POST', supported: false, desc: 'Function calling depende do provedor/modelo. As Integrações/MCPs do chat são locais (sandbox JS e RAG) e não são expostas como tools deste endpoint.' },
    'anthropic-overview': { path: b, method: '—', supported: false, desc: 'Compatibilidade Anthropic só se você conectar um provedor que a ofereça (URL em LM Link → Personalizado).' },
    messages: { path: `${b}/messages`, method: 'POST', supported: false, desc: 'Formato Anthropic Messages — não implementado pelos engines locais; requer provedor compatível conectado.' },
    'jev-overview': { path: b, method: '—', supported: false, desc: 'JEV Compatibility não é suportada neste build.' },
    'jev-decisions': { path: `${b}/decisions`, method: 'POST', supported: false, desc: 'Decisions (System One) não é suportado neste build.' },
  };
  return map[id] || { path: b, method: '—', supported: true, desc: 'Documentação do recurso.' };
}

export function Runtime() {
  const app = useApp();
  const prefs0 = getLocalProviderPrefs();
  const [view, setView] = useState<'server' | 'docs'>('server');
  const [docId, setDocId] = useState<string>('__home__');
  const [running, setRunning] = useState(() => getServerRunning());
  const [provider, setProvider] = useState<LocalProviderId>(prefs0.provider);
  const [baseUrl, setBaseUrl] = useState(prefs0.urls[prefs0.provider] || providerDef(prefs0.provider).defaultBaseUrl);
  const [localModels, setLocalModels] = useState<string[]>([]);
  const [parallel, setParallel] = useState(() => { try { return Number(localStorage.getItem('vessie-server-parallel')) || 4; } catch { return 4; } });
  const [showSettings, setShowSettings] = useState(false);
  const [showMcp, setShowMcp] = useState(false);
  const [loadOpen, setLoadOpen] = useState(false);
  const [loadFilter, setLoadFilter] = useState('');
  const [sortMode, setSortMode] = useState<'recency' | 'size' | 'downloaded'>('recency');
  const [manualParams, setManualParams] = useState(false);
  const [maxTokens, setMaxTokens] = useState(app.settings.defaultMaxTokens);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ text: string; progress?: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [builtin, setBuiltin] = useState<Array<{ id: string; name: string }>>([]);
  const [builtinId, setBuiltinId] = useState('');
  const [hfId, setHfId] = useState('');
  const [rightTab, setRightTab] = useState<'info' | 'load' | 'inference'>('info');
  const [curlLang, setCurlLang] = useState('curl');
  const [testPrompt, setTestPrompt] = useState('');
  const [testOut, setTestOut] = useState('');
  const [logs, setLogs] = useState<string[]>([]);

  const statuses = engineManager.getStatuses();
  const active = statuses.find(s => s.loadedModelId);
  const installed = app.models;
  const activeInstalled = active ? installed.find(m => m.id === active.loadedModelId || displayModelName(active.loadedModelId) === m.name) : undefined;
  const origin = baseUrl.trim().replace(/\/$/, '').replace(/\/v1$/, '') || providerDef(provider).defaultBaseUrl.replace(/\/v1$/, '');
  const addLog = (l: string) => setLogs(p => [`[${new Date().toLocaleTimeString()}] ${l}`, ...p].slice(0, 60));

  useEffect(() => { void app.refreshModels(); }, []); // eslint-disable-line
  useEffect(() => {
    (async () => { const e = engineManager.get('webllm') as any; if (e?.listBuiltinModels) { const l = await e.listBuiltinModels(); setBuiltin(l); if (l[0]) setBuiltinId((l.find((m: any) => /Llama-3\.2-1B/i.test(m.id)) || l[0]).id); } })();
  }, []);

  useEffect(() => {
    const onDocs = (e: Event) => {
      const detail = (e as CustomEvent<string | null>).detail;
      if (detail === null) { setView('server'); }
      else { setView('docs'); setDocId(detail); }
    };
    const onRunning = (e: Event) => setRunning(!!(e as CustomEvent<boolean>).detail);
    const onProvider = (e: Event) => {
      const next = (e as CustomEvent<ReturnType<typeof getLocalProviderPrefs>>).detail;
      if (next) { setProvider(next.provider); setBaseUrl(next.urls[next.provider] || ''); }
    };
    window.addEventListener('vessie-open-docs', onDocs);
    window.addEventListener('vessie-server-running-changed', onRunning);
    window.addEventListener('vessie-provider-changed', onProvider);
    return () => { window.removeEventListener('vessie-open-docs', onDocs); window.removeEventListener('vessie-server-running-changed', onRunning); window.removeEventListener('vessie-provider-changed', onProvider); };
  }, []);

  function toggleRunning() {
    const next = !running;
    setRunning(next); setServerRunning(next);
    addLog(next ? 'Status: Running' : 'Status: stopped');
  }

  function switchProvider(p: LocalProviderId) {
    saveLocalProviderPrefs({ provider: p, urls: { [provider]: baseUrl } });
    const prefs = getLocalProviderPrefs();
    setProvider(p); setBaseUrl(prefs.urls[p] || providerDef(p).defaultBaseUrl); setLocalModels([]);
  }
  function changeUrl(v: string) { setBaseUrl(v); saveLocalProviderPrefs({ provider, urls: { [provider]: v } }); }
  function changeParallel(n: number) { setParallel(n); try { localStorage.setItem('vessie-server-parallel', String(n)); } catch { /* ignore */ } }

  async function detect() {
    setError(null);
    const list = await detectLocalModels(provider, baseUrl);
    setLocalModels(list);
    if (!list.length) setError(`Nenhum modelo detectado em ${providerDef(provider).name} (${baseUrl}).`);
  }

  async function loadWith(engine: string, target: string) {
    if (!running) { setError('Servidor parado (Status: stopped). Ligue o toggle ou clique em Running para carregar.'); return false; }
    setLoading(true); setError(null); setProgress(null);
    try {
      await engineManager.loadModel(engine, target, setProgress);
      addLog(`Carregado: ${displayModelName(target)} via ${engine}`);
      void app.log('success', `Modelo carregado: ${displayModelName(target)}`, `engine=${engine}`, 'model-server');
      if (manualParams) void app.updateSettings({ defaultMaxTokens: maxTokens });
      setLoadOpen(false);
      return true;
    } catch (e: any) { setError(e?.message || String(e)); addLog(`Erro: ${e?.message || e}`); return false; }
    finally { setLoading(false); }
  }

  async function loadInstalled(m: InstalledModel) {
    if (m.format === 'onnx' || m.format === 'safetensors') return loadWith('transformers', m.id);
    if (m.format === 'gguf') {
      const serverModel = m.name || m.id;
      saveLocalProviderPrefs({ provider, urls: { [provider]: baseUrl }, models: { [provider]: serverModel } });
      return loadWith('local-server', buildLocalTarget(provider, serverModel, baseUrl));
    }
    setError(`Formato "${m.format}" de ${m.id} não é executável pelos engines locais. Use um modelo ONNX (Transformers.js), um pré-compilado WebLLM ou o provedor local.`);
    return false;
  }

  async function unload() { setLoading(true); try { await engineManager.unloadActive(); addLog('Modelo ejetado.'); } catch (e: any) { setError(e?.message || String(e)); } finally { setLoading(false); } }

  async function runInferenceTest() {
    if (!testPrompt.trim() || !active) return;
    setTestOut('Gerando…');
    let acc = '';
    try {
      const out = await engineManager.generate([{ id: 't', role: 'user', content: testPrompt.trim(), createdAt: Date.now() }], { temperature: 0.7, maxTokens: 256, stream: true }, t => { acc += t; setTestOut(acc); });
      setTestOut(out || acc || '(resposta vazia)');
    } catch (e: any) { setTestOut(`Erro: ${e?.message || String(e)}`); }
  }

  function copyText(text: string) { void navigator.clipboard?.writeText(text).catch(() => undefined); }

  const sortedInstalled = useMemo(() => {
    const list = installed.filter(m => !loadFilter || m.id.toLowerCase().includes(loadFilter.toLowerCase()) || m.name.toLowerCase().includes(loadFilter.toLowerCase()));
    return [...list].sort((a, b) => sortMode === 'size' ? (b.totalSize || 0) - (a.totalSize || 0) : sortMode === 'downloaded' ? (b.lastUsedAt || 0) - (a.lastUsedAt || 0) : b.installedAt - a.installedAt);
  }, [installed, sortMode, loadFilter]);

  const curlSnippet = useMemo(() => {
    const model = active ? displayModelName(active.loadedModelId) : 'seu-modelo';
    const body = `{"model":"${model}","messages":[{"role":"user","content":"Olá"}]}`;
    if (curlLang === 'python') return `import requests\nr = requests.post("${origin}/v1/chat/completions", json=${body.replace(/"/g, "'")})\nprint(r.json())`;
    if (curlLang === 'js') return `const r = await fetch("${origin}/v1/chat/completions", {\n  method: "POST",\n  headers: { "Content-Type": "application/json" },\n  body: JSON.stringify(${body})\n});\nconsole.log(await r.text());`;
    return `curl ${origin}/v1/chat/completions \\\n  -H "Content-Type: application/json" \\\n  -d '${body}'`;
  }, [active, curlLang, origin]);

  const mcpJson = JSON.stringify(buildMcpConfig(), null, 2);

  if (view === 'docs') {
    const doc = docId === '__home__' ? null : DOC_ITEMS.find(d => d.id === docId);
    const info = doc ? docEndpoint(doc.id, baseUrl) : null;
    return (
      <div className="lm-page">
        <div><h2>Developer Docs</h2><div className="sub">Resumo da última atualização e recursos da API. Selecione um item na lista ao lado (seção Developer da sidebar).</div></div>
        {!doc && (
          <div className="lm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 700 }}>Última atualização — v0.2.0</div>
            <div className="lm-muted" style={{ lineHeight: 1.8 }}>
              • Chat limpo: conversas só na aba Chat, anexos pelo <strong>+</strong> (arquivo, imagem e modelo) e Integrações/MCPs no ícone de ferramenta.<br />
              • Pastas com memória compartilhada entre os chats da pasta.<br />
              • Provedor local trocável: Ollama, LM Studio ou personalizado, com URL/modelo salvos por provedor.<br />
              • Model Server: status Running/stopped alternável, Load Model em.modal e painel do modelo com Info/Load/Inference.<br />
              • Instalação no IndexedDB + arquivos no OPFS; inferência via WebLLM, Transformers.js ou provedor local.
            </div>
            <div className="lm-divider" />
            <div style={{ fontWeight: 650 }}>Recursos</div>
            <div className="lm-row">
              {DOC_ITEMS.slice(0, 10).map(d => <button key={d.id} className="lm-btn sm" onClick={() => setDocId(d.id)}>{d.label}{d.method ? ` (${d.method})` : ''}</button>)}
            </div>
          </div>
        )}
        {doc && info && (
          <div className="lm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="lm-row">
              <span style={{ fontWeight: 700, fontSize: 17 }}>{doc.label}</span>
              {doc.method && <span className={`lm-method ${doc.method === 'GET' ? 'get' : ''}`}>{doc.method}</span>}
              <span className={`lm-tag ${info.supported ? '' : ''}`}>{info.supported ? 'suportado pelo provedor/engines' : 'requer provedor compatível'}</span>
            </div>
            <pre className="lm-code">{info.method !== '—' ? `${info.method} ${info.path}` : info.path}</pre>
            <div className="lm-muted" style={{ lineHeight: 1.75 }}>{info.desc}</div>
            <div className="lm-divider" />
            <div style={{ fontWeight: 650 }}>Exemplo</div>
            <pre className="lm-code">{curlSnippet}</pre>
            <div className="lm-hint">Endpoint montado a partir do provedor atual ({providerDef(provider).name} — {baseUrl}). Sem provedor conectado, use os engines locais (WebLLM/Transformers.js) pelo Model Server.</div>
          </div>
        )}
        <button className="lm-btn" onClick={() => setView('server')} style={{ alignSelf: 'flex-start' }}>← Voltar ao Local Server</button>
      </div>
    );
  }

  return (
    <div className="lm-page" style={{ maxWidth: 1180 }}>
      <div><h2>Model Server</h2><div className="sub">{providerDef(provider).name} — {running ? 'pronto para carregar e servir modelos.' : 'parado. Ligue o status para carregar modelos.'}</div></div>
      {error && <div className="lm-banner err">{error}</div>}

      <div className="lm-server-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <div className="lm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="lm-row">
              <span className="lm-status-pill">
                Status: {running ? 'Running' : 'stopped'}
                <button className={`lm-toggle ${running ? 'on' : ''}`} onClick={toggleRunning} aria-label={running ? 'Parar servidor' : 'Iniciar servidor'} title={running ? 'Parar' : 'Iniciar'} />
              </span>
              <button className="lm-btn sm" onClick={() => setShowSettings(v => !v)}>⚙ Server Settings</button>
              <button className="lm-btn sm" onClick={() => setShowMcp(true)}>▦ mcp.json</button>
            </div>
            <div className="lm-row">
              <span style={{ color: running ? '#fff' : '#8a8a8a', fontWeight: 650 }}>Reachable at:</span>
              <code className="lm-inline-code">{origin}</code>
              <button className="lm-icon-btn" onClick={() => copyText(origin)} aria-label="Copiar URL" title="Copiar URL"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
              <button className="lm-btn sm primary" style={{ marginLeft: 'auto' }} onClick={() => setLoadOpen(true)} disabled={!running}>+ Load Model</button>
            </div>
            {showSettings && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, borderTop: '1px solid #333', paddingTop: 12 }}>
                <div className="lm-field"><label className="lm-label">Provedor local</label>
                  <select className="lm-select" value={provider} onChange={e => switchProvider(e.target.value as LocalProviderId)}>
                    {LOCAL_PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select><span className="lm-hint">{providerDef(provider).hint}</span></div>
                <div className="lm-field"><label className="lm-label">URL base</label>
                  <input className="lm-input" value={baseUrl} onChange={e => changeUrl(e.target.value)} /></div>
                <div className="lm-row">
                  <label className="lm-field" style={{ width: 130 }}><span className="lm-label">Parallel</span>
                    <input className="lm-input" type="number" min="1" max="16" value={parallel} onChange={e => changeParallel(Number(e.target.value))} /></label>
                  <button className="lm-btn sm" onClick={() => void detect()}>Detectar modelos</button>
                  {localModels.length > 0 && <span className="lm-muted">{localModels.join(', ')}</span>}
                </div>
                <span className="lm-hint">Reachable at usa a origem da URL acima. O provedor precisa estar ativo e com CORS liberado para esta origem.</span>
              </div>
            )}
          </div>

          <div>
            <div style={{ fontWeight: 700, marginBottom: 10 }}>Loaded Models</div>
            {!active ? (
              <div className="lm-empty"><strong>Nenhum modelo carregado</strong>Clique em + Load Model para selecionar um modelo da sua Library ou dos runtimes locais.</div>
            ) : (
              <div className="lm-card" style={{ borderColor: 'rgba(255,255,255,.28)' }}>
                <div className="lm-row" style={{ marginBottom: 10 }}>
                  <span className="lm-tag" style={{ background: '#f5f5f5', color: '#050505' }}>READY</span>
                  <span className="lm-muted">{active.name}</span>
                </div>
                <div className="lm-row">
                  <span style={{ fontWeight: 700 }}>{displayModelName(active.loadedModelId)}</span>
                  <button className="lm-icon-btn" onClick={() => copyText(displayModelName(active.loadedModelId))} aria-label="Copiar identificador" title="Copiar identificador"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>
                  <select className="lm-select" style={{ width: 128 }} value={curlLang} onChange={e => setCurlLang(e.target.value)} aria-label="Linguagem do exemplo">
                    <option value="curl">{'< >'} CURL</option><option value="python">Python</option><option value="js">JavaScript</option>
                  </select>
                  <span className="sp" style={{ flex: 1 }} />
                  <span className="lm-muted">Size: <strong style={{ color: '#eee' }}>{activeInstalled ? formatBytes(activeInstalled.totalSize || 0) : '—'}</strong></span>
                  <span className="lm-muted">Parallel: <strong style={{ color: '#eee' }}>{parallel}</strong></span>
                  <button className="lm-btn sm" onClick={() => void unload()} disabled={loading}>⇪ Eject</button>
                </div>
                {progress && <><div className="lm-muted" style={{ marginTop: 10 }}>{progress.text}</div><div className="lm-progress" style={{ marginTop: 6 }}><span style={{ width: `${Math.round((progress.progress || 0) * 100)}%` }} /></div></>}
                <details style={{ marginTop: 12 }}><summary className="lm-muted" style={{ cursor: 'pointer' }}>Exemplo de chamada</summary><pre className="lm-code" style={{ marginTop: 8 }}>{curlSnippet}</pre></details>
              </div>
            )}
          </div>

          <button className="lm-card lm-row" style={{ justifyContent: 'space-between', width: '100%', textAlign: 'left' }} onClick={() => { setView('docs'); setDocId('__home__'); }}>
            <span>Endpoints suportados (padrão OpenAI)</span>
            <span className="lm-row"><span className="lm-tag" style={{ background: '#f5f5f5', color: '#050505' }}>NEW</span><span>REST API v1 ›</span></span>
          </button>

          <details className="lm-card">
            <summary style={{ cursor: 'pointer', fontWeight: 650 }}>Server Logs</summary>
            <pre className="lm-code" style={{ marginTop: 10 }}>{logs.length ? logs.join('\n') : 'Sem logs ainda.'}</pre>
          </details>
        </div>

        <aside className="lm-card" style={{ alignSelf: 'start', position: 'sticky', top: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 12 }}>{active ? displayModelName(active.loadedModelId).toUpperCase() : 'NENHUM MODELO'}</div>
          <div className="lm-tabs" role="tablist">
            <button className={rightTab === 'info' ? 'on' : ''} onClick={() => setRightTab('info')}>☰ Info</button>
            <button className={rightTab === 'load' ? 'on' : ''} onClick={() => setRightTab('load')}>⇩ Load</button>
            <button className={rightTab === 'inference' ? 'on' : ''} onClick={() => setRightTab('inference')}>∿ Inference</button>
          </div>

          {rightTab === 'info' && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontWeight: 650, marginBottom: 10 }}>ⓘ Model Information</div>
              {!active ? <div className="lm-muted">Carregue um modelo para ver as informações.</div> : (
                <div className="lm-kv">
                  <span className="k">Model</span><span className="v">{activeInstalled?.id || parseLocalTarget(active.loadedModelId || '').model}</span>
                  <span className="k">File</span><span className="v">{activeInstalled?.files[0]?.name || displayModelName(active.loadedModelId)}</span>
                  <span className="k">Format</span><span className="v">{activeInstalled?.format?.toUpperCase() || active.id.toUpperCase()}</span>
                  <span className="k">Quantization</span><span className="v">{(activeInstalled && quantOf(activeInstalled)) || '—'}</span>
                  <span className="k">Arch</span><span className="v">{activeInstalled?.pipelineTag || '—'}</span>
                  <span className="k">Domain</span><span className="v">llm</span>
                  <span className="k">Size on disk</span><span className="v">{activeInstalled ? formatBytes(activeInstalled.totalSize || 0) : '—'}</span>
                </div>
              )}
              <div className="lm-divider" style={{ margin: '14px 0' }} />
              <div style={{ fontWeight: 650, marginBottom: 8 }}>🔗 API Usage</div>
              <div className="lm-label">API Model Identifier</div>
              <div className="lm-row"><input className="lm-input lm-grow" readOnly value={active ? displayModelName(active.loadedModelId) : ''} placeholder="—" /><button className="lm-btn sm" onClick={() => active && copyText(displayModelName(active.loadedModelId))}>Copiar</button></div>
              <div className="lm-label" style={{ marginTop: 12 }}>The local server is reachable at:</div>
              <div className="lm-row"><input className="lm-input lm-grow" readOnly value={origin} /><button className="lm-btn sm" onClick={() => copyText(origin)}>Copiar</button></div>
            </div>
          )}

          {rightTab === 'load' && (
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="lm-muted">{active ? `Carregado: ${displayModelName(active.loadedModelId)} (${active.name})` : 'Nenhum modelo carregado.'}</div>
              <button className="lm-btn primary" onClick={() => setLoadOpen(true)} disabled={!running}>+ Load Model</button>
              <button className="lm-btn" onClick={() => void unload()} disabled={!active || loading}>Eject</button>
              {progress && <><div className="lm-muted">{progress.text}</div><div className="lm-progress"><span style={{ width: `${Math.round((progress.progress || 0) * 100)}%` }} /></div></>}
            </div>
          )}

          {rightTab === 'inference' && (
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="lm-field"><label className="lm-label">Prompt de teste</label>
                <textarea className="lm-textarea" rows={3} value={testPrompt} onChange={e => setTestPrompt(e.target.value)} placeholder="Olá!" /></div>
              <button className="lm-btn primary" onClick={() => void runInferenceTest()} disabled={!active || !testPrompt.trim()}>Executar inferência</button>
              <pre className="lm-code" style={{ minHeight: 110 }}>{testOut || (active ? 'Sem saída ainda.' : 'Carregue um modelo primeiro.')}</pre>
            </div>
          )}
        </aside>
      </div>

      {showMcp && createPortal((
        <div className="lm-backdrop" onClick={() => setShowMcp(false)}>
          <div className="lm-modal" onClick={e => e.stopPropagation()} style={{ width: 'min(560px,100%)' }}>
            <div className="lm-modal-h"><span>mcp.json</span><button className="lm-icon-btn" onClick={() => setShowMcp(false)} aria-label="Fechar">×</button></div>
            <div className="lm-modal-b">
              <pre className="lm-code">{mcpJson}</pre>
              <div className="lm-row"><button className="lm-btn primary" onClick={() => copyText(mcpJson)}>Copiar JSON</button><button className="lm-btn ghost" onClick={() => setShowMcp(false)}>Fechar</button></div>
              <span className="lm-hint">Endpoint MCP na URL real do site: {getMcpUrl()} — ferramentas executam no navegador com a página aberta. Provedor de modelos atual: {providerDef(provider).name}.</span>
            </div>
          </div>
        </div>
      ), document.body)}

      {loadOpen && createPortal((
        <div className="lm-backdrop" onClick={() => setLoadOpen(false)}>
          <div className="lm-modal" onClick={e => e.stopPropagation()} style={{ width: 'min(720px,100%)' }}>
            <div className="lm-modal-b" style={{ gap: 12 }}>
              <div className="lm-row" style={{ flexWrap: 'nowrap' }}>
                <input className="lm-input lm-grow" autoFocus placeholder="Type to filter models..." value={loadFilter} onChange={e => setLoadFilter(e.target.value)} />
                <button className="lm-icon-btn" onClick={() => setLoadOpen(false)} aria-label="Fechar">×</button>
              </div>
              <div className="lm-row" style={{ justifyContent: 'space-between' }}>
                <strong>Currently Loaded ({active ? 1 : 0})</strong>
                <span className="lm-muted">Memory Consumption: {formatBytes(app.hardware?.storage.usage || 0)} / {formatBytes(app.hardware?.storage.quota || 0)}</span>
              </div>
              {active ? (
                <div className="lm-load-current">
                  <span style={{ fontWeight: 700 }}>{displayModelName(active.loadedModelId)}</span>
                  <span className="lm-tag">Context: {app.settings.defaultContextLength}</span>
                  <span className="lm-tag">{(activeInstalled?.format || active.id).toUpperCase()}</span>
                  <span className="sp" />
                  <button className="lm-btn sm" onClick={() => void unload()}>Eject</button>
                </div>
              ) : <div className="lm-muted">Nenhum modelo carregado.</div>}

              <div className="lm-row" style={{ justifyContent: 'space-between' }}>
                <strong>Your Models</strong>
                <span className="lm-row" style={{ gap: 4 }}>
                  <button className={`lm-btn sm ${sortMode === 'recency' ? 'primary' : 'ghost'}`} onClick={() => setSortMode('recency')}>Recency ↓</button>
                  <button className={`lm-btn sm ${sortMode === 'size' ? 'primary' : 'ghost'}`} onClick={() => setSortMode('size')}>Size</button>
                  <button className={`lm-btn sm ${sortMode === 'downloaded' ? 'primary' : 'ghost'}`} onClick={() => setSortMode('downloaded')}>Downloaded</button>
                </span>
              </div>
              <div className="lm-list" style={{ maxHeight: 300, overflow: 'auto' }}>
                {sortedInstalled.map(m => (
                  <button key={m.id} className="lm-list-item" style={{ textAlign: 'left', width: '100%' }} onClick={() => void loadInstalled(m)} disabled={loading}>
                    <span className="lm-grow" style={{ minWidth: 0 }}>
                      <span style={{ fontWeight: 650 }}>{m.name} {quantOf(m) && <span className="lm-tag">{quantOf(m)}</span>}</span>
                      <span className="lm-muted" style={{ display: 'block' }}>{m.author} · {m.files.length} arq.</span>
                    </span>
                    <span className="lm-tag">{m.pipelineTag}</span>
                    <span className="lm-tag" style={{ background: '#f5f5f5', color: '#050505' }}>{m.format.toUpperCase()}</span>
                    <strong style={{ fontSize: 12.5 }}>{formatBytes(m.totalSize || 0)}</strong>
                  </button>
                ))}
                {sortedInstalled.length === 0 && <div className="lm-empty"><strong>Nenhum modelo na Library</strong>Baixe em Model Search, importe na Library ou carregue de um provedor abaixo.</div>}
              </div>

              <div className="lm-divider" />
              <ProviderCatalog onLoaded={() => setLoadOpen(false)} />

              <details>
                <summary className="lm-muted" style={{ cursor: 'pointer' }}>Outros runtimes (WebLLM / Hugging Face)</summary>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
                  <div className="lm-row">
                    <select className="lm-select lm-grow" value={builtinId} onChange={e => setBuiltinId(e.target.value)} aria-label="Modelo WebLLM">
                      {builtin.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                    <button className="lm-btn" onClick={() => void loadWith('webllm', builtinId)} disabled={loading || !builtinId}>Carregar WebLLM</button>
                  </div>
                  <div className="lm-row">
                    <input className="lm-input lm-grow" value={hfId} onChange={e => setHfId(e.target.value)} placeholder="Model ID ONNX (ex.: Xenova/distilgpt2)" />
                    <button className="lm-btn" onClick={() => void loadWith('transformers', hfId.trim())} disabled={loading || !hfId.trim()}>Carregar HF</button>
                  </div>
                </div>
              </details>

              <label className="lm-row" style={{ gap: 10, cursor: 'pointer' }}>
                <button className={`lm-toggle ${manualParams ? 'on' : ''}`} onClick={() => setManualParams(v => !v)} aria-label="Parâmetros manuais" />
                <span className="lm-muted">Escolher parâmetros de carregamento manualmente</span>
              </label>
              {manualParams && (
                <div className="lm-row">
                  <label className="lm-field"><span className="lm-label">Max tokens padrão</span>
                    <input className="lm-input" style={{ width: 140 }} type="number" step="64" min="64" max="8192" value={maxTokens} onChange={e => setMaxTokens(Number(e.target.value))} /></label>
                  <span className="lm-hint">Aplicado ao carregar (salvo nas configurações).</span>
                </div>
              )}
              {progress && <><div className="lm-muted">{progress.text}</div><div className="lm-progress"><span style={{ width: `${Math.round((progress.progress || 0) * 100)}%` }} /></div></>}
              {loading && <div className="lm-muted">Carregando…</div>}
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  );
}
export const ModelServerPage = Runtime;
