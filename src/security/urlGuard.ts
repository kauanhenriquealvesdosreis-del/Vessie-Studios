/* Política de segurança de URLs da aba atual (URL Security):
   - Só são permitidas origens EXATAS: provedor local selecionado, a origem do próprio app e o Hugging Face.
   - Portas secundárias (outra porta no mesmo host) são bloqueadas: a origem inclui a porta.
   - Sem credenciais embutidas, sem protocolos fora de http/https. */

import { getLocalProviderPrefs } from '../engines/providers/localProviders';

export interface UrlGuardOptions {
  providerBaseUrl?: string;
  appOrigin?: string;
}

const ALWAYS_ALLOWED = ['https://huggingface.co', 'https://cdn-lfs.huggingface.co'];

function originOf(raw: string): string | null {
  try { return new URL(raw).origin; } catch { return null; }
}

export function allowedOrigins(opts: UrlGuardOptions = {}): Set<string> {
  const set = new Set<string>(ALWAYS_ALLOWED);
  const providerBase = opts.providerBaseUrl ?? (() => {
    try { const p = getLocalProviderPrefs(); return p.urls[p.provider] || ''; } catch { return ''; }
  })();
  const po = providerBase ? originOf(providerBase) : null;
  if (po && po !== 'null') set.add(po);
  const appOrigin = opts.appOrigin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  if (appOrigin) set.add(appOrigin);
  // Servidores MCP registrados pelo usuário são padrão selecionado explícito -> permitidos
  try {
    const raw = localStorage.getItem('vessie-cli-mcp');
    if (raw) {
      for (const s of JSON.parse(raw) as Array<{ url?: string }>) {
        const o = s.url ? originOf(s.url) : null;
        if (o && o !== 'null') set.add(o);
      }
    }
  } catch { /* ignore */ }
  return set;
}

export function isUrlAllowed(raw: string, opts: UrlGuardOptions = {}): boolean {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  return allowedOrigins(opts).has(url.origin);
}

export function assertUrlAllowed(raw: string, opts: UrlGuardOptions = {}): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error(`URL inválida: ${raw}`); }
  if (!isUrlAllowed(raw, opts)) {
    const allowed = [...allowedOrigins(opts)].join(', ');
    throw new Error(`URL bloqueada (URL Security): ${url.origin} está fora do padrão selecionado. Permitido apenas: ${allowed}. Portas secundárias e origens não selecionadas são bloqueadas.`);
  }
  return url;
}

export function validateProviderBaseUrl(raw: string): { ok: boolean; normalized?: string; error?: string } {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return { ok: false, error: 'URL do provedor inválida' }; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, error: 'Provedor deve usar http(s)' };
  if (url.username || url.password) return { ok: false, error: 'URL do provedor não pode conter credenciais' };
  return { ok: true, normalized: url.origin + url.pathname.replace(/\/$/, '') };
}
