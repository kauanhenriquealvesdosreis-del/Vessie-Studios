export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function now() { return Date.now(); }

export function sleep(ms: number) { return new Promise<void>(r => setTimeout(r, ms)); }

export function clamp(n: number, min: number, max: number) { return Math.max(min, Math.min(max, n)); }
