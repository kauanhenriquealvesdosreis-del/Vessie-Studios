/* Memória compartilhada de pastas + RAG local + Integrações/MCPs (persistido no navegador) */

function readJSON<T>(key: string, fallback: T): T {
  try { const r = localStorage.getItem(key); return r ? (JSON.parse(r) as T) : fallback; } catch { return fallback; }
}
function writeJSON(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}

/* ---------- Pastas: memória compartilhada ---------- */
const FOLDER_MEM_KEY = 'vessie-folder-memory';

export function getFolderMemory(): Record<string, string[]> {
  return readJSON<Record<string, string[]>>(FOLDER_MEM_KEY, {});
}
export function getFolderNotes(folder: string): string[] {
  return getFolderMemory()[folder] || [];
}
export function addFolderNote(folder: string, note: string) {
  if (!folder || !note.trim()) return;
  const all = getFolderMemory();
  all[folder] = [...(all[folder] || []), note.trim()];
  writeJSON(FOLDER_MEM_KEY, all);
}
export function dedupeList(list: string[]): string[] {
  const seen = new Set<string>();
  return list.filter(item => { const k = item.trim(); if (!k || seen.has(k)) return false; seen.add(k); return true; });
}

/** Remove notas duplicadas (e vazias) de todas as pastas. Retorna quantas saíram. */
export function dedupeFolderNotes(): number {
  const all = getFolderMemory();
  let removed = 0;
  for (const folder of Object.keys(all)) {
    const before = all[folder].length;
    all[folder] = dedupeList(all[folder]);
    removed += before - all[folder].length;
  }
  if (removed) writeJSON(FOLDER_MEM_KEY, all);
  return removed;
}

export function deleteFolderNote(folder: string, index: number) {
  const all = getFolderMemory();
  if (!all[folder]) return;
  all[folder] = all[folder].filter((_, i) => i !== index);
  writeJSON(FOLDER_MEM_KEY, all);
}

/* ---------- RAG: documentos anexados indexados localmente ---------- */
const RAG_KEY = 'vessie-rag-docs';
export interface RagDoc { name: string; text: string; addedAt: number }

export function getRagDocs(): RagDoc[] { return readJSON<RagDoc[]>(RAG_KEY, []); }
export function addRagDoc(name: string, text: string) {
  if (!text.trim()) return;
  const docs = getRagDocs().filter(d => d.name !== name);
  docs.push({ name, text: text.slice(0, 60000), addedAt: Date.now() });
  writeJSON(RAG_KEY, docs.slice(-20));
}

export interface TextChunk { text: string; start: number }

/** Chunking com overlap para recuperação (RAG lexical, não semântico/vetorial). */
export function chunkText(text: string, size = 800, overlap = 150): TextChunk[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const chunks: TextChunk[] = [];
  const step = Math.max(1, size - overlap);
  for (let i = 0; i < clean.length; i += step) {
    chunks.push({ text: clean.slice(i, i + size), start: i });
    if (i + size >= clean.length) break;
  }
  return chunks;
}

