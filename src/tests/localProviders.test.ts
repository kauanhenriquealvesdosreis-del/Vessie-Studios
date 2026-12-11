import { describe, it, expect } from 'vitest';
import { buildLocalTarget, displayModelName, parseLocalTarget, providerFromUrl } from '../engines/providers/localProviders';

describe('localProviders', () => {
  it('builds and parses v2 target per provider', () => {
    const t = buildLocalTarget('lmstudio', 'qwen2.5-3b', 'http://localhost:1234/v1/');
    expect(t).toBe('lmstudio::qwen2.5-3b::http://localhost:1234/v1');
    expect(parseLocalTarget(t)).toEqual({ provider: 'lmstudio', model: 'qwen2.5-3b', baseUrl: 'http://localhost:1234/v1' });
    expect(displayModelName(t)).toBe('qwen2.5-3b');
  });

  it('parses legacy model|url target', () => {
    expect(parseLocalTarget('llama3.2|http://localhost:11434/v1')).toEqual({ provider: 'ollama', model: 'llama3.2', baseUrl: 'http://localhost:11434/v1' });
  });

  it('infers provider from port', () => {
    expect(providerFromUrl('http://localhost:11434/v1')).toBe('ollama');
    expect(providerFromUrl('http://localhost:1234/v1')).toBe('lmstudio');
    expect(providerFromUrl('http://localhost:9999/v1')).toBe('custom');
  });
});
