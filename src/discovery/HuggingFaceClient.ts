import type { HFModel, CatalogModel, CatalogFile, ModelFormat, CompatibilityReport } from '../types';
import { prebuiltAppConfig } from '@mlc-ai/web-llm';

const HF_API = 'https://huggingface.co/api/models';

export interface SearchParams {
  query?: string;
  author?: string;
  pipelineTag?: string;
  filter?: string;
  sort?: 'downloads' | 'likes' | 'lastModified' | 'trendingScore';
  direction?: -1 | 1;
  limit?: number;
  full?: boolean;
}

function detectFormat(name: string): ModelFormat {
  const lower = name.toLowerCase();
  if (lower.endsWith('.gguf')) return 'gguf';
  if (lower.endsWith('.onnx')) return 'onnx';
  if (lower.endsWith('.safetensors')) return 'safetensors';
  if (lower.includes('mlc') || lower.endsWith('.mlc')) return 'mlc';
  // also detect by folder naming patterns
  if (lower.includes('.gguf.')) return 'gguf';
  return 'unknown';
}

function detectQuantization(name: string): string | undefined {
  const lower = name.toLowerCase();
  const patterns = [
    /q[2-8]_[0-9a-z_]+/i, /iq[1-4]_[a-z0-9_]+/i, /int[48]/i, /fp16/i, /bf16/i, /fp32/i, /q4f16/i, /q4f32/i, /q0f16/i, /q0f32/i,
  ];
  for (const p of patterns) {
    const m = lower.match(p);
    if (m) return m[0].toUpperCase();
  }
  return undefined;
}

function fileSize(f: { size?: number; lfs?: { size?: number } }): number {
  return f.lfs?.size ?? f.size ?? 0;
}

export function analyzeCompatibility(model: { tags?: string[]; pipeline_tag?: string; files: CatalogFile[]; library_name?: string }, webgpuAvailable: boolean): CompatibilityReport {
  const tags = (model.tags || []).map(t => t.toLowerCase());
  const formats = new Set(model.files.map(f => f.format));
  const supportedEngines: string[] = [];
  const reasons: string[] = [];
  let recommendedEngine: string | undefined;

  const mlcTagged = tags.includes('mlc-llm') || tags.includes('webllm') || formats.has('mlc') || model.library_name === 'mlc-llm';
  const repoName = ((model as any).id || (model as any).modelId || '').split('/').pop()?.toLowerCase() || '';
  const inWebLlmList = prebuiltAppConfig.model_list.some(m => m.model_id.toLowerCase() === repoName || m.model_id.toLowerCase() === ((model as any).id || '').toLowerCase());
  const isMLC = mlcTagged && inWebLlmList;
  const hasGGUF = formats.has('gguf');
  const hasOnnx = formats.has('onnx');
  const hasSafetensors = formats.has('safetensors');
  const pipeline = (model.pipeline_tag || '').toLowerCase();

  // WebLLM: works with prebuilt MLC models (in webllm model list) or MLC-format. In practice browser webllm needs MLC-compiled models.
  if (mlcTagged && !inWebLlmList) {
    reasons.push('Marcado como MLC, mas este modelo não está na lista de pré-compilados do WebLLM — não tratamos como executável automaticamente.');
  }
  if (isMLC) {
    supportedEngines.push('webllm');
    recommendedEngine = 'webllm';
    reasons.push('Modelo marcado como MLC/WebLLM (compatível com WebLLM quando houver build MLC).');
  }

  // Transformers.js: ONNX models are the main target
  if (hasOnnx) {
    supportedEngines.push('transformers');
    if (!recommendedEngine) recommendedEngine = 'transformers';
    reasons.push('Arquivos ONNX detectados (compatível com Transformers.js para tarefas suportadas).');
  }

  // GGUF is NOT natively runnable by webllm/transformers.js in-browser in general
  if (hasGGUF) {
    reasons.push('GGUF detectado: não há engine GGUF/WASM integrada neste build. Pode ser armazenado/gerenciado, mas execução GGUF local não é suportada aqui.');
  }
  if (hasSafetensors && !isMLC && !hasOnnx) {
    reasons.push('Safetensors sem build MLC/ONNX: não executável diretamente neste navegador sem conversão prévia.');
  }

  if (supportedEngines.length === 0 && !hasGGUF && !hasSafetensors) {
    // Some tasks can run with transformers.js prebuilt models by model id even without seeing onnx in siblings listing (sometimes)
    if (pipeline && ['text-generation', 'feature-extraction', 'fill-mask', 'text-classification', 'token-classification', 'question-answering', 'summarization', 'translation', 'automatic-speech-recognition', 'image-classification', 'object-detection', 'image-to-text'].includes(pipeline)) {
      reasons.push('Nenhum arquivo ONNX/MLC explícito listado; pode funcionar via Transformers.js se o repositório tiver ONNX disponível em convenção padrão.');
      supportedEngines.push('transformers');
      recommendedEngine = 'transformers';
    }
  }

  const totalBytes = model.files.reduce((s, f) => s + (f.size || 0), 0);
  const estimatedMemoryGB = totalBytes > 0 ? +(totalBytes / (1024 ** 3) * 1.2).toFixed(2) : undefined;

  let status: CompatibilityReport['status'] = 'unknown';
  if (supportedEngines.length === 0) {
    status = hasGGUF || hasSafetensors ? 'unsupported' : 'unknown';
  } else if (isMLC) {
    status = webgpuAvailable ? 'compatible' : 'limited';
    if (!webgpuAvailable) reasons.push('WebGPU indisponível: WebLLM pode não inicializar.');
  } else if (supportedEngines.includes('transformers')) {
    status = webgpuAvailable ? 'compatible' : 'limited';
    if (!webgpuAvailable) reasons.push('WebGPU indisponível: Transformers.js pode usar WASM (mais lento) quando suportado.');
  }

  if (estimatedMemoryGB && estimatedMemoryGB > 8) {
    if (status === 'compatible') status = 'limited';
    reasons.push(`Tamanho estimado alto (~${estimatedMemoryGB} GB): pode exceder memória/armazenamento do navegador.`);
  }

  return { status, reasons, supportedEngines, recommendedEngine, estimatedMemoryGB };
}

