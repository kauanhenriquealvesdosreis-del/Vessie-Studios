export type LocalProviderId = 'ollama' | 'lmstudio' | 'custom';

export interface LocalProviderDef {
  id: LocalProviderId;
  name: string;
  defaultBaseUrl: string;
  hint: string;
}

export const LOCAL_PROVIDERS: LocalProviderDef[] = [
  { id: 'ollama', name: 'Ollama', defaultBaseUrl: 'http://localhost:11434/v1', hint: 'Padrão do Ollama. Modelos via /v1/models ou /api/tags.' },
  { id: 'lmstudio', name: 'LM Studio', defaultBaseUrl: 'http://localhost:1234/v1', hint: 'Servidor local do LM Studio (OpenAI-compatible).' },
  { id: 'custom', name: 'Personalizado', defaultBaseUrl: '', hint: 'Informe qualquer URL OpenAI-compatible.' },
];

export function providerDef(id: LocalProviderId): LocalProviderDef {
  return LOCAL_PROVIDERS.find(p => p.id === id) || LOCAL_PROVIDERS[2];
}

export function providerFromUrl(baseUrl: string): LocalProviderId {
  const u = (baseUrl || '').toLowerCase();
  if (u.includes(':11434')) return 'ollama';
  if (u.includes(':1234')) return 'lmstudio';
  return 'custom';
}

const KEY = 'vessie-local-provider';

export interface LocalProviderPrefs {
  provider: LocalProviderId;
  urls: Partial<Record<LocalProviderId, string>>;
  models: Partial<Record<LocalProviderId, string>>;
}

export function getLocalProviderPrefs(): LocalProviderPrefs {
  const defaults: LocalProviderPrefs = {
    provider: 'ollama',
    urls: { ollama: providerDef('ollama').defaultBaseUrl, lmstudio: providerDef('lmstudio').defaultBaseUrl, custom: '' },
    models: {},
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<LocalProviderPrefs>;
    return {
      provider: LOCAL_PROVIDERS.some(p => p.id === parsed.provider) ? parsed.provider! : 'ollama',
      urls: { ...defaults.urls, ...(parsed.urls || {}) },
      models: parsed.models || {},
    };
  } catch { return defaults; }
}

export function saveLocalProviderPrefs(patch: Partial<LocalProviderPrefs>) {
  const current = getLocalProviderPrefs();
  const next: LocalProviderPrefs = {
    ...current,
    ...patch,
    urls: { ...current.urls, ...(patch.urls || {}) },
    models: { ...current.models, ...(patch.models || {}) },
  };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent('vessie-provider-changed', { detail: next })); } catch { /* ignore */ }
  return next;
}

/** Formato canônico: provider::modelo::baseUrl (retrocompatível com modelo|url) */
export function buildLocalTarget(provider: LocalProviderId, model: string, baseUrl: string): string {
  return `${provider}::${(model || 'local-model').trim()}::${baseUrl.trim().replace(/\/$/, '')}`;
}

export function parseLocalTarget(target: string): { provider: LocalProviderId; model: string; baseUrl: string } {
  const t = (target || '').trim();
  if (t.includes('::')) {
    const [providerRaw, modelRaw, ...rest] = t.split('::');
    const provider = (LOCAL_PROVIDERS.some(p => p.id === providerRaw) ? providerRaw : providerFromUrl(rest.join('::'))) as LocalProviderId;
    return { provider, model: modelRaw?.trim() || 'local-model', baseUrl: rest.join('::').trim().replace(/\/$/, '') || providerDef(provider).defaultBaseUrl };
  }
  const idx = t.lastIndexOf('|');
  if (idx > -1) {
    const baseUrl = t.slice(idx + 1).trim().replace(/\/$/, '');
    return { provider: providerFromUrl(baseUrl), model: t.slice(0, idx).trim() || 'local-model', baseUrl };
  }
  if (t.startsWith('http://') || t.startsWith('https://')) {
    return { provider: providerFromUrl(t), model: 'local-model', baseUrl: t.replace(/\/$/, '') };
  }
  return { provider: 'ollama', model: t || 'local-model', baseUrl: providerDef('ollama').defaultBaseUrl };
}

export function displayModelName(loadedId: string | undefined): string {
  if (!loadedId) return '';
  const { model } = parseLocalTarget(loadedId);
  return model.split('/').pop() || model;
}

/* ---------- Status do Model Server (Running / stopped), alternável pelo usuário ---------- */
const RUNNING_KEY = 'vessie-server-running';
export function getServerRunning(): boolean {
  try { return localStorage.getItem(RUNNING_KEY) === '1'; } catch { return false; }
}
export function setServerRunning(running: boolean) {
  try { localStorage.setItem(RUNNING_KEY, running ? '1' : '0'); } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent('vessie-server-running-changed', { detail: running })); } catch { /* ignore */ }
}

export async function detectLocalModels(provider: LocalProviderId, baseUrlRaw: string): Promise<string[]> {
  const base = baseUrlRaw.trim().replace(/\/$/, '') || providerDef(provider).defaultBaseUrl;
  const origin = base.replace(/\/v1$/, '');
  const urls = provider === 'ollama'
    ? [`${base}/models`, `${origin}/api/tags`]
    : provider === 'lmstudio'
      ? [`${base}/models`]
      : [`${base}/models`, `${origin}/api/tags`, `${base}/api/tags`];
  const found = new Set<string>();
  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) continue;
      const data = await res.json();
      (data?.data || []).forEach((m: any) => { const n = m?.id || m?.name; if (n) found.add(String(n)); });
      (data?.models || []).forEach((m: any) => { const n = m?.name || m?.model || m?.id; if (n) found.add(String(n)); });
    } catch { /* próximo endpoint (timeout/offline) */ }
    finally { clearTimeout(timer); }
  }
  return [...found];
}
