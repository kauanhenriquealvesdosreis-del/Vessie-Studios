/* API + MCP servidos a partir da URL real do site (GitHub Pages/localhost):
   o endpoint MCP é a própria origem publicada — nunca localhost fixo.
   Como o Pages é estático, as ferramentas executam no navegador enquanto a
   página está aberta (bridge in-page via window.vessie.mcp e CLI `mcp call`). */

import { engineManager } from '../core/EngineManager';
import { getLocalProviderPrefs, getServerRunning, providerDef, setServerRunning } from '../providers/localProviders';
import { getAllModels } from '../../storage/db';

export function getSiteBaseUrl(): string {
  if (typeof window === 'undefined') return 'http://localhost:5173/';
  const { origin, pathname } = window.location;
  let base = pathname;
  if (base.endsWith('/index.html')) base = base.slice(0, -'index.html'.length);
  else if (!base.endsWith('/')) base = base.slice(0, base.lastIndexOf('/') + 1) || '/';
  return origin + base;
}

export function getMcpUrl(): string {
  return `${getSiteBaseUrl().replace(/\/$/, '')}/mcp`;
}

export function getRestBaseUrl(): string {
  return getSiteBaseUrl().replace(/\/$/, '');
}

export function getAppRouteUrls(): Record<string, string> {
  const base = getSiteBaseUrl();
  return {
    chat: `${base}#/chat`,
    'model-server': `${base}#/model-server`,
    library: `${base}#/library`,
    'lm-link': `${base}#/lm-link`,
    'model-search': `${base}#/model-search`,
    cli: `${base}#/CLI`,
  };
}

export interface McpToolDef { name: string; description: string; inputSchema: Record<string, unknown> }

export const MCP_TOOLS: McpToolDef[] = [
  { name: 'vessie.status', description: 'Status dos engines, modelo carregado e servidor (Running/stopped)', inputSchema: { type: 'object', properties: {} } },
  { name: 'vessie.models', description: 'Modelos instalados na Library (IndexedDB/OPFS)', inputSchema: { type: 'object', properties: {} } },
  { name: 'vessie.chat', description: 'Gera uma resposta com o modelo carregado', inputSchema: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] } },
  { name: 'vessie.server', description: 'Liga/desliga ou consulta o Model Server (Running/stopped)', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['start', 'stop', 'status'] } } } },
  { name: 'vessie.pages', description: 'URLs absolutas de cada aba do site' , inputSchema: { type: 'object', properties: {} } },
];

export function buildMcpConfig(): { mcpServers: Record<string, unknown> } {
  return {
    mcpServers: {
      vessie: {
        url: getMcpUrl(),
        transport: 'http',
        description: 'Vessie AI Studio — API/MCP servido pela URL do site (GitHub Pages). Ferramentas executam no navegador com a página aberta.',
        tools: MCP_TOOLS.map(t => t.name),
      },
    },
  };
}

export function buildMcpManifest(): Record<string, unknown> {
  const prefs = getLocalProviderPrefs();
  return {
    name: 'vessie-ai-studio',
    version: '0.2.0',
    server: { url: getMcpUrl(), transport: 'http' },
    rest: { baseUrl: getRestBaseUrl(), routes: getAppRouteUrls() },
    provider: { selected: providerDef(prefs.provider).name, baseUrl: prefs.urls[prefs.provider] || '', running: getServerRunning() },
    note: 'Página estática (GitHub Pages): este manifesto e o endpoint são servidos pela origem do site; as ferramentas executam no navegador enquanto a aba está aberta.',
    tools: MCP_TOOLS,
  };
}

export async function handleMcpCall(tool: string, args: Record<string, unknown> = {}): Promise<unknown> {
  switch (tool) {
    case 'vessie.status': {
      const prefs = getLocalProviderPrefs();
      return {
        site: getSiteBaseUrl(),
        mcp: getMcpUrl(),
        running: getServerRunning(),
        provider: providerDef(prefs.provider).name,
        engines: engineManager.getStatuses().map(s => ({ id: s.id, name: s.name, loaded: s.loadedModelId || null, busy: s.busy, error: s.error || null })),
      };
    }
    case 'vessie.models': {
      const models = await getAllModels();
      return models.map(m => ({ id: m.id, format: m.format, files: m.files.length, totalSize: m.totalSize }));
    }
    case 'vessie.chat': {
      const prompt = String(args.prompt || '').trim();
      if (!prompt) throw new Error('Informe args.prompt');
      let acc = '';
      const out = await engineManager.generate(
        [{ id: 'mcp', role: 'user', content: prompt, createdAt: Date.now() }],
        { temperature: 0.7, maxTokens: 512, stream: true },
        t => { acc += t; },
      );
      return { text: out || acc };
    }
    case 'vessie.server': {
      const action = String(args.action || 'status').toLowerCase();
      if (action === 'start') setServerRunning(true);
      else if (action === 'stop') setServerRunning(false);
      return { running: getServerRunning() };
    }
    case 'vessie.pages':
      return getAppRouteUrls();
    default:
      throw new Error(`Ferramenta MCP desconhecida: ${tool}. Disponíveis: ${MCP_TOOLS.map(t => t.name).join(', ')}`);
  }
}
