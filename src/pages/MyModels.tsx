import { useRef, useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { formatBytes, formatSpeed } from '../utils/format';
import { downloadManager } from '../downloads/DownloadManager';
import { modelManager } from '../models/ModelManager';
import { ProviderCatalog } from '../components/ProviderCatalog';

export function MyModels() {
  const app = useApp();
  const [importId, setImportId] = useState('local/meu-modelo');
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const active = app.downloads.filter(d => ['queued', 'downloading', 'paused', 'failed'].includes(d.status));

  async function onImport(files: FileList | null) {
    if (!files?.length) return;
    setBusy('Importando para o OPFS…');
    try { await modelManager.importLocalFiles(importId.trim() || `local/import-${Date.now()}`, files); await app.refreshModels(); }
    catch (e: any) { setBusy(e?.message || String(e)); return; }
    finally { setBusy(null); if (fileRef.current) fileRef.current.value = ''; }
  }

  async function removeModel(id: string) {
    if (!confirm(`Remover "${id}" e os arquivos locais?`)) return;
    await modelManager.removeModel(id); await app.refreshModels();
  }

  function loadModel(id: string) { app.setPendingLoadModelId(id); app.setPage('model-server'); }

  return (
    <div className="lm-page">
      <div><h2>Library</h2><div className="sub">Modelos instalados neste navegador. Registro no IndexedDB, arquivos no OPFS.</div></div>
      {busy && <div className="lm-banner">{busy}</div>}

      <div className="lm-card">
        {app.models.length === 0 ? (
          <div className="lm-empty"><strong>Nenhum modelo instalado</strong>Use Model Search para baixar ou importe um arquivo abaixo.</div>
        ) : (
          <div className="lm-list">
            {app.models.map(m => (
              <div key={m.id} className="lm-list-item">
                <div className="lm-grow" style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.id}>{m.id}</div>
                  <div className="lm-muted">{m.files.length} arquivo(s) · {formatBytes(m.totalSize || 0)}{m.favorite ? ' · favorito' : ''}</div>
                </div>
                <span className="lm-tag">{m.format}</span>
                <button className="lm-btn sm" onClick={() => loadModel(m.id)}>Carregar</button>
                <button className="lm-btn sm ghost" onClick={() => void modelManager.toggleFavorite(m.id)} aria-label="Favorito" title="Favorito"><svg width="14" height="14" viewBox="0 0 24 24" fill={m.favorite ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8"><path d="m12 3 2.7 5.6 6.1.8-4.5 4.3 1.1 6L12 16.9 6.6 19.7l1.1-6L3.2 9.4l6.1-.8Z"/></svg></button>
                <button className="lm-btn sm ghost danger" onClick={() => void removeModel(m.id)}>Remover</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="lm-card">
        <ProviderCatalog />
      </div>

      {active.length > 0 && (
        <div className="lm-card">
          <div style={{ fontWeight: 650, marginBottom: 10 }}>Downloads</div>
          <div className="lm-list">
            {active.map(d => (
              <div key={d.id} className="lm-list-item" style={{ display: 'block' }}>
                <div className="lm-row">
                  <span className="lm-grow"><strong style={{ fontSize: 13 }}>{d.fileName}</strong> <span className="lm-muted">{formatBytes(d.downloadedBytes)}/{formatBytes(d.totalBytes)} · {formatSpeed(d.speed)} · {d.status}</span></span>
                  {(d.status === 'downloading' || d.status === 'queued') && <button className="lm-btn sm" onClick={() => void downloadManager.pause(d.id)}>Pausar</button>}
                  {(d.status === 'paused' || d.status === 'failed') && <button className="lm-btn sm primary" onClick={() => void downloadManager.resume(d.id)}>Retomar</button>}
                  <button className="lm-btn sm ghost" onClick={() => void downloadManager.cancel(d.id)}>Cancelar</button>
                </div>
                <div className="lm-progress" style={{ marginTop: 9 }}><span style={{ width: `${d.progress || 0}%` }} /></div>
                {d.error && <div className="lm-muted" style={{ marginTop: 7, color: '#ffb9b9' }}>{d.error}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      <details className="lm-card">
        <summary style={{ cursor: 'pointer', fontWeight: 650 }}>Importar modelo local</summary>
        <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="lm-field"><label className="lm-label">ID do modelo</label><input className="lm-input" value={importId} onChange={e => setImportId(e.target.value)} placeholder="local/meu-modelo" /></div>
          <div className="lm-field"><label className="lm-label">Arquivos</label><input ref={fileRef} className="lm-input" type="file" multiple onChange={e => void onImport(e.target.files)} /><span className="lm-hint">Copia os arquivos para o OPFS e registra a instalação no IndexedDB.</span></div>
        </div>
      </details>
    </div>
  );
}
export const LibraryPage = MyModels;
