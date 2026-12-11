import { describe, it, expect } from 'vitest';
import { buildMcpConfig, buildMcpManifest, getMcpUrl, getSiteBaseUrl } from '../engines/api/McpBridge';

describe('MCP pela URL do site', () => {
  it('usa a origem atual (nunca localhost fixo)', () => {
    const url = getMcpUrl();
    expect(url).toContain('/mcp');
    expect(url).not.toContain('11434');
    expect(url).not.toContain('1234');
    expect(getSiteBaseUrl()).toMatch(/^https?:\/\//);
  });

  it('mcp.json aponta para a URL do site publicada', () => {
    const cfg = buildMcpConfig();
    const server = (cfg.mcpServers as any).vessie;
    expect(server.url).toBe(getMcpUrl());
    expect(server.tools).toContain('vessie.chat');
    expect(JSON.stringify(cfg)).not.toContain('localhost:11434');
  });

  it('manifesto lista ferramentas e rotas absolutas', () => {
    const m = buildMcpManifest() as any;
    expect(m.server.url).toBe(getMcpUrl());
    expect(m.tools.length).toBeGreaterThanOrEqual(5);
    expect(m.rest.routes.cli).toContain('#/CLI');
  });
});
