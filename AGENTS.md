# AGENTS.md — Instruções para IAs e desenvolvedores

> **Leia primeiro:** [`README.md`](./README.md) (visão do produto, limites honestos e deploy).
> Este arquivo é o **manual de trabalho** de qualquer IA/automação que vá produzir código neste repositório: regras, comandos, arquitetura, contratos e receitas.

## 0. Regras de ouro (não negociar)

1. **Só funcionalidade real.** Nada de botão decorativo, dado falso, simulação de sucesso ou TODO em fluxo principal. Se algo não pode rodar no navegador, diga o limite e implemente a melhor alternativa real.
2. **100% browser-only.** Sem backend, sem servidor de app, sem banco remoto. serviços externos só para descobrir/baixar modelos (Hugging Face) e para o provedor local escolhido pelo usuário (Ollama/LM Studio/MCP registrados).
3. **Nunca afirme “modelo carregado” sem confirmação do runtime** (`EngineManager` confere `loadedModelId` após o load).
4. **URL Security sempre:** nada de fetch para fora do padrão selecionado — ver `src/security/urlGuard.ts` (origem do provedor selecionado, origem do app, Hugging Face e MCPs registrados; sem portas secundárias, sem credenciais em URL).
5. **Valide antes de concluir:** `npm run build` **e** `npm run test` verdes são o gate mínimo. Sem rodar = declarar **NÃO VERIFICADO**.
6. **Escopo mínimo:** não refatore o que não foi pedido; preserve contratos públicos (rotas, formatos, chaves de storage) — se mudar um contrato, atualize os consumidores **e** o README/este arquivo.
7. **Idioma da interface:** pt-BR. Responder ao usuário em pt-BR, direto e factual.

## 1. Comandos

```bash
npm install            # dependências (Node só p/ dev/build)
npm run dev            # Vite em http://localhost:5173/#/chat
npm run build          # tsc -b && vite build  (gate obrigatório)
npm run test           # Vitest (todos)
npx vitest run src/tests/loader.test.ts   # um arquivo de teste
npm run lint           # ESLint
npm run preview        # serve o dist/
```

- **Dev server travado:** se já houver um Vite deste projeto rodando, o Vite 8 bloqueia um segundo (`vite:command-lock`) — use a instância existente (`http://localhost:5173/`) ou reinicie-a; `--bypass-lock` só em último caso.
- **Deploy automático:** push na `main` → `.github/workflows/deploy.yml` (Node 22 → build com base `/Vessie-Studios/` → GitHub Pages). URL publicada: `https://kauanhenriquealvesdosreis-del.github.io/Vessie-Studios/`. Push exige credencial da conta dona do repo; em caso de 403, conferir a conta no Gerenciador de Credenciais.
- **Nunca** commite `node_modules/`, `dist/` ou segredos. Commitar só com pedido explícito do usuário.

## 2. Mapa de rotas (hash routing)

Cada aba tem URL própria — funciona no GitHub Pages sem rewrite. Fonte da verdade: `ROUTES` em `src/contexts/AppContext.tsx` (parse case-insensitive para `#/CLI`).

| Rota | Aba |
|---|---|
| `#/chat` | Chat (padrão) |
| `#/model-server` | Model Server (engines + Developer Docs) |
| `#/library` | Library (instalados + provedores) |
| `#/lm-link` | LM Link (conectar Ollama/LM Studio) |
| `#/model-search` | Model Search (Hugging Face) |
| `#/CLI` | Terminal (tela cheia; UI ao redor oculta) |

## 3. Arquitetura de diretórios

