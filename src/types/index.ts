export type ModelFormat = 'gguf' | 'onnx' | 'safetensors' | 'mlc' | 'unknown';
export type ModelTask = 'text-generation' | 'embeddings' | 'vision' | 'audio' | 'multimodal' | 'other';

export interface HFModelFile {
  rfilename: string;
  size?: number;
  lfs?: { size?: number; oid?: string; sha256?: string };
}

export interface HFModel {
  id: string;
  modelId?: string;
  author?: string;
  sha?: string;
  lastModified?: string;
  downloads?: number;
  likes?: number;
  tags?: string[];
  pipeline_tag?: string;
  library_name?: string;
  gated?: boolean | string;
  siblings?: HFModelFile[];
  cardData?: { license?: string; language?: string | string[]; pipeline_tag?: string };
  description?: string;
}

export interface CatalogModel {
  id: string; // huggingface repo id
  name: string;
  author: string;
  description: string;
  pipelineTag: string;
  tags: string[];
  downloads: number;
  likes: number;
  lastModified: string;
  license: string;
  files: CatalogFile[];
  totalSize: number;
  formats: ModelFormat[];
  compatibility: CompatibilityReport;
}

export interface CatalogFile {
  name: string;
  size: number;
  downloadUrl: string;
  format: ModelFormat;
  quantization?: string;
  sha256?: string;
}

export interface CompatibilityReport {
  status: 'compatible' | 'limited' | 'not_recommended' | 'unsupported' | 'unknown';
  reasons: string[];
  supportedEngines: string[];
  recommendedEngine?: string;
  estimatedMemoryGB?: number;
  storageNeededGB?: number;
}

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'verifying';

export interface DownloadTask {
  id: string;
  modelId: string;
  fileName: string;
  url: string;
  totalBytes: number;
  downloadedBytes: number;
  speed: number; // bytes/sec
  progress: number; // 0-100
  status: DownloadStatus;
  error?: string;
  createdAt: number;
  updatedAt: number;
  supportsRange?: boolean;
  etag?: string;
  sha256?: string;
  tempFileKey?: string; // OPFS key
}

export interface InstalledModel {
  id: string; // model repo id
  name: string;
  author: string;
  pipelineTag: string;
  format: ModelFormat;
  files: InstalledFile[];
  totalSize: number;
  installedAt: number;
  lastUsedAt?: number;
  favorite?: boolean;
  source: 'huggingface' | 'imported';
  license?: string;
  description?: string;
  // for webllm built-in models we may not have local files
  builtin?: boolean;
  webllmModelId?: string;
}

export interface InstalledFile {
  name: string;
  size: number;
  storageKey: string; // OPFS path/key
  quantization?: string;
  sha256?: string;
  downloadedAt: number;
}

export type ModelStatus = 'not-installed' | 'downloading' | 'downloaded' | 'checking' | 'loading' | 'loaded' | 'generating' | 'unloading' | 'error';

export type EngineLifecycle =
  | 'uninitialized' | 'initializing' | 'ready' | 'loading' | 'loaded' | 'generating' | 'unloading' | 'error' | 'disposed';

export interface EngineStatus {
  id: string;
  name: string;
  ready: boolean;
  busy: boolean;
  lifecycle?: EngineLifecycle;
  loadedModelId?: string;
  error?: string;
  progress?: { text: string; progress?: number };
  capabilities: EngineCapabilities;
}

export interface EngineCapabilities {
  formats: ModelFormat[];
  tasks: ModelTask[];
  streaming: boolean;
  requiresWebGPU: boolean;
  supportsWorker: boolean;
  notes: string[];
}

export interface GenerationOptions {
  temperature?: number;
  topP?: number;
  topK?: number;
  maxTokens?: number;
  repetitionPenalty?: number;
  stopSequences?: string[];
  seed?: number;
  stream?: boolean;
  systemPrompt?: string;
}

export interface ChatAttachment {
  kind: 'file' | 'image' | 'model';
  name: string;
  size: number;
  dataUrl?: string;
  textExcerpt?: string;
}

export interface ChatMessage {
  id: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  createdAt: number;
  attachments?: ChatAttachment[];
  meta?: { tokensPerSecond?: number; totalTokens?: number; latencyMs?: number; aborted?: boolean };
}

export interface Conversation {
  id: string;
  title: string;
  folder?: string;
  modelId?: string;
  engineId?: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
  systemPrompt: string;
  settings: GenerationOptions;
}

export interface HardwareInfo {
  webgpu: {
    available: boolean;
    adapterName?: string;
    features?: string[];
    limits?: Record<string, number>;
    isFallbackAdapter?: boolean;
    error?: string;
  };
  storage: { usage: number; quota: number; persisted: boolean };
  memory: { jsHeapUsed?: number; jsHeapLimit?: number; deviceMemoryGB?: number };
  cores: number;
  platform: string;
  userAgent: string;
  crossOriginIsolated: boolean;
}

export interface AppSettings {
  theme: 'dark' | 'light';
  language: 'pt-BR' | 'en';
  defaultTemperature: number;
  defaultTopP: number;
  defaultMaxTokens: number;
  defaultContextLength: number;
  maxConcurrentDownloads: number;
  telemetryEnabled: false;
  persistHistory: boolean;
  showAdvancedMetrics: boolean;
}

export type AppPage = 'chat' | 'model-server' | 'library' | 'lm-link' | 'model-search' | 'cli';

export interface ActivityEvent {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
  detail?: string;
  createdAt: number;
  source?: string;
}
