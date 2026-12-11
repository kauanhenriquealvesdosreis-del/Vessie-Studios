/* SHA-256 incremental puro (para arquivos grandes sem carregar tudo em RAM). */

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

const INITIAL = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

export class Sha256 {
  private state = [...INITIAL];
  private buffer = new Uint8Array(64);
  private bufferLen = 0;
  private totalLen = 0;

  /** Reinicia o estado para um novo hash (ex.: download retomado do zero após Range inválido). */
  reset(): void {
    this.state = [...INITIAL];
    this.buffer = new Uint8Array(64);
    this.bufferLen = 0;
    this.totalLen = 0;
  }

  update(data: Uint8Array) {
    // bytes já processados em blocos de 64 apenas via buffer interno
    this.totalLen += data.length;
    let offset = 0;
    while (offset < data.length) {
      const take = Math.min(64 - this.bufferLen, data.length - offset);
      this.buffer.set(data.subarray(offset, offset + take), this.bufferLen);
      this.bufferLen += take;
      offset += take;
      if (this.bufferLen === 64) {
        this.processBlock(this.buffer);
        this.bufferLen = 0;
      }
    }
  }

  private processBlock(block: Uint8Array) {
    const w = new Array<number>(64);
    const dv = new DataView(block.buffer, block.byteOffset, 64);
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = this.state;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + K[i] + w[i]) | 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    this.state = this.state.map((v, i) => (v + [a, b, c, d, e, f, g, h][i]) | 0);
  }

  hex(): string {
    const bitLenHi = Math.floor(this.totalLen / 0x20000000);
    const bitLenLo = (this.totalLen << 3) >>> 0;
    const padLen = this.bufferLen < 56 ? 56 - this.bufferLen : 120 - this.bufferLen;
    const pad = new Uint8Array(padLen + 8);
    pad[0] = 0x80;
    // Comprimento em bits nos últimos 8 bytes (big-endian 64 bits)
    const dv = new DataView(pad.buffer);
    dv.setUint32(padLen, bitLenHi >>> 0);
    dv.setUint32(padLen + 4, bitLenLo);
    const saved = this.totalLen;
    this.update(pad);
    this.totalLen = saved;
    return this.state.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
  }
}

export function sha256Hex(data: Uint8Array): string {
  const h = new Sha256();
  h.update(data);
  return h.hex();
}
