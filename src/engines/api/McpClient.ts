/* Cliente MCP nativo (HTTP JSON-RPC) para servidores MCP externos registrados.
   Diagnostica rede/CORS/timeout/HTTP separadamente — no navegador, CORS é restrição do browser
   (o cliente nativo fora do browser não sofre CORS, mas pode sofrer rede/servidor desligado). */

export interface McpRemoteServer { name: string; url: string }

export function parseJsonRpcPayload(text: string): unknown {
  const trimmed = text.trim();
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

async function rpc(server: McpRemoteServer, method: string, params: Record<string, unknown>, id: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(server.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} — ${text.slice(0, 300)}`);
    const payload = parseJsonRpcPayload(text) as any;
    if (payload?.error) throw new Error(`JSON-RPC ${payload.error.code}: ${payload.error.message}`);
    return payload?.result ?? payload;
  } finally {
    clearTimeout(timer);
  }
}

export async function mcpRemoteInitialize(server: McpRemoteServer): Promise<{ ok: boolean; detail: string; result?: unknown }> {
  try {
    const result = await rpc(server, 'initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'vessie-cli', version: '0.2.0' },
    }, 1);
    return { ok: true, detail: `inicializado (${server.name} → ${server.url})`, result };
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
