/* Runtime WASM do CLI: instancia módulos reais no navegador. */

const WASM_ADD_HEX = '0061736d0100000001070160027f7f017f030201000707010361646400000a09010700200020016a0b';

export type WasmAddFn = (a: number, b: number) => number;

export async function instantiateWasmAdd(): Promise<WasmAddFn> {
  const bytes = new Uint8Array(WASM_ADD_HEX.match(/.{2}/g)!.map(h => parseInt(h, 16)));
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports.add as WasmAddFn;
}

export function wasmSupported(): boolean {
  return typeof WebAssembly !== 'undefined' && typeof WebAssembly.instantiate === 'function';
}

export function wasmSupportsSimd(): boolean {
  try {
    // bytes de um módulo com instrução SIMD (v128.const) — valida suporte sem executar
    const bytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x04, 0x01, 0x60, 0x00, 0x00, 0x03, 0x02, 0x01, 0x00, 0x07, 0x04, 0x01, 0x00, 0x00, 0x0a, 0x06, 0x01, 0x04, 0x00, 0xfd, 0x0c, 0x00, 0x0b]);
    return WebAssembly.validate(bytes);
  } catch { return false; }
}

export async function benchmarkWasmAdd(iterations: number): Promise<{ ms: number; checksum: number; opsPerSec: number; check: number }> {
  const add = await instantiateWasmAdd();
  const check = add(20, 22);
  const t0 = performance.now();
  let checksum = 0;
  for (let i = 0; i < iterations; i++) checksum = add(checksum, i & 255);
  const ms = performance.now() - t0;
  return { ms, checksum, opsPerSec: Math.round(iterations / Math.max(0.001, ms / 1000)), check };
}

export async function runWasmSum(n: number): Promise<{ wasmMs: number; checksum: number; opsPerSec: number }> {
  const r = await benchmarkWasmAdd(n);
  return { wasmMs: r.ms, checksum: r.checksum, opsPerSec: r.opsPerSec };
}
