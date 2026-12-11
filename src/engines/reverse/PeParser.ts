/* Parser PE (Windows .exe/.dll) + detecção ELF/Mach-O: análise estática real de binários selecionados. */

import { entropyBytes, extractStrings } from './BinaryInspector';

export interface PeSection {
  name: string; virtualSize: number; virtualAddress: number; rawSize: number; rawPtr: number; entropy: number;
}

export interface BinaryInfo {
  kind: 'pe' | 'elf' | 'mach-o' | 'unknown';
  machine?: string;
  entryPoint?: number;
  imageBase?: number;
  subsystem?: number;
  timestamp?: number;
  characteristics?: number;
  sections: PeSection[];
  imports: Array<{ dll: string; functions: string[] }>;
  size: number;
  errors: string[];
}

const MACHINES: Record<number, string> = {
  0x8664: 'x86-64', 0x14c: 'i386', 0x1c0: 'ARM', 0xaa64: 'ARM64', 0x200: 'IA-64',
};

function cstr(bytes: Uint8Array, offset: number, max = 256): string {
  let s = '';
  for (let i = offset; i < Math.min(bytes.length, offset + max); i++) {
    if (bytes[i] === 0) break;
    s += String.fromCharCode(bytes[i]);
  }
  return s;
}

function parseBinaryInner(buffer: ArrayBuffer): BinaryInfo {
  const bytes = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  const errors: string[] = [];
  const base: BinaryInfo = { kind: 'unknown', sections: [], imports: [], size: buffer.byteLength, errors };

  if (buffer.byteLength >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) {
    const is64 = bytes[4] === 2;
    const entry = is64 && buffer.byteLength >= 32 ? Number(dv.getBigUint64(24, true)) : buffer.byteLength >= 28 ? dv.getUint32(24, true) : undefined;
    return { ...base, kind: 'elf', machine: `ELF ${is64 ? '64' : '32'}`, entryPoint: entry };
  }
  const machoMagics = [0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe];
  if (buffer.byteLength >= 4 && machoMagics.includes(dv.getUint32(0, false))) {
    return { ...base, kind: 'mach-o', machine: 'Mach-O (32/64, endian misto)' };
  }
  if (buffer.byteLength < 64 || dv.getUint16(0, true) !== 0x5a4d) {
    errors.push('Assinatura MZ não encontrada — não é um PE32/PE32+ reconhecível (strings/entropia ainda disponíveis via memread/strings).');
    return base;
  }

  const peOff = dv.getUint32(0x3c, true);
  if (peOff + 24 > buffer.byteLength || bytes[peOff] !== 0x50 || bytes[peOff + 1] !== 0x45 || bytes[peOff + 2] !== 0 || bytes[peOff + 3] !== 0) {
    errors.push(`PE inválido em e_lfanew=0x${peOff.toString(16)}`);
    return base;
  }

  const coff = peOff + 4;
  const machineId = dv.getUint16(coff, true);
  const numSections = dv.getUint16(coff + 2, true);
  const timestamp = dv.getUint32(coff + 4, true);
  const optSize = dv.getUint16(coff + 16, true);
  const characteristics = dv.getUint16(coff + 18, true);
  const opt = coff + 20;
  const magic = dv.getUint16(opt, true);
  const is64 = magic === 0x20b;
  const entryPoint = dv.getUint32(opt + 16, true);
  const imageBase = is64 ? Number(dv.getBigUint64(opt + 24, true)) : dv.getUint32(opt + 28, true);
  const subsystem = dv.getUint16(opt + (is64 ? 68 : 68), true);
  const numDirs = dv.getUint32(opt + (is64 ? 108 : 92), true);
  const dirsStart = opt + (is64 ? 112 : 96);

  const sections: PeSection[] = [];
  const secStart = opt + optSize;
  for (let i = 0; i < numSections; i++) {
    const sOff = secStart + i * 40;
    if (sOff + 40 > buffer.byteLength) break;
    const name = cstr(bytes, sOff, 8);
    const virtualSize = dv.getUint32(sOff + 8, true);
    const virtualAddress = dv.getUint32(sOff + 12, true);
    const rawSize = dv.getUint32(sOff + 16, true);
    const rawPtr = dv.getUint32(sOff + 20, true);
    const raw = bytes.subarray(Math.min(rawPtr, bytes.length), Math.min(bytes.length, rawPtr + rawSize));
    sections.push({ name, virtualSize, virtualAddress, rawSize, rawPtr, entropy: entropyBytes(raw) });
  }

  const rvaToOffset = (rva: number): number | null => {
    for (const s of sections) {
      const span = Math.max(s.virtualSize, s.rawSize);
      if (rva >= s.virtualAddress && rva < s.virtualAddress + span) return s.rawPtr + (rva - s.virtualAddress);
    }
    return rva < 0x1000 ? rva : null;
  };

  const imports: BinaryInfo['imports'] = [];
  if (numDirs > 1) {
    const importRva = dv.getUint32(dirsStart + 8, true);
    const baseOff = importRva ? rvaToOffset(importRva) : null;
    if (baseOff !== null) {
      for (let d = 0; d < 64; d++) {
        const desc = baseOff + d * 20;
        if (desc + 20 > buffer.byteLength) break;
        const oft = dv.getUint32(desc, true);
        const nameRva = dv.getUint32(desc + 12, true);
        const ft = dv.getUint32(desc + 16, true);
        if (!oft && !nameRva && !ft) break;
        const nameOff = nameRva ? rvaToOffset(nameRva) : null;
        const dll = nameOff !== null ? cstr(bytes, nameOff) : '(desconhecida)';
        const functions: string[] = [];
        const thunkRva = oft || ft;
        const thunkOff = thunkRva ? rvaToOffset(thunkRva) : null;
        if (thunkOff !== null) {
          const step = is64 ? 8 : 4;
          for (let t = 0; t < 256; t++) {
            const entryOff = thunkOff + t * step;
            if (entryOff + step > buffer.byteLength) break;
            const val = is64 ? dv.getBigUint64(entryOff, true) : BigInt(dv.getUint32(entryOff, true));
            if (val === 0n) break;
            const ordinalMask = is64 ? 0x8000000000000000n : 0x80000000n;
            if (val & ordinalMask) functions.push(`#${Number(val & 0xffffn)}`);
            else {
              const hnOff = rvaToOffset(Number(val & 0x7fffffff_ffffffffn)) ?? rvaToOffset(Number(val));
              if (hnOff !== null) functions.push(cstr(bytes, hnOff + 2));
            }
            if (functions.length >= 200) break;
          }
        }
        imports.push({ dll, functions });
      }
    }
  }

  return {
    ...base, kind: 'pe', machine: MACHINES[machineId] || `0x${machineId.toString(16)}`,
    entryPoint, imageBase, subsystem, timestamp, characteristics, sections, imports,
  };
}

