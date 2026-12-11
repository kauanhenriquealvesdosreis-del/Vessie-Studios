# Vessie AI Studio

Aplicação web para descobrir, baixar, gerenciar e executar modelos de IA **localmente no navegador** (sem backend próprio), com chat, servidor de modelos local, terminal com sandbox e emulador de PC.

**Publicado:** https://kauanhenriquealvesdosreis-del.github.io/Vessie-Studios/
**Para agentes/IA:** leia [`AGENTS.md`](./AGENTS.md) antes de alterar o código.

## Rodar localmente

```bash
npm install
npm run dev        # http://localhost:5173/
npm run build      # gera dist/
npm run test       # Vitest
npm run devtools   # backend do React DevTools (porta 8097, opcional)
```

## Abas (rotas)

| Rota | Função |
|---|---|
| `#/chat` | Conversa com o modelo carregado: streaming, anexos (arquivo/imagem/modelo), integrações (sandbox JS e RAG), memória compartilhada por pasta |
| `#/model-server` | Engines (WebLLM, Transformers.js, servidor local), carregar/ejetar modelos, status Running/stopped, docs da API |
| `#/library` | Modelos instalados (IndexedDB + OPFS), downloads, importação local e modelos dos provedores locais (LM Studio/Ollama) |
| `#/lm-link` | Conectar provedor local (Ollama, LM Studio ou personalizado) e detectar seus modelos |
| `#/model-search` | Buscar modelos no Hugging Face, ver arquivos/compatibilidade e baixar |
| `#/CLI` | Terminal em tela cheia (sandbox) — ver abaixo |

## Terminal (`#/CLI`)

Comandos executam nas engines em `src/engines/` (não são simulados). Principais:

- **Arquivos (VFS Linux):** `ls [pasta]`, `dir`, `dirs` (todas as pastas), `tree`, `cd`, `cat`, `echo`, `write`, `mkdir`, `rm` — FS virtual persistido, com `/home`, `/etc`, `/proc`, `/tmp`, `/saida`
- **IA:** `ai <prompt>` (modelo carregado), `models`, `server start|stop|status`
- **Execução:** `js <código>` (Worker sandbox), `node -e "<código>"` / `node <arq.js>` (Node-compatível em sandbox), `csharp <código>`, `gui <código>` (ImGui imediato), batch via loader (abaixo)
- **Sistema:** `gpu` (WebGPU/WebGL), `audio beep <freq>`, `wasm bench`, `kernels`, `kernel run sum|matrix|gpu-add`, `mem`, `resources`, `sysinfo`
- **Git:** `git init|status|add|commit -m|log|diff|clone|remote` — workspace em OPFS sincronizado pela pasta escolhida no `Vessie-Setup`; clone baixa o snapshot do GitHub e cria o commit inicial (o tarball não traz histórico)
- **Engenharia reversa:** `revm` (1 executável: PE/ELF, seções, imports, strings, entropia) e `revm folder` (pasta Input inteira → relatórios em `/saida`); `memread <offset> [len] [rva]`, `strings`
- **Otimização:** `optimize system` (dados locais) e `optimize code <arquivo>` (análise + versão otimizada em `/saida`)
- **PC emulado:** `pc start|stop|status` — emulador x86 (v86/WASM) **dentro do CLI**: a tela aparece abaixo do terminal; BIOS/imagem de disco (.img/.iso) são escolhidas ao ligar. Um `.exe` isolado não roda sem um SO na imagem
- **Loader:** `Vessie-Setup` escolhe uma pasta local, mostra progresso e executa/renderiza o conteúdo; `vl info|open|run <arquivo.vl>` carrega pacotes `.VL` (HTML+JS+C#+`.bat/.cmd` embutidos)
- **API/MCP:** `api`, `api prompt` (baixa o Prompt Master de integração), `mcp url|json|manifest|call …`, `mcp remote …`, `deploy status|preflight|workflow`
- **Alternativa:** o mesmo conjunto roda no console do navegador via `vessie.cli("...")` (DevTools, F12) e no console próprio do app (**Ctrl+`**)

Ajuda completa: digite `help` no terminal.

## Como os modelos executam

- **WebLLM (MLC):** modelos pré-compilados, via WebGPU, com streaming.
- **Transformers.js:** modelos ONNX em Web Worker (WebGPU quando disponível, senão WASM).
- **Servidor local:** Ollama/LM Studio pela API compatível com OpenAI (provedor trocável com URL/modelo salvos por provedor, em LM Link). É também o caminho para modelos **GGUF**, que os engines do navegador não executam.
- Um modelo só é tratado como carregado após confirmação do runtime.

## Armazenamento e segurança

- **IndexedDB:** configurações, histórico, downloads e registro de modelos.
- **OPFS:** arquivos dos modelos baixados/importados e o workspace Git.
- **URL Security:** requisições só para origens selecionadas (provedor atual, a própria origem, Hugging Face e MCPs registrados) — sem portas secundárias nem credenciais em URL.
- **Privacidade:** telemetria desativada; serviços externos são contatados apenas para busca/download de modelos e para o provedor/MCP escolhido por você.

## Limitações

- Sem backend: a publicação no GitHub Pages é estática. O endpoint MCP usa a URL do site e as ferramentas executam no navegador com a aba aberta (`vessie.mcp.call` / `mcp call`); para MCPs externos existe cliente HTTP com diagnóstico (rede/CORS/timeout).
- Browser não expõe RAM/VRAM totais nem memória de outros processos; valores exibidos são heap JS, storage e estimativas rotuladas.
- O emulador v86 roda um SO a partir de imagem fornecida por você; `node`, C# e `.bat/.cmd` são subconjuntos reais executados em sandbox (não são os runtimes oficiais completos).

## Deploy

Push na `main` dispara `.github/workflows/deploy.yml` (build + GitHub Pages com base `/Vessie-Studios/`). Na primeira vez, em *Settings → Pages*, escolha *Source: GitHub Actions*.

## Estrutura do projeto

```
src/
  pages/        Chat · Model Server · Library · LM Link · Model Search · CLI
  components/   layout · console DevTools próprio · catálogo de provedores
  engines/      core · adapters · providers · api (MCP) · cli · loader (.VL/batch)
                csharp (ImGui) · wasm · webgpu · git · node · emulator (v86)
                reverse · optimizer · deploy
  chat/         conversas, memória de pastas/RAG, integrações
  discovery/    cliente Hugging Face
  downloads/    fila de downloads (Worker + OPFS)
  hardware/     diagnóstico WebGPU/storage/memória
  models/       biblioteca local (IndexedDB + OPFS)
  storage/      IndexedDB + OPFS
  security/     guarda de URLs
  workers/      download · transformers · sandbox (JS/Node terminável, sem rede por padrão)
  contexts/     estado global + roteamento por hash
  tests/        Vitest
```

## Problemas comuns

- **"Outra instância do Vite" ao rodar `npm run dev`:** já existe um servidor na porta 5173 — use-o, feche o terminal antigo (Ctrl+C) ou remova `node_modules/.vite/lock/*.json` se o lock estiver fantasma.
- **WebGPU indisponível:** use Chrome/Edge atualizado; o diagnóstico aparece no Model Server e com `gpu` no CLI.
- **Provedor local não conecta:** inicie o Ollama/LM Studio, confira porta e CORS; `mcp connect`/`mcp remote` mostram o motivo.
- **Download pausado ao reabrir:** clique em Retomar na Library (requer suporte a Range do servidor).
