import { describe, it, expect } from 'vitest';
import { analyzeCompatibility } from '../discovery/HuggingFaceClient';

describe('analyzeCompatibility', () => {
  it('marks gguf-only as unsupported for built-in engines', () => {
    const r = analyzeCompatibility({ tags: ['gguf'], pipeline_tag: 'text-generation', files: [{ name: 'm.gguf', size: 1, downloadUrl: 'x', format: 'gguf' }] }, true);
    expect(r.supportedEngines.length).toBe(0);
    expect(['unsupported','unknown']).toContain(r.status);
  });

  it('marks onnx as transformers-compatible', () => {
    const r = analyzeCompatibility({ tags: ['onnx'], pipeline_tag: 'text-generation', files: [{ name: 'model.onnx', size: 1, downloadUrl: 'x', format: 'onnx' }] }, true);
    expect(r.supportedEngines).toContain('transformers');
  });
});
