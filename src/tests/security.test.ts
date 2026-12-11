import { describe, it, expect } from 'vitest';
import { assertUrlAllowed, isUrlAllowed, validateProviderBaseUrl } from '../security/urlGuard';
import { pageFromHash, ROUTES } from '../contexts/AppContext';

const opts = { providerBaseUrl: 'http://localhost:11434/v1', appOrigin: 'http://localhost:5173' };

describe('URL Security', () => {
  it('permite origem do provedor selecionado, a do app e o Hugging Face', () => {
    expect(isUrlAllowed('http://localhost:11434/v1/chat/completions', opts)).toBe(true);
    expect(isUrlAllowed('http://localhost:5173/#/CLI', opts)).toBe(true);
    expect(isUrlAllowed('https://huggingface.co/api/models', opts)).toBe(true);
  });

  it('bloqueia porta secundária e origens fora do padrão', () => {
    expect(isUrlAllowed('http://localhost:1234/v1/models', opts)).toBe(false);
    expect(isUrlAllowed('http://localhost:9999/x', opts)).toBe(false);
    expect(isUrlAllowed('https://exemplo.com/x', opts)).toBe(false);
    expect(isUrlAllowed('http://user:pass@localhost:11434/v1', opts)).toBe(false);
    expect(isUrlAllowed('ftp://localhost:11434/x', opts)).toBe(false);
    expect(() => assertUrlAllowed('http://localhost:1234/v1/models', opts)).toThrow(/bloqueada/);
  });

  it('valida URL base do provedor', () => {
    expect(validateProviderBaseUrl('http://localhost:1234/v1/').ok).toBe(true);
    expect(validateProviderBaseUrl('http://user:pass@localhost:1234/v1').ok).toBe(false);
    expect(validateProviderBaseUrl('nao-e-url').ok).toBe(false);
  });
});

describe('hash routing por aba', () => {
  it('cada aba tem sua URL', () => {
    expect(ROUTES.cli).toBe('#/CLI');
    expect(ROUTES['model-server']).toBe('#/model-server');
    expect(pageFromHash('#/CLI')).toBe('cli');
    expect(pageFromHash('#/model-search')).toBe('model-search');
    expect(pageFromHash('#/library')).toBe('library');
    expect(pageFromHash('')).toBe('chat');
    expect(pageFromHash('#/rota-invalida')).toBe('chat');
  });
});
