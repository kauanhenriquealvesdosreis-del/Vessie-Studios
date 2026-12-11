import { useEffect, useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { engineManager } from '../engines/core/EngineManager';
import { buildLocalTarget, detectLocalModels, getLocalProviderPrefs, LOCAL_PROVIDERS, providerDef, saveLocalProviderPrefs, type LocalProviderId } from '../engines/providers/localProviders';

export function LmLinkPage() {
  const app = useApp();
  const prefs0 = getLocalProviderPrefs();
  const [provider, setProvider] = useState<LocalProviderId>(prefs0.provider);
  const [url, setUrl] = useState(prefs0.urls[prefs0.provider] || providerDef(prefs0.provider).defaultBaseUrl);
  const [models, setModels] = useState<string[]>([]);
  const [selectedModel, setSelectedModel] = useState(prefs0.models[prefs0.provider] || '');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // mantém sincronizado se o provedor mudar em outra tela
  useEffect(() => {
    const onChange = (e: Event) => {
      const next = (e as CustomEvent).detail as ReturnType<typeof getLocalProviderPrefs>;
      if (!next) return;
      setProvider(next.provider);
      setUrl(next.urls[next.provider] || '');
      setSelectedModel(next.models[next.provider] || '');
      setModels([]);
    };
    window.addEventListener('vessie-provider-changed', onChange);
    return () => window.removeEventListener('vessie-provider-changed', onChange);
  }, []);

  function switchProvider(p: LocalProviderId) {
    saveLocalProviderPrefs({ provider: p, urls: { [provider]: url }, models: { [provider]: selectedModel } });
    const prefs = getLocalProviderPrefs();
    setProvider(p);
    setUrl(prefs.urls[p] || providerDef(p).defaultBaseUrl);
    setSelectedModel(prefs.models[p] || '');
    setModels([]); setStatus(null);
  }

  function changeUrl(v: string) {
    setUrl(v);
    saveLocalProviderPrefs({ provider, urls: { [provider]: v }, models: { [provider]: selectedModel } });
  }

  async function detect() {
    setBusy(true); setStatus(null);
    saveLocalProviderPrefs({ provider, urls: { [provider]: url }, models: { [provider]: selectedModel } });
    const list = await detectLocalModels(provider, url);
    setModels(list);
    if (list.length && !selectedModel) setSelectedModel(list[0]);
    setStatus(list.length
      ? `${providerDef(provider).name}: ${list.length} modelo(s) encontrado(s).`
      : `Nenhum modelo em ${providerDef(provider).name} (${url}). Inicie o servidor, confira a porta e libere CORS.`);
    setBusy(false);
  }

  async function useModel(name: string) {
    setBusy(true); setStatus(null);
    saveLocalProviderPrefs({ provider, urls: { [provider]: url }, models: { [provider]: name } });
    try {
      await engineManager.loadModel('local-server', buildLocalTarget(provider, name, url));
      setStatus(`Conectado: ${name} (${providerDef(provider).name})`);
      app.setPage('chat');
    } catch (e: any) { setStatus(e?.message || String(e)); }
    finally { setBusy(false); }
  }

  return (
    <div className="lm-page">
      <div><h2>LM Link</h2><div className="sub">Escolha o provedor local — Ollama, LM Studio ou personalizado — e use o modelo dele no chat. URL e modelo ficam salvos por provedor.</div></div>

      <div className="lm-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="lm-field"><span className="lm-label">Provedor local</span>
          <div className="lm-row">
            {LOCAL_PROVIDERS.map(p => (
              <button key={p.id} className={`lm-btn ${provider === p.id ? 'primary' : ''}`} onClick={() => switchProvider(p.id)} aria-pressed={provider === p.id}>{p.name}</button>
            ))}
          </div>
          <span className="lm-hint">{providerDef(provider).hint}</span>
        </div>

        <div className="lm-field"><label className="lm-label">URL base (OpenAI-compatible)</label>
          <input className="lm-input" value={url} onChange={e => changeUrl(e.target.value)} placeholder={providerDef(provider).defaultBaseUrl || 'http://localhost:PORTA/v1'} />
        </div>

        <div className="lm-row">
          <button className="lm-btn primary" onClick={() => void detect()} disabled={busy}>{busy ? 'Detectando…' : `Detectar modelos (${providerDef(provider).name})`}</button>
          {selectedModel && <span className="lm-muted">Selecionado: {selectedModel}</span>}
        </div>
        {status && <div className="lm-banner">{status}</div>}
        {models.length > 0 && (
          <div className="lm-list">
            {models.map(m => (
              <div key={m} className="lm-list-item">
                <span className="lm-grow" style={{ fontWeight: 600 }}>{m}</span>
                <button className="lm-btn sm primary" onClick={() => void useModel(m)} disabled={busy}>Usar no chat</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="lm-card">
        <div style={{ fontWeight: 650, marginBottom: 8 }}>Como funciona</div>
        <div className="lm-muted" style={{ lineHeight: 1.7 }}>
          1. Escolha Ollama ou LM Studio acima (a troca muda a URL automaticamente).<br />
          2. Inicie o servidor escolhido e carregue um modelo nele.<br />
          3. Detecte os modelos e clique em “Usar no chat”. Trocar de provedor depois apenas reconecta no novo servidor.
        </div>
      </div>
    </div>
  );
}
