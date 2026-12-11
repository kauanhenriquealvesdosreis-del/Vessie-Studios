import { describe, it, expect } from 'vitest';
import { Sha256, sha256Hex } from '../downloads/sha256';
import { compactHistory } from '../chat/ChatManager';
import { chunkText, searchChunks } from '../chat/contextMemory';
import { parseVlPackage } from '../engines/loader/VlPackage';
import type { ChatMessage } from '../types';

describe('SHA-256 incremental (downloads)', () => {
  it('vetores conhecidos (vazio e abc)', () => {
    expect(sha256Hex(new Uint8Array(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('incremental em pedaços equivale ao cálculo único', () => {
    const data = new TextEncoder().encode('motor nao liga quando esta frio '.repeat(200));
    const h = new Sha256();
    for (let i = 0; i < data.length; i += 37) h.update(data.subarray(i, i + 37));
    expect(h.hex()).toBe(sha256Hex(data));
  });

  it('reset() reinicia o hash (retomada do zero após Range inválido)', () => {
    const h = new Sha256();
    h.update(new TextEncoder().encode('prefixo antigo que sera descartado'));
    h.reset();
    h.update(new TextEncoder().encode('abc'));
    expect(h.hex()).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('compactHistory', () => {
  const msg = (id: string, role: ChatMessage['role'], content: string, createdAt: number): ChatMessage => ({ id, role, content, createdAt });
  it('curto não compacta; longo mantém system+primeira pergunta+cauda', () => {
    const short = [msg('1', 'user', 'oi', 1), msg('2', 'assistant', 'ola', 2)];
    expect(compactHistory(short).map(m => m.id)).toEqual(['1', '2']);
    const long: ChatMessage[] = [msg('s', 'system', 'sistema', 0), msg('u1', 'user', 'primeira pergunta', 1)];
    for (let i = 0; i < 10; i++) long.push(msg(`m${i}`, i % 2 ? 'assistant' : 'user', 'x'.repeat(2000), 10 + i));
    const out = compactHistory(long, 5000);
    expect(out.some(m => m.content.includes('Histórico anterior compactado'))).toBe(true);
    expect(out.some(m => m.id === 'u1')).toBe(true);
    expect(out.length).toBeLessThan(long.length);
    const total = out.reduce((s, m) => s + m.content.length, 0);
    expect(total).toBeLessThanOrEqual(5000 + 2000);
  });
});

describe('RAG por chunks (lexical, não vetorial)', () => {
  it('divide com overlap e recupera com fonte', () => {
    const chunks = chunkText('a'.repeat(1700), 800, 150);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks[1].start).toBeGreaterThan(chunks[0].start);
    const hits = searchChunks('motor frio', [{ source: 'doc.txt', text: 'o motor nao liga quando esta frio demais para funcionar' }]);
    expect(hits[0]?.source).toBe('doc.txt');
    expect(hits[0]?.score).toBeGreaterThan(0);
  });
});

describe('VL saneado (anti-traversal/duplicados)', () => {
  it('rejeita .. e absolutos, deduplica mantendo o último', () => {
    const text = [
      '#VL1',
      '---FILE: ../segredo.txt', 'x',
      '---FILE: /absoluto.txt', 'y',
      '---FILE: ok.txt', 'versao1',
      '---FILE: ok.txt', 'versao2',
      '---END',
    ].join('\n');
    const parsed = parseVlPackage(text);
    expect(parsed.files.map(f => f.path)).toEqual(['ok.txt']);
    expect(parsed.files[0].content).toBe('versao2');
    expect(parsed.errors.length).toBeGreaterThanOrEqual(2);
  });
});