/** Leitura de "memória" do binário: regiões por RVA (endereço virtual) ou offset de arquivo. */
export function readBinaryMemory(buffer: ArrayBuffer, info: BinaryInfo, address: number, size: number, mode: 'rva' | 'offset'): Uint8Array | null {
  const bytes = new Uint8Array(buffer);
  let off: number;
  if (mode === 'offset') off = address;
  else {
    off = -1;
    for (const s of info.sections) {
      const span = Math.max(s.virtualSize, s.rawSize);
      if (address >= s.virtualAddress && address < s.virtualAddress + span) { off = s.rawPtr + (address - s.virtualAddress); break; }
    }
    if (off < 0) off = address < 0x1000 ? address : -1;
  }
  if (off < 0 || off >= bytes.length) return null;
  return bytes.subarray(off, Math.min(bytes.length, off + size));
}

export function formatBinaryReport(info: BinaryInfo, buffer: ArrayBuffer): string[] {
  const lines: string[] = [];
  lines.push(`formato: ${info.kind.toUpperCase()} · tamanho: ${info.size} bytes`);
  if (info.machine) lines.push(`máquina: ${info.machine}`);
  if (info.entryPoint !== undefined) lines.push(`entry point: 0x${info.entryPoint.toString(16)}${info.imageBase ? ` (image base 0x${info.imageBase.toString(16)})` : ''}`);
  if (info.timestamp) lines.push(`timestamp: ${new Date(info.timestamp * 1000).toISOString()}`);
  if (info.subsystem !== undefined) lines.push(`subsystem: ${info.subsystem} · characteristics: 0x${(info.characteristics || 0).toString(16)}`);
  if (info.sections.length) {
    lines.push('seções:');
    for (const s of info.sections) lines.push(`  ${s.name.padEnd(10)} VA 0x${s.virtualAddress.toString(16)} raw=${s.rawSize} entropia=${s.entropy}`);
  }
  if (info.imports.length) {
    lines.push('imports:');
    for (const im of info.imports) lines.push(`  ${im.dll}: ${im.functions.slice(0, 12).join(', ')}${im.functions.length > 12 ? ` (+${im.functions.length - 12})` : ''}`);
  }
  lines.push(...info.errors);
  const strings = extractStrings(buffer, 5, 15);
  if (strings.length) lines.push(`strings (amostra): ${strings.join(' | ').slice(0, 600)}`);
  return lines;
}


/** Wrapper à prova de crash: qualquer leitura fora dos limites vira relatório de erro, nunca exceção. */
export function parseBinary(buffer: ArrayBuffer): BinaryInfo {
  try {
    return parseBinaryInner(buffer);
  } catch (e: any) {
    return {
      kind: 'unknown', sections: [], imports: [], size: buffer.byteLength,
      errors: [`arquivo truncado/malformado: ${e?.message || String(e)}`],
    };
  }
}
