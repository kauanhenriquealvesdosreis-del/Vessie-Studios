import type { ChatMessage, EngineCapabilities, EngineStatus, GenerationOptions } from '../../types';

export interface InferenceEngine {
  id: string;
  name: string;
  initialize(): Promise<void>;
  loadModel(modelId: string, options?: { onProgress?: (p: { text: string; progress?: number }) => void }): Promise<void>;
  unloadModel(): Promise<void>;
  generate(messages: ChatMessage[], options: GenerationOptions, onToken?: (token: string) => void): Promise<string>;
  abort(): void;
  getStatus(): EngineStatus;
  dispose(): Promise<void>;
  listBuiltinModels?(): Promise<Array<{ id: string; name: string; sizeBytes?: number; quantization?: string; family?: string }>>;
}
