import { describe, it, expect } from 'vitest';
import { analyzeCode, kindFromPath } from '../engines/optimizer/OptimizeEngine';
import { V86_LIB_URL, V86_WASM_URL, SEABIOS_URL } from '../engines/emulator/V86Engine';

describe('optimize code (análise via API/engine)', () => {
  it('JS válido: parseia, conta logs e reduz', () => {
    const src = 'console.log("a");   // comentário\n\n\nconsole.log("b");';
    const r = analyzeCode(src, 'js');
    expect(r.lines.join('\n')).toContain('sintaxe JS: OK');
    expect(r.optimized.length).toBeLessThan(src.length);
    expect(r.optimized).not.toContain('comentário');
  });

  it('JS inválido: reporta erro de sintaxe sem lançar', () => {
    const r = analyzeCode('const x = ;', 'js');
    expect(r.lines.join('\n')).toContain('sintaxe JS: ERRO');
  });

  it('C#: balanceamento de chaves e batch: comandos usados', () => {
    expect(analyzeCode('class A { void M() { } }', 'csharp').lines.join('\n')).toContain('balanceadas');
    expect(analyzeCode('@echo off\necho oi\ncls', 'batch').lines.join('\n')).toContain('echo');
    expect(kindFromPath('jogo/main.cs')).toBe('csharp');
    expect(kindFromPath('run.bat')).toBe('batch');
  });
});

describe('emulador v86 (assets)', () => {
  it('aponta para lib/wasm/bios verificáveis via CDN', () => {
    expect(V86_LIB_URL).toContain('cdn.jsdelivr.net/npm/v86@');
    expect(V86_WASM_URL).toContain('v86.wasm');
    expect(SEABIOS_URL).toContain('raw.githubusercontent.com/copy/v86/master/bios/seabios.bin');
  });
});
