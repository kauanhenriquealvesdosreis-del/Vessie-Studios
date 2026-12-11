/* WASM + WebGL + WebGPU + WebAudio + compressão/otimização reais do navegador */

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function compressTextToBase64(text: string): Promise<{ base64: string; bytes: number }> {
  const data = new TextEncoder().encode(text);
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  return { base64: bytesToBase64(buf), bytes: buf.byteLength };
}

export async function decompressBase64ToText(b64: string): Promise<string> {
  const bytes = base64ToBytes(b64);
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function minifyText(text: string, kind: 'json' | 'css' | 'js' | 'text'): string {
  if (kind === 'json') return JSON.stringify(JSON.parse(text));
  if (kind === 'css') return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{}:;,>])\s*/g, '$1').trim();
  if (kind === 'js') return text.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();
  return text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/* Módulo WASM mínimo real: exporta add(i32, i32) -> i32 */
const WASM_ADD_HEX = '0061736d0100000001070160027f7f017f030201000707010361646400000a09010700200020016a0b';

export async function instantiateWasmAdd(): Promise<(a: number, b: number) => number> {
  const bytes = new Uint8Array(WASM_ADD_HEX.match(/.{2}/g)!.map(h => parseInt(h, 16)));
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports.add as (a: number, b: number) => number;
}

export async function benchmarkWasm(iterations: number): Promise<{ ms: number; checksum: number; opsPerSec: number }> {
  const add = await instantiateWasmAdd();
  const t0 = performance.now();
  let checksum = 0;
  for (let i = 0; i < iterations; i++) checksum = add(checksum, i & 255);
  const ms = performance.now() - t0;
  return { ms, checksum, opsPerSec: Math.round(iterations / (ms / 1000)) };
}

export interface WebGLInfo { available: boolean; version?: string; renderer?: string; drawnPixels?: number; error?: string }

export function getWebGLInfo(): WebGLInfo {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 64;
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return { available: false, error: 'contexto WebGL indisponível' };
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    const version = String(gl.getParameter(gl.VERSION));
    gl.viewport(0, 0, 64, 64);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const px = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return { available: true, version, renderer, drawnPixels: px[0] === 255 ? 4096 : 0 };
  } catch (e: any) {
    return { available: false, error: e?.message || String(e) };
  }
}

export interface WebGPUInfoOut { available: boolean; adapterName?: string; features?: string[]; error?: string }

export async function getWebGPUInfo(): Promise<WebGPUInfoOut> {
  const nav = navigator as any;
  if (!nav.gpu) return { available: false, error: 'navigator.gpu indisponível' };
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) return { available: false, error: 'nenhum adaptador retornado' };
    let name: string | undefined;
    try { const info = adapter.info || (await adapter.requestAdapterInfo?.()); name = info?.description || info?.device || info?.vendor; } catch { /* ignore */ }
    return { available: true, adapterName: name, features: [...adapter.features.values()].map(String) };
  } catch (e: any) {
    return { available: false, error: e?.message || String(e) };
  }
}

export function getAudioInfo(): { supported: boolean; sampleRate?: number; state?: string } {
  const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!AC) return { supported: false };
  try {
    const ctx = new AC();
    const info = { supported: true, sampleRate: ctx.sampleRate, state: ctx.state };
    void ctx.close?.();
    return info;
  } catch { return { supported: true }; }
}

export function playBeep(freq = 880, ms = 160): boolean {
  const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!AC) return false;
  try {
    const ctx = new AC();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq; osc.type = 'sine';
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + ms / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + ms / 1000);
    setTimeout(() => void ctx.close?.(), ms + 80);
    return true;
  } catch { return false; }
}
