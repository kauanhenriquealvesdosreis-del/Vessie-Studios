import { useCallback, useEffect, useState } from 'react';
import { engineManager } from '../engines/core/EngineManager';
import { buildLocalTarget, detectLocalModels, getLocalProviderPrefs, providerDef, saveLocalProviderPrefs, setServerRunning, LOCAL_PROVIDERS, type LocalProviderId } from '../engines/providers/localProviders';
import { useApp } from '../contexts/AppContext';

interface Group { provider: LocalProviderId; url: string; models: string[]; error?: string }

const PROVIDER_IDS: LocalProviderId[] = ['lmstudio', 'ollama'];

/** Modelos detectados nos provedores locais (LM Studio + Ollama), empilhados em filas por provedor. */
export function ProviderCatalog(props: { onLoaded?: () => void }) {
  const app = useApp();
  const [groups, setGroups] = useState<Group[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoadingList(true); setError(null);
    const prefs = getLocalProviderPrefs();
    const out: Group[] = [];
    for (const pid of PROVIDER_IDS) {
      const url = prefs.urls[pid] || providerDef(pid).defaultBaseUrl;
      try {
        const models = await detectLocalModels(pid, url);
        out.push({ provider: pid, url, models });
      } catch (e: any) {
        out.push({ provider: pid, url, models: [], error: e?.message || String(e) });
      }
    }
    setGroups(out);
    setLoadingList(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function loadModel(g: Group, name: string) {
    const key = `${g.provider}:${name}`;
    setBusyKey(key); setError(null);
    saveLocalProviderPrefs({ provider: g.provider, urls: { [g.provider]: g.url }, models: { [g.provider]: name } });
    setServerRunning(true);
    try {
      await engineManager.loadModel('local-server', buildLocalTarget(g.provider, name, g.url));
      void app.log('success', `Modelo carregado: ${name}`, `provider=${g.provider}`, 'provider-catalog');
      props.onLoaded?.();
      app.setPage('chat');
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally { setBusyKey(null); }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="lm-row" style={{ justifyContent: 'space-between' }}>
        <strong style={{ fontSize: 13 }}>LM Studio &amp; Ollama</strong>
        <button className="lm-btn sm ghost" onClick={() => void refresh()} disabled={loadingList}>{loadingList ? 'Detectando…' : 'Atualizar'}</button>
      </div>
      {error && <div className="lm-banner err">{error}</div>}
      {groups.map(g => (
        <div key={g.provider}>
          <div className="lm-row" style={{ marginBottom: 6 }}>
            <strong style={{ fontSize: 12.5 }}>{providerDef(g.provider).name}</strong>
            <code className="lm-inline-code">{g.url.replace(/\/v1$/, '')}</code>
            <span className="lm-tag">{g.models.length} modelo(s)</span>
          </div>
          <div className="lm-list">
            {g.models.map(m => (
              <div key={m} className="lm-list-item">
                <span className="lm-grow" style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m}>{m}</span>
                <span className="lm-tag">{providerDef(g.provider).name}</span>
                <button className="lm-btn sm primary" disabled={busyKey !== null} onClick={() => void loadModel(g, m)}>{busyKey === `${g.provider}:${m}` ? 'Carregando…' : 'Carregar'}</button>
              </div>
            ))}
            {g.models.length === 0 && (
              <div className="lm-muted" style={{ padding: '4px 2px' }}>
                {loadingList ? 'Detectando…' : `Nenhum modelo detectado — inicie o ${providerDef(g.provider).name} e carregue um modelo nele.`}
              </div>
            )}
          </div>
        </div>
      ))}
      {LOCAL_PROVIDERS.length > 2 && <span className="lm-hint">Provedor personalizado: configure em LM Link ou no Model Server.</span>}
    </div>
  );
}
