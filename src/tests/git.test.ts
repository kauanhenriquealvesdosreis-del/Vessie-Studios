import { describe, it, expect } from 'vitest';
import { blobHash, diffLines, parseTar } from '../engines/git/GitEngine';
import { nodeVersionLines } from '../engines/node/NodeRuntime';

function buildTar(): ArrayBuffer {
  const buf = new ArrayBuffer(2048);
  const u8 = new Uint8Array(buf);
  const enc = new TextEncoder();
  const name = 'repo-main/readme.txt';
  u8.set(enc.encode(name), 0);
  u8.set(enc.encode('0000644\0'), 100);
  u8.set(enc.encode('0000000\0'), 108);
  u8.set(enc.encode('0000000\0'), 116);
  u8.set(enc.encode('5\0'.padStart(12, '0')), 124);
  u8[156] = '0'.charCodeAt(0);
  u8.set(enc.encode('ustar\0'), 257);
  u8.set(enc.encode('hello'), 512);
  return buf;
}

describe('GitEngine (pure core)', () => {
  it('hash de blob bate com o vetor conhecido do git ("hello\\n")', async () => {
    expect(await blobHash('hello\n')).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  });

  it('parseTar lê nome+tamanho+conteúdo (ustar)', () => {
    const files = parseTar(buildTar());
    expect(files.length).toBe(1);
    expect(files[0].path).toBe('repo-main/readme.txt');
    expect(new TextDecoder().decode(files[0].content)).toBe('hello');
  });

  it('diffLines marca -/+', () => {
    const d = diffLines('a\nb\nc', 'a\nx\nc', 'f.txt');
    expect(d[0]).toContain('diff --git');
    expect(d).toContain('-b');
    expect(d).toContain('+x');
    expect(d).toContain(' c');
  });
});

describe('NodeRuntime (compat)', () => {
  it('declara honestamente não ser o binário oficial', () => {
    const lines = nodeVersionLines().join('\n');
    expect(lines).toContain('compatível');
    expect(lines).toContain('NÃO é o binário Node.js oficial');
  });
});
