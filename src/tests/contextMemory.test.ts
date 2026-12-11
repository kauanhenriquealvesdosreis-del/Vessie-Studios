import { describe, it, expect } from 'vitest';
import { searchTexts, getIntegrations } from '../chat/contextMemory';

describe('searchTexts (RAG)', () => {
  it('retorna linhas relevantes por palavra-chave', () => {
    const hits = searchTexts('o motor nao liga', ['o carro tem motor novo', 'a porta esta fechada', 'motor nao liga quando frio']);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].toLowerCase()).toContain('motor');
  });
  it('sem palavras relevantes retorna vazio', () => {
    expect(searchTexts('xyzabc', ['conteudo qualquer'])).toEqual([]);
  });
});

describe('getIntegrations', () => {
  it('expoe os plugins embutidos', () => {
    const ids = getIntegrations().map(p => p.id);
    expect(ids).toContain('js-code-sandbox');
    expect(ids).toContain('rag-v1');
  });
});
