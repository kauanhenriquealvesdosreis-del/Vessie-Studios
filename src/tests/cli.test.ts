import { describe, it, expect } from 'vitest';
import { tokenize } from '../engines/cli/commandRunner';
import { isDir, listAllDirs, listDir, mkdir, normalizePath, readFile, removePath, seedFs, writeFile } from '../engines/cli/virtualFs';
import { compressTextToBase64, decompressBase64ToText, instantiateWasmAdd, minifyText } from '../engines/cli/systemInfo';
import { buildSuggestions } from '../engines/cli/suggest';
import { consoleHelpLines, filterConsoleLines } from '../engines/cli/ConsoleBridge';

describe('tokenize', () => {
  it('respeita aspas', () => {
    expect(tokenize('echo "ola mundo" arquivo')).toEqual(['echo', 'ola mundo', 'arquivo']);
  });
});

describe('virtualFs', () => {
  it('normaliza caminhos e lista diretórios', () => {
    let fs = writeFile({}, '/a/b.txt', 'x');
    fs = mkdir(fs, '/a/sub');
    expect(normalizePath('/a', '../a/b.txt')).toBe('/a/b.txt');
    expect(isDir(fs, '/a')).toBe(true);
    expect(listDir(fs, '/a').sort()).toEqual(['b.txt', 'sub/']);
    expect(readFile(fs, '/a/b.txt')).toBe('x');
    expect(readFile(removePath(fs, '/a/sub'), '/a/sub/')).toBeUndefined();
  });
});

describe('VFS Linux semeado', () => {
  it('tem a árvore de pastas de um OS (home/etc/proc/tmp…)', () => {
    const fs = seedFs();
    const dirs = listAllDirs(fs);
    for (const d of ['/', '/home/', '/home/user/', '/etc/', '/proc/', '/tmp/', '/usr/bin/', '/saida/']) {
      expect(dirs).toContain(d);
    }
    expect(readFile(fs, '/etc/os-release')).toContain('VessieOS');
    expect(listDir(fs, '/home')).toContain('user/');
    expect(listDir(fs, '/')).toContain('etc/');
  });
});

describe('wasm', () => {
  it('instancia módulo WASM real e soma', async () => {
    const add = await instantiateWasmAdd();
    expect(add(20, 22)).toBe(42);
    expect(add(-5, 5)).toBe(0);
  });
});

describe('console do DevTools (bridge)', () => {
  it('documenta vessie.cli / aliases', () => {
    const lines = consoleHelpLines().join('\n');
    expect(lines).toContain('vessie.cli("help")');
    expect(lines).toContain('vessie.mcp.call');
    expect(lines).toContain('namespace vessie.*');
  });

  it('filtra linhas do console por texto', () => {
    const lines = [{ text: 'git status' }, { text: 'ola mundo' }, { text: 'GIT log' }];
    expect(filterConsoleLines(lines, 'git').map(l => l.text)).toEqual(['git status', 'GIT log']);
    expect(filterConsoleLines(lines, '').length).toBe(3);
  });
});

describe('previsão de comando', () => {
  it('prevê comando pelo prefixo', () => {
    const s = buildSuggestions('ser', { history: [], paths: [] });
    expect(s.some(x => x.text === 'server')).toBe(true);
  });
  it('prevê subcomandos no contexto', () => {
    expect(buildSuggestions('server st', { history: [], paths: [] }).map(x => x.text)).toContain('server start');
    expect(buildSuggestions('kernel run s', { history: [], paths: [] }).map(x => x.text)).toContain('kernel run sum');
    expect(buildSuggestions('open mod', { history: [], paths: [] }).map(x => x.text)).toContain('open model-server');
  });
  it('prevê caminhos do FS virtual', () => {
    const s = buildSuggestions('cat rea', { history: [], paths: ['readme.txt', 'notas.txt'] });
    expect(s.map(x => x.text)).toContain('cat readme.txt');
  });
  it('prevê pelo histórico (comando inteiro e campo vazio)', () => {
    expect(buildSuggestions('ai ol', { history: ['ai olá mundo'], paths: [] }).map(x => x.text)).toContain('ai olá mundo');
    expect(buildSuggestions('', { history: ['ls', 'ai oi'], paths: [] })[0].text).toBe('ai oi');
  });
});

describe('compressão', () => {
  it('gzip roundtrip', async () => {
    const { base64, bytes } = await compressTextToBase64('motor nao liga '.repeat(50));
    expect(bytes).toBeGreaterThan(0);
    expect(await decompressBase64ToText(base64)).toBe('motor nao liga '.repeat(50));
  });
  it('minify json', () => {
    expect(minifyText('{ "a" : 1 }', 'json')).toBe('{"a":1}');
  });
});
