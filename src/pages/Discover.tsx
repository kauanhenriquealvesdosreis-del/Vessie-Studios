import { useEffect, useRef, useState } from 'react';
import { useApp } from '../contexts/AppContext';
import { searchModels, getModelDetails, listRepoFiles } from '../discovery/HuggingFaceClient';
import type { CatalogModel, CatalogFile } from '../types';
import { formatBytes, formatNumber } from '../utils/format';
import { downloadManager } from '../downloads/DownloadManager';
import { modelManager } from '../models/ModelManager';

export function Discover() {
  const app = useApp();
  const [query, setQuery] = useState('qwen');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<CatalogModel[]>([]);
  const [selected, setSelected] = useState<CatalogModel | null>(null);
  const [files, setFiles] = useState<CatalogFile[]>([]);
  const [runnableFirst, setRunnableFirst] = useState(true);
  const searchSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  /* Rodáveis primeiro: compatibilidade define a ordem; downloads desempata. */
  const rank = (m: CatalogModel) => m.compatibility.status === 'compatible' ? 0 : m.compatibility.status === 'limited' ? 1 : m.compatibility.supportedEngines.length ? 2 : 3;
  const ordered = [...results].sort((a, b) => runnableFirst ? (rank(a) - rank(b) || (b.downloads || 0) - (a.downloads || 0)) : (b.downloads || 0) - (a.downloads || 0));
  const statusLabel = (m: CatalogModel) => m.compatibility.status === 'compatible' ? 'rodável aqui' : m.compatibility.status === 'limited' ? 'limitado' : m.compatibility.supportedEngines.length ? 'verificar' : 'não executável aqui';

  async function selectModel(m: CatalogModel) {
    const mySeq = ++detailSeqRef.current;
    setSelected(m); app.setSelectedCatalogModel(m);
    try {
      const details = await getModelDetails(m.id, app.hardware?.webgpu.available ?? false);
      if (detailSeqRef.current !== mySeq) return;
      setSelected(details);
      try {
        const files = await listRepoFiles(m.id);
        if (detailSeqRef.current === mySeq) setFiles(files);
      } catch { if (detailSeqRef.current === mySeq) setFiles(details.files); }
    } catch { if (detailSeqRef.current === mySeq) setFiles(m.files); }
  }

  async function runSearch() {
    const mySeq = ++searchSeqRef.current;
    setLoading(true); setError(null);
    try {
      const r = await searchModels({ query: query.trim() || undefined, sort: 'downloads', limit: 24 }, app.hardware?.webgpu.available ?? false);
      if (searchSeqRef.current !== mySeq) return;
      setResults(r);
      const first = [...r].sort((a, b) => rank(a) - rank(b) || (b.downloads || 0) - (a.downloads || 0))[0];
      if (first) void selectModel(first); else { setSelected(null); setFiles([]); }
    } catch (e: any) { if (searchSeqRef.current === mySeq) setError(e?.message || String(e)); }
    finally { if (searchSeqRef.current === mySeq) setLoading(false); }
  }

  useEffect(() => { void runSearch(); }, []); // eslint-disable-line

  async function download(fs: CatalogFile[]) {
    if (!selected || !fs.length) return;
    await modelManager.registerCatalogModel(selected);
    await downloadManager.enqueueMany(selected.id, fs);
    app.setPage('library');
  }

  return (
    <div className="lm-page">
      <div><h2>Model Search</h2><div className="sub">Busque modelos no Hugging Face, veja os arquivos e baixe para a sua Library. Modelos rodáveis nos engines locais aparecem primeiro.</div></div>
      <div className="lm-row">
        <input className="lm-input lm-grow" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search models…" onKeyDown={e => e.key === 'Enter' && void runSearch()} aria-label="Pesquisar modelos" />
        <button className={`lm-btn sm ${runnableFirst ? 'primary' : ''}`} onClick={() => setRunnableFirst(v => !v)} aria-pressed={runnableFirst} title="Ordena pelos modelos que os engines daqui conseguem executar">Rodáveis primeiro</button>
        <button className="lm-btn primary" onClick={() => void runSearch()} disabled={loading}>{loading ? 'Buscando…' : 'Buscar'}</button>
      </div>
      {error && <div className="lm-banner err">{error}</div>}

      <div className="lm-card" style={{ padding: 6 }}>
        <div className="lm-list">
          {ordered.map(m => (
            <button key={m.id} className="lm-list-item" style={{ textAlign: 'left', width: '100%', background: selected?.id === m.id ? '#333' : undefined }} onClick={() => void selectModel(m)}>
              <span className="lm-grow" style={{ minWidth: 0 }}>
                <span style={{ fontWeight: 600, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.id}</span>
                <span className="lm-muted">↓ {formatNumber(m.downloads)} · {m.pipelineTag || '—'}{m.formats.length ? ` · ${m.formats.join(', ')}` : ''}</span>
              </span>
              <span className="lm-tag" style={rank(m) === 0 ? { background: '#f5f5f5', color: '#050505', borderColor: '#f5f5f5' } : undefined}>{statusLabel(m)}</span>
            </button>
          ))}
          {!loading && results.length === 0 && <div className="lm-empty"><strong>Nenhum resultado</strong>Tente outro termo.</div>}
          {loading && <div className="lm-muted" style={{ padding: 12 }}>Consultando Hugging Face…</div>}
        </div>
      </div>

      {selected && (
        <div className="lm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="lm-row">
            <div className="lm-grow"><div style={{ fontWeight: 650 }}>{selected.id}</div><div className="lm-muted">{selected.author} · {selected.license} · ↓ {formatNumber(selected.downloads)} · {formatBytes(files.reduce((s, f) => s + f.size, 0) || selected.totalSize)}</div></div>
            <button className="lm-btn sm primary" onClick={() => void download(files.filter(f => f.size > 0))}>Baixar todos</button>
          </div>
          <div className={`lm-banner ${selected.compatibility.status === 'unsupported' ? 'err' : selected.compatibility.status === 'compatible' ? 'ok' : ''}`}>
            <strong>Compatibilidade: {selected.compatibility.status}</strong>
            {selected.compatibility.reasons.map((r, i) => <div key={i}>• {r}</div>)}
          </div>
          <div className="lm-list" style={{ maxHeight: 320, overflow: 'auto' }}>
            {files.map(f => (
              <div key={f.name} className="lm-list-item">
                <span className="lm-grow" style={{ minWidth: 0 }}><span style={{ fontSize: 12.5, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.name}>{f.name}</span><span className="lm-muted">{formatBytes(f.size)}{f.quantization ? ` · ${f.quantization}` : ''} · {f.format}</span></span>
                <button className="lm-btn sm" onClick={() => void download([f])}>Baixar</button>
              </div>
            ))}
            {files.length === 0 && <div className="lm-muted">Carregando arquivos…</div>}
          </div>
        </div>
      )}
    </div>
  );
}
export const ModelSearchPage = Discover;