/** Recupera chunks por palavras-chave (rank por ocorrências; deduplica por texto). */
export function searchChunks(query: string, docs: Array<{ source: string; text: string }>, limit = 6): Array<{ source: string; text: string; score: number }> {
  const words = query.toLowerCase().split(/[^a-zà-ú0-9]+/i).filter(w => w.length > 2);
  if (!words.length) return [];
  const scored: Array<{ source: string; text: string; score: number }> = [];
  for (const doc of docs) {
    for (const chunk of chunkText(doc.text)) {
      const lower = chunk.text.toLowerCase();
      let score = 0;
      for (const w of words) if (lower.includes(w)) score++;
      if (score > 0) scored.push({ source: doc.source, text: chunk.text, score });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const out: Array<{ source: string; text: string; score: number }> = [];
  for (const s of scored) {
    if (seen.has(s.text)) continue;
    seen.add(s.text);
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}

/** Busca simples por palavras-chave: retorna trechos mais relevantes (linhas) */
export function searchTexts(query: string, texts: string[], limit = 6): string[] {
  const words = query.toLowerCase().split(/[^a-zà-ú0-9]+/i).filter(w => w.length > 2);
  if (!words.length) return [];
  const scored: Array<{ score: number; line: string }> = [];
  for (const text of texts) {
    for (const line of text.split(/\n+/)) {
      const lower = line.toLowerCase();
      const score = words.reduce((s, w) => s + (lower.includes(w) ? 1 : 0), 0);
      if (score > 0 && line.trim().length > 3) scored.push({ score, line: line.trim().slice(0, 400) });
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map(s => s.line);
}

export function buildSharedContext(opts: { folder?: string; query: string; useFolderMemory: boolean; useRag: boolean }): string {
  const parts: string[] = [];
  if (opts.useFolderMemory && opts.folder) {
    const notes = getFolderNotes(opts.folder);
    if (notes.length) parts.push(`[Memória compartilhada da pasta "${opts.folder}"]\n${notes.map(n => `- ${n}`).join('\n')}`);
  }
  if (opts.useRag) {
    const docs = [
      ...getRagDocs().map(d => ({ source: d.name, text: d.text })),
      ...(opts.folder ? getFolderNotes(opts.folder).map((n, i) => ({ source: `pasta/${opts.folder}#${i + 1}`, text: n })) : []),
    ];
    const hits = searchChunks(opts.query, docs, 6);
    if (hits.length) {
      let budget = 4000;
      const lines: string[] = [];
      for (const h of hits) {
        const line = `- [${h.source}] ${h.text}`;
        if (line.length > budget) break;
        budget -= line.length;
        lines.push(line);
      }
      if (lines.length) parts.push(`[Contexto recuperado (busca lexical em chunks — não é busca vetorial)]\n${lines.join('\n')}`);
    }
  }
  return parts.join('\n\n');
}

/* ---------- Integrações / MCPs ---------- */
export interface IntegrationPlugin {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
}

const PLUGINS_KEY = 'vessie-integrations';
const BUILTINS: Array<Omit<IntegrationPlugin, 'enabled'>> = [
  { id: 'js-code-sandbox', name: 'js-code-sandbox', description: 'Executa blocos JavaScript das respostas em iframe isolado.', builtin: true },
  { id: 'rag-v1', name: 'rag-v1', description: 'Usa arquivos anexados e a memória da pasta como contexto recuperado.', builtin: true },
];

export function getIntegrations(): IntegrationPlugin[] {
  const stored = readJSON<{ custom: Array<Omit<IntegrationPlugin, 'enabled'>>; enabled: Record<string, boolean> }>(PLUGINS_KEY, { custom: [], enabled: {} });
  const custom = stored.custom.map(c => ({ ...c, enabled: !!stored.enabled[c.id] }));
  return [...BUILTINS.map(b => ({ ...b, enabled: !!stored.enabled[b.id] })), ...custom];
}

export function setIntegrationEnabled(id: string, enabled: boolean) {
  const current = readJSON<{ custom: Array<Omit<IntegrationPlugin, 'enabled'>>; enabled: Record<string, boolean> }>(PLUGINS_KEY, { custom: [], enabled: {} });
  current.enabled[id] = enabled;
  writeJSON(PLUGINS_KEY, current);
}

export function addCustomIntegration(name: string, description = ''): IntegrationPlugin {
  const current = readJSON<{ custom: Array<Omit<IntegrationPlugin, 'enabled'>>; enabled: Record<string, boolean> }>(PLUGINS_KEY, { custom: [], enabled: {} });
  const id = `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || Date.now()}`;
  const plugin = { id, name, description: description || 'Integração registrada pelo usuário (sem runtime embutido).', builtin: false };
  if (!current.custom.some(c => c.id === id)) current.custom.push(plugin);
  current.enabled[id] = true;
  writeJSON(PLUGINS_KEY, current);
  return { ...plugin, enabled: true };
}

export function isIntegrationEnabled(id: string): boolean {
  return getIntegrations().some(p => p.id === id && p.enabled);
}
