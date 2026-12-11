import { describe, it, expect } from 'vitest';
import { formatBinaryReport, parseBinary, readBinaryMemory } from '../engines/reverse/PeParser';
import { entropyBytes, extractStrings, hexDump } from '../engines/reverse/BinaryInspector';
import { dedupeList } from '../chat/contextMemory';
import { parseJsonRpcPayload } from '../engines/api/McpClient';

function buildMinimalPE(): ArrayBuffer {
  const buf = new ArrayBuffer(0x2400);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  u8[0] = 0x4d; u8[1] = 0x5a; // MZ
  dv.setUint32(0x3c, 0x80, true);
  u8.set([0x50, 0x45, 0, 0], 0x80); // PE\0\0
  const coff = 0x84;
  dv.setUint16(coff, 0x8664, true);
  dv.setUint16(coff + 2, 1, true);
  dv.setUint16(coff + 16, 224, true);
  const opt = coff + 20;
  dv.setUint16(opt, 0x10b, true);
  dv.setUint32(opt + 16, 0x1000, true);
  dv.setUint32(opt + 92, 16, true);
  dv.setUint32(opt + 96 + 8, 0x1100, true); // import dir RVA
  const sec = opt + 224;
  u8.set([...new TextEncoder().encode('.text')], sec);
  dv.setUint32(sec + 8, 0x2000, true);
  dv.setUint32(sec + 12, 0x1000, true);
  dv.setUint32(sec + 16, 0x2000, true);
  dv.setUint32(sec + 20, 0x200, true);
  // descriptor em RVA 0x1100 -> arquivo 0x300: OFT 0x1200, Name 0x1300, FT 0x1200
  dv.setUint32(0x300, 0x1200, true);
  dv.setUint32(0x300 + 12, 0x1300, true);
  dv.setUint32(0x300 + 16, 0x1200, true);
  // thunk em RVA 0x1200 -> arquivo 0x400
  dv.setUint32(0x400, 0x1400, true);
  dv.setUint32(0x404, 0, true);
  // dll name em RVA 0x1300 -> arquivo 0x500
  u8.set(new TextEncoder().encode('KERNEL32.dll\0'), 0x500);
  // hint/name em RVA 0x1400 -> arquivo 0x600
  u8.set(new TextEncoder().encode('ExitProcess\0'), 0x602);
  u8.set(new TextEncoder().encode('ola mundo testemunha\0'), 0x700);
  return buf;
}

describe('engenharia reversa: parser PE', () => {
  it('lê máquina, seção, imports e entry point', () => {
    const info = parseBinary(buildMinimalPE());
    expect(info.kind).toBe('pe');
    expect(info.machine).toBe('x86-64');
    expect(info.entryPoint).toBe(0x1000);
    expect(info.sections[0]?.name).toBe('.text');
    expect(info.imports[0]?.dll).toBe('KERNEL32.dll');
    expect(info.imports[0]?.functions).toContain('ExitProcess');
  });

  it('lê memória por RVA e por offset, com bounds', () => {
    const buf = buildMinimalPE();
    const info = parseBinary(buf);
    const viaRva = readBinaryMemory(buf, info, 0x1000, 2, 'rva');
    expect(viaRva?.length).toBe(2);
    expect(readBinaryMemory(buf, info, 0, 1, 'rva')?.[0]).toBe(0x4d); // cabeçalho MZ via RVA < 0x1000
    expect(readBinaryMemory(buf, info, 0xfffff, 16, 'rva')).toBeNull();
    const viaOff = readBinaryMemory(buf, info, 0, 2, 'offset');
    expect([...(viaOff || [])]).toEqual([0x4d, 0x5a]);
  });

  it('strings, entropia e relatório formatado', () => {
    const buf = buildMinimalPE();
    expect(extractStrings(buf, 5).some(s => s.includes('ola mundo testemunha'))).toBe(true);
    expect(entropyBytes(new Uint8Array([0, 0, 0, 0]))).toBe(0);
    expect(entropyBytes(new Uint8Array([0, 85, 170, 255]))).toBeGreaterThan(1.9);
    expect(hexDump(buf, 0, 16)[0]).toContain('00000000');
    expect(formatBinaryReport(parseBinary(buf), buf).join('\n')).toContain('KERNEL32.dll');
  });

  it('não-PE vira unknown com erro explicado', () => {
    const info = parseBinary(new TextEncoder().encode('texto qualquer').buffer as ArrayBuffer);
    expect(info.kind).toBe('unknown');
    expect(info.errors[0]).toContain('MZ');
  });
});

describe('optimizer (dedupe)', () => {
  it('remove duplicadas e vazias preservando ordem', () => {
    expect(dedupeList(['a', 'b', 'a', ' ', 'b', 'c'])).toEqual(['a', 'b', 'c']);
  });
});

describe('cliente MCP: parse de respostas', () => {
  it('aceita JSON puro e SSE', () => {
    expect((parseJsonRpcPayload('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}') as any).result.ok).toBe(true);
    const sse = 'data: {"jsonrpc":"2.0","id":1,"result":{"tools":[]}}';
    expect((parseJsonRpcPayload(sse) as any).result.tools).toEqual([]);
  });
});
