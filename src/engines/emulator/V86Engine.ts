/* Emulador de PC real via v86 (core x86 compilado p/ WebAssembly/asm.js), carregado sob demanda da CDN.
   - BIOS (SeaBIOS/VGA) baixadas das URLs verificadas do repositório copy/v86 (CORS *) ou fornecidas pelo usuário.
   - Imagem de disco/CD (.img/.iso) fornecida pelo usuário — sem imagem, a BIOS exibe "no bootable device" (comportamento real).
   - Executáveis PE isolados (.exe do Windows) NÃO rodam sozinhos: precisam de um SO dentro da imagem de disco. */

export const V86_LIB_URL = 'https://cdn.jsdelivr.net/npm/v86@0.5.494/build/libv86.mjs';
export const V86_WASM_URL = 'https://cdn.jsdelivr.net/npm/v86@0.5.494/build/v86.wasm';
export const SEABIOS_URL = 'https://raw.githubusercontent.com/copy/v86/master/bios/seabios.bin';
export const VGABIOS_URL = 'https://raw.githubusercontent.com/copy/v86/master/bios/vgabios.bin';

export interface PcStartOptions {
  canvas: HTMLCanvasElement;
  memoryMB?: number;
  bios?: ArrayBuffer;
  vgaBios?: ArrayBuffer;
  diskImage?: ArrayBuffer;
  diskIsCd?: boolean;
  onProgress?: (pct: number, label: string) => void;
}

export type PcStatus = 'off' | 'loading-runtime' | 'loading-bios' | 'running' | 'error';

let v86ModulePromise: Promise<any> | null = null;

export async function loadV86Runtime(): Promise<any> {
  if (!v86ModulePromise) {
    v86ModulePromise = import(/* @vite-ignore */ V86_LIB_URL).then((m: any) => m.V86 || m.default?.V86 || m.default || m);
  }
  return v86ModulePromise;
}

export async function fetchArrayBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Falha ao baixar ${url} (HTTP ${res.status})`);
  return res.arrayBuffer();
}

export async function checkEmulatorAssets(): Promise<string[]> {
  const lines: string[] = [];
  for (const [label, url] of [['libv86.mjs', V86_LIB_URL], ['seabios.bin', SEABIOS_URL], ['vgabios.bin', VGABIOS_URL]] as const) {
    try {
      const res = await fetch(url, { method: 'HEAD' });
      lines.push(`${label}: HTTP ${res.status} (ok: ${res.ok || res.status === 206})`);
    } catch (e: any) {
      lines.push(`${label}: FALHOU — ${e?.message || String(e)}`);
    }
  }
  return lines;
}

const SCANCODE: Record<string, number> = {
  ' ': 0x39, '\n': 0x1c, '\r': 0x1c, '\b': 0x0e,
  '1': 0x02, '2': 0x03, '3': 0x04, '4': 0x05, '5': 0x06, '6': 0x07, '7': 0x08, '8': 0x09, '9': 0x0a, '0': 0x0b,
  '-': 0x0c, '=': 0x0d, '.': 0x34, ',': 0x33, '/': 0x35, ';': 0x27, "'": 0x28, '[': 0x1a, ']': 0x1b, '\\': 0x2b,
};
for (let i = 0; i < 26; i++) SCANCODE[String.fromCharCode(97 + i)] = [0x1e, 0x30, 0x2e, 0x20, 0x12, 0x21, 0x22, 0x23, 0x17, 0x24, 0x25, 0x26, 0x32, 0x31, 0x18, 0x19, 0x10, 0x13, 0x1f, 0x14, 0x16, 0x2f, 0x11, 0x2d, 0x15, 0x2c][i];

export class PcEmulator {
  private emu: any = null;
  private diskName = '';
  status: PcStatus = 'off';
  private stateListeners = new Set<(s: PcStatus) => void>();

  onState(fn: (s: PcStatus) => void): () => void {
    this.stateListeners.add(fn);
    return () => { this.stateListeners.delete(fn); };
  }
  private setStatus(s: PcStatus) {
    this.status = s;
    for (const fn of this.stateListeners) fn(s);
  }

  get running() { return !!this.emu; }
  get disk() { return this.diskName; }

  async start(opts: PcStartOptions): Promise<void> {
    if (this.emu) throw new Error('O emulador já está ligado. Desligue antes de ligar de novo.');
    try {
    this.setStatus('loading-runtime');
    opts.onProgress?.(10, 'carregando runtime v86 (WASM) da CDN…');
    const V86 = await loadV86Runtime();
    if (typeof V86 !== 'function') throw new Error('O módulo v86 carregou sem exportar V86 — verifique a conexão/CDN.');
    opts.onProgress?.(35, 'carregando BIOS…');
    this.setStatus('loading-bios');
    const bios = opts.bios || (await fetchArrayBuffer(SEABIOS_URL));
    const vgaBios = opts.vgaBios || (await fetchArrayBuffer(VGABIOS_URL));
    opts.onProgress?.(60, opts.diskImage ? 'montando imagem de disco…' : 'sem imagem de disco (a BIOS não encontrará boot)');
    this.diskName = opts.diskIsCd ? 'CD' : 'HDD';
    this.emu = new V86({
      wasm_path: V86_WASM_URL,
      bios: { buffer: bios },
      vga_bios: { buffer: vgaBios },
      ...(opts.diskImage ? (opts.diskIsCd ? { cdrom: { buffer: opts.diskImage } } : { hda: { buffer: opts.diskImage } }) : {}),
      memory_size: (opts.memoryMB || 64) * 1024 * 1024,
      vga_memory_size: 8 * 1024 * 1024,
      screen: { canvas: opts.canvas },
      autostart: true,
      disable_keyboard_automatically: false,
    });
    this.setStatus('running');
    opts.onProgress?.(100, 'PC ligado');
    } catch (e: any) {
      try { this.emu?.stop?.(); } catch { /* ignore */ }
      try { this.emu?.destroy?.(); } catch { /* ignore */ }
      this.emu = null;
      this.setStatus('error');
      throw e;
    }
  }

  stop(): void {
    try { this.emu?.stop?.(); } catch { /* ignore */ }
    try { this.emu?.destroy?.(); } catch { /* ignore */ }
    this.emu = null;
    this.diskName = '';
    this.setStatus('off');
  }

  sendText(text: string): boolean {
    if (!this.emu) return false;
    if (typeof this.emu.keyboard_send_ascii === 'function') {
      this.emu.keyboard_send_ascii(text);
      return true;
    }
    if (typeof this.emu.keyboard_send_scancode === 'function') {
      for (const ch of text) {
        const code = SCANCODE[ch.toLowerCase()];
        if (code !== undefined) { this.emu.keyboard_send_scancode(code, true); this.emu.keyboard_send_scancode(code, false); }
      }
      return true;
    }
    return false;
  }

  sendEnter(): boolean { return this.sendText('\n'); }
}

export const pcEmulator = new PcEmulator();
