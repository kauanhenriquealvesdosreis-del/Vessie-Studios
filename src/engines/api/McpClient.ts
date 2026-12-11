/* Cliente MCP nativo (Streamable HTTP, spec 2024-11-05): initialize → notifications/initialized → tools/list|call,
   com Mcp-Session-Id, MCP-Protocol-Version, timeout e diagnóstico (rede/CORS/timeout/HTTP separados).
   No navegador, CORS é restrição do browser; fora dele, os mesmos diagnósticos cobrem rede/servidor. */

export interface McpRemoteServer { name: string; url: string }

export const MCP_PROTOCOL_VERSION = '2024-11-05';

export function parseJsonRpcPayload(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:')) {
    const lines = trimmed.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).filter(l => l && l !== '[DONE]');
    for (let i = lines.length - 1; i >= 0; i--) {
      try { return JSON.parse(lines[i]); } catch { /* próxima */ }
    }
    throw new Error('Resposta SSE sem JSON-RPC válido');
  }
  return JSON.parse(trimmed);
}

export function classifyMcpError(e: unknown): string {
  const name = (e as any)?.name || '';
  const msg = (e as Error)?.message || String(e);
  if (name === 'AbortError') return 'Tempo esgotado aguardando o servidor MCP (8s). Verifique se ele está rodando e acessível nesta rede.';
  if (e instanceof TypeError) return 'Falha de rede ou CORS bloqueando a chamada do navegador. Causas comuns: servidor MCP desligado, URL/porta errada, ou servidor sem Access-Control-Allow-Origin para esta origem. Para executar ferramentas sem servidor, use o bridge do site (`mcp call vessie.*`).';
  return `Falha na chamada MCP: ${msg}`;
}

const sessions = new Map<string, string>();

export function _resetMcpSessionsForTests(): void { sessions.clear(); }

interface RpcOutcome { result: unknown; headers: Headers }

async function rpcRaw(server: McpRemoteServer, method: string, params: Record<string, unknown>, id: number | null): Promise<RpcOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    const sessionId = sessions.get(server.url);
    if (sessionId && id !== null) {
      headers['Mcp-Session-Id'] = sessionId;
      headers['MCP-Protocol-Version'] = MCP_PROTOCOL_VERSION;
    }
    const res = await fetch(server.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(id === null ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id, method, params }),
      signal: controller.signal,
    });
    const newSession = res.headers.get('mcp-session-id');
    if (newSession) sessions.set(server.url, newSession);
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} ${res.statusText} — ${text.slice(0, 240)}`);
      (err as any).status = res.status;
      throw err;
    }
    if (id === null) return { result: null, headers: res.headers };
    const payload = parseJsonRpcPayload(text) as any;
    if (payload?.error) {
      const err = new Error(`JSON-RPC ${payload.error.code}: ${payload.error.message}`);
      (err as any).status = res.status;
      throw err;
    }
    return { result: payload?.result ?? payload, headers: res.headers };
  } finally {
    clearTimeout(timer);
  }
}

async function rpc(server: McpRemoteServer, method: string, params: Record<string, unknown>, id: number): Promise<unknown> {
  try {
    return (await rpcRaw(server, method, params, id)).result;
  } catch (e: any) {
    // Servidor stateless pode rejeitar sessão antiga com 404: limpa e tenta uma vez sem sessão.
    if (e?.status === 404 && sessions.has(server.url)) {
      sessions.delete(server.url);
      return (await rpcRaw(server, method, params, id)).result;
    }
    throw e;
  }
}

export async function mcpRemoteInitialize(server: McpRemoteServer): Promise<{ ok: boolean; detail: string; result?: unknown }> {
  try {
    const { result } = await rpcRaw(server, 'initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'vessie-cli', version: '0.2.0' },
    }, 1);
    // notifications/initialized (sem id) — best effort, exigido pela spec após initialize
    try { await rpcRaw(server, 'notifications/initialized', {}, null); } catch { /* alguns servidores respondem 202/ vazio */ }
    const version = (result as any)?.protocolVersion || MCP_PROTOCOL_VERSION;
    const sid = sessions.get(server.url);
    return { ok: true, detail: `inicializado (${server.name} → ${server.url}, protocolo ${version}${sid ? `, sessão ${sid.slice(0, 8)}…` : ''})`, result };
  } catch (e) {
    return { ok: false, detail: classifyMcpError(e) };
  }
}

export async function mcpRemoteListTools(server: McpRemoteServer): Promise<{ ok: boolean; detail: string; tools?: string[] }> {
  try {
    const result: any = await rpc(server, 'tools/list', {}, 2);
    const tools = Array.isArray(result?.tools) ? result.tools.map((t: any) => String(t.name || '?')) : [];
    return { ok: true, detail: `tools/list (${server.name}): ${tools.length} ferramenta(s)`, tools };
  } catch (e) {
    return { ok: false, detail: classifyMcpError(e) };
  }
}

export async function mcpRemoteCall(server: McpRemoteServer, tool: string, args: Record<string, unknown>): Promise<{ ok: boolean; detail: string; result?: unknown }> {
  try {
    const result = await rpc(server, 'tools/call', { name: tool, arguments: args }, 3);
    return { ok: true, detail: `tools/call ${tool} (${server.name}) executado`, result };
  } catch (e) {
    return { ok: false, detail: classifyMcpError(e) };
  }
}
