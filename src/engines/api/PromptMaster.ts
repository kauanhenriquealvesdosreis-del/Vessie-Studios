import { getAppRouteUrls, getMcpUrl, getRestBaseUrl, getSiteBaseUrl, MCP_TOOLS } from './McpBridge';

/** Prompt Master (Markdown) para integrar o Vessie AI Studio (API REST + MCP) em outro projeto. */
export function buildIntegrationPrompt(): string {
  const base = getSiteBaseUrl();
  const mcp = getMcpUrl();
  const routes = getAppRouteUrls();
  const tools = MCP_TOOLS.map(t => `- \`${t.name}\` — ${t.description}`).join('\n');
  return [
    '# PROMPT MASTER — Integrar o Vessie AI Studio (API REST + MCP) em outro projeto',
    '',
    'Você está integrando ao seu projeto a API/MCP do **Vessie AI Studio**, uma aplicação 100% no navegador (sem backend próprio), publicada via GitHub Pages.',
    '',
    `URL base do site: ${base}`,
    `Endpoint MCP: ${mcp}`,
    '',
    '## 1) Configuração MCP (adicione ao seu cliente MCP)',
    '',
    '```json',
    JSON.stringify({ mcpServers: { vessie: { url: mcp, transport: 'http' } } }, null, 2),
    '```',
    '',
    '## 2) Ferramentas MCP disponíveis',
    tools,
    '',
    '## 3) Rotas REST/páginas do site (URLs absolutas)',
    ...Object.entries(routes).map(([k, v]) => `- ${k}: ${v}`),
    '',
    '## 4) Uso dentro do navegador (mesma origem)',
    '',
    'Com a página aberta, a bridge MCP fica em `window.vessie.mcp`:',
    '',
    '```js',
    `await window.vessie.mcp.call('vessie.status');`,
    `await window.vessie.mcp.call('vessie.chat', { prompt: 'Olá' });`,
    '```',
    '',
    '## 5) Deploy (GitHub Pages)',
    '',
    '1. Build estático: `npm run build` (base `/<repo>/` quando `GITHUB_ACTIONS=true`).',
    '2. Workflow `.github/workflows/deploy.yml` no push para `main` (actions/checkout, setup-node 22, npm ci, build, upload-pages-artifact, deploy-pages).',
    '3. Settings → Pages → Source: "GitHub Actions" (uma única vez).',
    '',
    '## 6) Limites honestos (não invente comportamento)',
    '',
    '- O GitHub Pages é estático: ele serve o app e este endpoint; as ferramentas MCP executam no navegador enquanto a aba está aberta (não há processo servidor always-on).',
    '- Inferência local usa WebLLM/Transformers.js ou um provedor local (Ollama/LM Studio) pela URL selecionada — respeite a política de URL Security (só a origem do provedor selecionado, a origem do app e o Hugging Face; sem portas secundárias).',
    '- Nunca afirme que um modelo foi carregado sem confirmação do runtime.',
    '',
    '## 7) Tarefa',
    '',
    'Usando a URL base e o endpoint MCP acima, integre estas ferramentas ao meu projeto: descubra o manifesto (`mcp manifest` no terminal do site ou `window.vessie.mcp`), chame `vessie.status` primeiro, depois conecte a ferramenta necessária e trate erros de CORS/servidor desligado com mensagens claras.',
    '',
  ].join('\n');
}