```text
src/
  main.tsx                     bootstrap (sem StrictMode de propósito)
  App.tsx                      shell: sidebar/topbar, páginas, modal de configs,
                               transição de saída do CLI (Big Picture) e shutdown
  index.css                    design system B/W + animações (tokens --bg/--panel/--grad…)
  types/                       contratos centrais (modelos, chat, engines, hardware…)
  contexts/AppContext.tsx      estado global + HASH ROUTING + refresh leve de métricas

  pages/
    Chat.tsx                   conversa limpa: composer fixo embaixo, anexos, integrações
    Runtime.tsx                Model Server (status Running/stopped, load modal c/ portal,
                               painel Info/Load/Inference, Developer Docs)
    MyModels.tsx               Library (IndexedDB/OPFS + downloads + catálogo de provedores)
    LmLink.tsx                 conectar provedor local (Ollama/LM Studio/personalizado)
    Discover.tsx               Model Search (rodáveis primeiro)
    Cli.tsx                    terminal em tela cheia; PC emulado (v86) como painel dentro do CLI

  components/
    layout/                    Sidebar (conversas só no Chat; Developer Docs no Model Server),
                               Topbar (aba do modelo = menu de carregar), ExitTransition
    ProviderCatalog.tsx        LM Studio + Ollama detectados (filas por provedor) c/ Carregar

  engines/                     ★ núcleo executável — comandos rodam AQUI, não na UI
    core/                      EngineManager (registro/troca/notify) + types (InferenceEngine)
    adapters/                  WebLLMAdapter · TransformersAdapter (Worker) · LocalServerAdapter
    providers/                 provedor trocável (persistência por provedor),
                               formato provider::modelo::url, Running/stopped, detecção
    api/                     McpBridge (URL real do site, tools vessie.*, manifesto),
                               PromptMaster (prompt de integração p/ outro projeto),
                               McpClient (JSON-RPC HTTP p/ servidores externos + diagnóstico)
    cli/                     CliEngine (delega p/ os subsistemas), commandRunner (roteador),
                               suggest (previsão no prompt), virtualFs, systemInfo (WASM/GL/GPU/Áudio),
                               ConsoleBridge (vessie.cli()/cli() no console do DevTools, qualquer aba)
    loader/                  Vessie-Setup (barra de progresso + pasta local), formato .VL
                               (HTML+JS+C#+bat/cmd), BatchRunner (subconjunto .bat real)
    csharp/                  interpretador de subconjunto C# + ImmediateGui (Text/Button/Slider)
    wasm/                    runtime WASM real (módulo embutido, bench, SIMD)
    webgpu/                  info do adaptador + kernel de compute com readback/verificação
    reverse/                 parser PE/ELF/Mach-O, imports, strings, entropia, hex dump,
                               leitura de memória do binário (offset/RVA)
    optimizer/               otimização real dos dados locais c/ medição antes/depois
    git/                     WorkspaceStore (OPFS) + GitEngine (objetos SHA-1/deflate, clone via tarball);
                              o Vessie-Setup sincroniza a pasta escolhida p/ o workspace (uso obrigatório de pastas)
    node/                    NodeRuntime compatível em sandbox (Worker + host WASM) — NÃO é o binário Node oficial
    emulator/                V86Engine: PC x86 (v86/WASM) sob demanda via CDN + BIOS/imagem do usuário (.exe isolado não roda sem SO)
    deploy/                  workflow YAML do Pages + pré-voo (ambiente/base)

  chat/                        ChatManager (conversas; vazio ≠ iniciado), contextMemory
                               (memória compartilhada de pastas, RAG local, integrações/MCPs de UI)
  discovery/                   cliente Hugging Face (search/details/tree)
  downloads/                 DownloadManager (fila/concorrência/retomada)
  hardware/                  WebGPU/storage/heap + refresh leve (sem recriar device)
  models/                    ModelManager (registro IndexedDB + import p/ OPFS)
  storage/                   db.ts (IndexedDB) · StorageManager (OPFS: arquivos binários)
  security/                  urlGuard (allowlist de origens; sem portas secundárias)
  workers/                   download.worker · transformers.worker · sandbox.worker (JS/Node terminável via SandboxWorker)
  hooks/ utils/ constants/   utilitários (format/id)
  tests/                       Vitest: format, compat, loaders, providers, security,
                               conversations, contextMemory, cli, engines, mcpBridge, reverse
```

**Regra de camadas:** páginas/componentes são apresentação; **execução mora em `engines/`** (e em `downloads/`, `models/`, `storage/`, `hardware/`, `discovery/`, `chat/`). O terminal (`pages/Cli.tsx`) só monta o contexto e delega: `commandRunner` roteia → `CliEngine` executa nos módulos de `engines/`.

## 4. Contratos que não podem quebrar

- **InferenceEngine** (`engines/core/types.ts`): `initialize/loadModel/unloadModel/generate(messages, options, onToken)/abort/getStatus/dispose`. `generate` retorna `Promise<string>` com callbacks por token (streaming é via `onToken`).
- **Alvo de servidor local:** `provider::modelo::baseUrl` (legado `modelo|url` ainda é lido). Parse/display em `engines/providers/localProviders.ts` (`parseLocalTarget`, `displayModelName`).
- **Persistência:** metadados/histórico/downloads/settings → **IndexedDB** (`storage/db.ts`); arquivos de modelo → **OPFS** (`StorageManager`). Chaves `localStorage`: `vessie-local-provider`, `vessie-server-running`, `vessie-cli-fs`, `vessie-cli-mcp`, `vessie-folders`, `vessie-folder-memory`, `vessie-rag-docs`, `vessie-integrations`, `vessie-server-parallel`. Não renomear sem migração.
- **Formato `.VL`:** começa com `#VL1`; arquivos separados por `---FILE: caminho` … `---END` (ver `engines/loader/VlPackage.ts`).
- **MCP do site:** endpoint = `{origem-do-site}/mcp` (nunca localhost); ferramentas `vessie.status|models|chat|server|pages` em `engines/api/McpBridge.ts`; bridge in-page em `window.vessie.mcp.call`.
- **Conversa iniciada** = tem ≥1 mensagem (`isStartedConversation`). Vazias são limpas na inicialização e nunca aparecem na lista.

