/* Inspeção de binários em memória: strings, entropia e hex dump (leitura real do ArrayBuffer). */

export function entropyBytes(data: Uint8Array): number {
  if (!data.length) return 0;
  const counts = new Uint32Array(256);
  for (const b of data) counts[b]++;
  let h = 0;
  for (const c of counts) {
    if (!c) continue;
    const p = c / data.length;
    h -= p * Math.log2(p);
  }
  return Math.round(h * 100) / 100;
}

const printable = (b: number) => b >= 32 && b <= 126;

export function extractStrings(buffer: ArrayBuffer, minLen = 4, max = 300): string[] {
  const bytes = new Uint8Array(buffer);
  const out: string[] = [];
  // ASCII
  let start = -1;
  for (let i = 0; i <= bytes.length; i++) {
    const ok = i < bytes.length && printable(bytes[i]);
    if (ok && start < 0) start = i;
    if (!ok && start >= 0 && i - start >= minLen) {
      out.push(new TextDecoder('ascii').decode(bytes.subarray(start, i)));
      if (out.length >= max) return out;
    }
    if (!ok) start = -1;
  }
  // UTF-16LE
  start = -1;
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const ok = printable(bytes[i]) && bytes[i + 1] === 0;
    if (ok && start < 0) start = i;
    if (!ok && start >= 0 && (i - start) / 2 >= minLen) {
      let s = '';
      for (let j = start; j < i; j += 2) s += String.fromCharCode(bytes[j]);
      out.push(s);
      if (out.length >= max) return out;
    }
    if (!ok) start = -1;
  }
  return out;
}

export function hexDump(buffer: ArrayBuffer, offset = 0, length = 256): string[] {
  const bytes = new Uint8Array(buffer);
  const end = Math.min(bytes.length, offset + length);
  const lines: string[] = [];
  for (let i = offset; i < end; i += 16) {
    const chunk = bytes.subarray(i, Math.min(end, i + 16));
    const hex = [...chunk].map(b => b.toString(16).padStart(2, '0')).join(' ');
    const ascii = [...chunk].map(b => (printable(b) ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${i.toString(16).padStart(8, '0')}  ${hex.padEnd(47)}  ${ascii}`);
  }
  return lines;
}

export function sha256Of(buffer: ArrayBuffer): Promise<string> {
  return crypto.subtle.digest('SHA-256', buffer).then(d =>
    [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''));
}
