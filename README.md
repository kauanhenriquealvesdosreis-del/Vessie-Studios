# Vessie AI Studio

Plataforma web local para descobrir, baixar, gerenciar e executar modelos de IA no navegador (browser-only).

## Stack
- React + Vite + TypeScript
- Web Workers (download / inferência Transformers.js)
- IndexedDB (`idb`) para metadados/config/histórico
- OPFS (Origin Private File System) para arquivos de modelos
- WebGPU (quando disponível) + fallback WASM (Transformers.js)

## O que é real nesta versão
- **Discover (Hugging Face):** busca real via `https://huggingface.co/api/models` e detalhes via API do repo/árvore de arquivos.
- **Download manager:** fila, progresso, pausa/retomada/cancelamento, escrita incremental em OPFS, persistência de estado no IndexedDB, recuperação de downloads interrompidos (marcados como pausados ao reiniciar).
- **Storage:** metadados em IndexedDB, arquivos em OPFS, estimativa de quota (`navigator.storage.estimate`) e pedido de persistência (`navigator.storage.persist`).
- **Hardware:** detecção real de WebGPU (`navigator.gpu`), info de storage/memória JS limitada pelo navegador.
- **Engines:**
  - **WebLLM (MLC):** carrega modelos pré-compilados do WebLLM (WebGPU). Streaming real.
  - **Transformers.js:** roda em Web Worker, tenta WebGPU e faz fallback para WASM quando possível (modelos ONNX compatíveis).
- **Chat:** conversas persistidas, streaming, stop, system prompt e parâmetros.
- **Developer:** playground local + logs de atividade.
- **Import local:** importa arquivos de modelo para OPFS.

## Limitações honestas
- 100% no navegador: **não há backend próprio** e **não há endpoint HTTP local embutido**. Para debug local existe `window.vessie`.
- **GGUF não é executado** pelos engines WebLLM/Transformers.js neste app (pode ser armazenado/gerenciado, mas execução GGUF requer runtime específico não integrado aqui).
- Compatibilidade de modelo é heurística + verificação de runtime; não é garantia de execução.
- VRAM/RAM total não são expostas de forma confiável pela Web API.
- Retomada de download depende de suporte a HTTP Range no servidor e de dados parciais no OPFS.

## Instalação
```bash
npm install
```

## Desenvolvimento
```bash
npm run dev
```

## Build
```bash
npm run build
```

## Testes
```bash
npm run test
```

## Estrutura (principal)
```text
src/
  components/layout/      # Sidebar, Topbar, StatusBar
  pages/                  # Dashboard, Discover, MyModels, Chat, Runtime, Developer, Settings
  contexts/               # AppContext (estado global)
  core/                   # EventBus
  discovery/              # HuggingFaceClient
  downloads/              # DownloadManager
  engines/                # WebLLMAdapter, TransformersAdapter, EngineManager
  hardware/               # HardwareManager
  models/                # ModelManager
  chat/                   # ChatManager
  storage/                # db (IndexedDB) + StorageManager (OPFS)
  workers/                # download.worker.ts, transformers.worker.ts
  types/                  # Tipos
  utils/                  # format/id helpers
  tests/                  # Vitest
```

## Solução de problemas
- **WebGPU indisponível:** use Chrome/Edge atualizado com GPU habilitada. O app mostrará diagnóstico.
- **Falha ao carregar modelo WebLLM:** confirme WebGPU e tente um modelo menor pré-compilado.
- **Falha no Transformers.js:** tente um modelo ONNX menor (ex.: `Xenova/distilgpt2`).
- **Quota insuficiente:** remova modelos/arquivos no My Models ou libere espaço do navegador.
- **Download pausado após fechar aba:** reabra o app e clique em Retomar (se o servidor suportar Range).