## 5. Fluxos principais (siga este desenho ao mexer)

- **Chat enviar:** `ChatPage.send` → cria conversa só no primeiro envio → monta contexto (memória da pasta + RAG se ligado) → `engineManager.generate` → adapter (WebLLM streaming / Worker Transformers / HTTP SSE do provedor) → tokens via `onToken` → salva mensagens (IndexedDB).
- **Carregar modelo:** Model Server (modal em portal) ou aba do topo → `EngineManager.loadModel` (descarrega outros, inicializa, confirma `loadedModelId`) → adapters. GGUF local **não** executa nos adapters do navegador: roteie para o provedor local.
- **Download:** Discover → `modelManager.registerCatalogModel` (IndexedDB) → `downloadManager.enqueueMany` → `download.worker` baixa em stream (Range se houver) escrevendo no OPFS → metadados atualizam a Library.
- **CLI:** `Cli.run` (trava de 1 comando por vez; sugestão inline no prompt) → `commandRunner.execCommand` → `CliEngine`/módulos de `engines/` (WASM, WebGPU kernel, C#, batch, reverse, optimizer, deploy, MCP). JS do usuário roda no `sandbox.worker`.
- **CLI/PC:** `Start-Desktop` **não existe mais** (desktop removido). O emulador roda **dentro do CLI**: `pc start` mostra a tela v86 abaixo do terminal (BIOS/imagem escolhidos ao ligar); `shutdown` encerra PC/VL/batch/gui, **descarrega o engine ativo** e reinicia a sessão do CLI limpa.
- **MCP:** mesmo site → bridge (`mcp call vessie.*`, `window.vessie.mcp`); servidor externo registrado → `McpClient` HTTP com diagnóstico (rede/CORS/timeout/HTTP/JSON-RPC separados). Nada de afirmar execução no “servidor” do Pages: ele é estático.

## 6. Receitas rápidas

- **Novo comando de terminal:** entrada em `COMMANDS` (`engines/cli/commandRunner.ts`) + caso no runner delegando ao `CliEngine`/módulo da pasta certa em `engines/` + termo em `engines/cli/suggest.ts` (`COMMAND_NAMES`/subcomandos) + teste em `src/tests/`.
- **Novo adapter de engine:** implementar `InferenceEngine` em `engines/adapters/`, registrar no `EngineManager`, expor no seletor do Model Server e documentar capacidades honestamente em `capabilities()`.
- **Nova aba:** `AppPage` (`src/types`) + `ROUTES` (`AppContext`) + item na Sidebar + caso no `App.tsx` + página em `src/pages/`.
- **Nova ferramenta MCP do site:** definir em `MCP_TOOLS` e tratar em `handleMcpCall` (`engines/api/McpBridge.ts`) — o Prompt Master e o manifesto herdam automaticamente.
- **Novo formato de análise (reverse):** estender `engines/reverse/PeParser.ts` mantendo a interface `BinaryInfo` e cobrir com teste sintético (buffer montado à mão, como em `src/tests/reverse.test.ts`).

## 7. Armadilhas conhecidas

- **OPFS:** `createSyncAccessHandle` só em Worker (download); na thread principal usa-se `createWritable`. Nunca carregar arquivo gigante inteiro em RAM (`Blob`/`arrayBuffer` de modelo).
- **Hash routing** é proposital (Pages sem rewrite): nunca trocar para History API sem fallback de deploy.
- **Refresh periódico** de métricas deve ser **leve** (`getLightHardwareInfo`): recriar device WebGPU a cada refresh causa flicker/tela preta.
- **WebGPU** indisponível ≠ app quebrado: Transformers.js cai para WASM; WebLLM exige GPU — sempre diagnostique (`gpu` no CLI / Model Server).
- **CORS** é restrição do navegador: servidor local precisa aceitar a origem; mensagens devem distinguir isso de “servidor desligado”.
- **Pasta travada no Windows** (`EBUSY`/“em uso por outro processo”) ao mover/apagar diretórios: geralmente é o Vite em execução segurando a pasta — reinicie o dev server.

## 8. Checklist de “pronto”

- [ ] Funciona de ponta a ponta sem simulação (caminho feliz **e** erro visível tratado)
- [ ] `npm run build` verde (TS sem erros)
- [ ] `npm run test` verde (teste novo/atualizado quando mudar comportamento)
- [ ] Se mudou contrato/estrutura/comando: atualizar este `AGENTS.md` **e** o `README.md`
- [ ] Nenhuma afirmação falsa ao usuário (modelo carregado, execução, limites)