export function mapHFModel(raw: HFModel, webgpuAvailable: boolean): CatalogModel {
  const siblings = raw.siblings || [];
  const files: CatalogFile[] = siblings.map((s) => {
    const size = fileSize(s);
    const name = s.rfilename;
    return {
      name,
      size,
      downloadUrl: `https://huggingface.co/${raw.id}/resolve/main/${encodeURIComponent(name).replace(/%2F/g, '/')}`,
      format: detectFormat(name),
      quantization: detectQuantization(name),
      sha256: s.lfs?.sha256,
    };
  }).filter(f => !f.name.startsWith('.') && !f.name.endsWith('.md') && f.name !== 'config.json' && f.name !== 'tokenizer.json' && f.name !== 'tokenizer_config.json' && f.name !== 'generation_config.json' && f.name !== 'preprocessor_config.json');

  const totalSize = files.reduce((s, f) => s + f.size, 0);
  const formats = [...new Set(files.map(f => f.format).filter(f => f !== 'unknown'))] as ModelFormat[];
  const tags = raw.tags || [];
  const pipelineTag = raw.pipeline_tag || raw.cardData?.pipeline_tag || tags.find(t => ['text-generation','feature-extraction','automatic-speech-recognition','image-classification','image-to-text'].includes(t)) || 'other';

  const compat = analyzeCompatibility({ tags, pipeline_tag: pipelineTag, files, library_name: raw.library_name, id: raw.id } as any, webgpuAvailable);

  return {
    id: raw.id,
    name: raw.id.split('/').pop() || raw.id,
    author: raw.author || raw.id.split('/')[0] || 'unknown',
    description: (raw as any).description || tags.slice(0, 6).join(', ') || 'Sem descrição disponível na listagem.',
    pipelineTag,
    tags,
    downloads: raw.downloads || 0,
    likes: raw.likes || 0,
    lastModified: raw.lastModified || '',
    license: (raw.cardData?.license as string) || tags.find(t => t.startsWith('license:'))?.replace('license:', '') || '—',
    files,
    totalSize,
    formats,
    compatibility: compat,
  };
}

export async function searchModels(params: SearchParams, webgpuAvailable: boolean): Promise<CatalogModel[]> {
  const url = new URL(HF_API);
  if (params.query) url.searchParams.set('search', params.query);
  if (params.author) url.searchParams.set('author', params.author);
  if (params.pipelineTag) url.searchParams.set('pipeline_tag', params.pipelineTag);
  if (params.filter) url.searchParams.set('filter', params.filter);
  if (params.sort) url.searchParams.set('sort', params.sort);
  url.searchParams.set('direction', String(params.direction ?? -1));
  url.searchParams.set('limit', String(params.limit ?? 20));
  url.searchParams.set('full', params.full ? 'true' : 'false');

  const res = await fetch(url.toString(), { headers: { 'Accept': 'application/json' } });
  if (!res.ok) throw new Error(`Hugging Face API: ${res.status} ${res.statusText}`);
  const data = (await res.json()) as HFModel[];
  return data.map(m => mapHFModel(m, webgpuAvailable));
}

export async function getModelDetails(repoId: string, webgpuAvailable: boolean): Promise<CatalogModel> {
  const url = `https://huggingface.co/api/models/${repoId}?blobs=true`;
  const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
  if (!res.ok) throw new Error(`Hugging Face API: ${res.status} ${res.statusText}`);
  const data = (await res.json()) as HFModel;
  data.id = data.id || data.modelId || repoId;
  return mapHFModel(data, webgpuAvailable);
}

export async function listRepoFiles(repoId: string): Promise<CatalogFile[]> {
  // tree API gives sizes reliably
  const url = `https://huggingface.co/api/models/${repoId}/tree/main?recursive=true`;
  const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
  if (!res.ok) throw new Error(`Hugging Face tree API: ${res.status} ${res.statusText}`);
  const items = (await res.json()) as Array<{ path: string; type: string; size?: number; lfs?: { size?: number; oid?: string; sha256?: string } }>;
  return items
    .filter(i => i.type === 'file')
    .map(i => ({
      name: i.path,
      size: i.lfs?.size ?? i.size ?? 0,
      downloadUrl: `https://huggingface.co/${repoId}/resolve/main/${encodeURIComponent(i.path).replace(/%2F/g, '/')}`,
      format: detectFormat(i.path),
      quantization: detectQuantization(i.path),
      sha256: i.lfs?.sha256,
    }));
}

