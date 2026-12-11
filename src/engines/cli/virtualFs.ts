/* Sistema de arquivos virtual do terminal (persistido em localStorage). Funções puras sobre Record<path, conteúdo>. */

export type FsRecord = Record<string, string>;
const KEY = 'vessie-cli-fs';

export function seedFs(): FsRecord {
  return {
    '/readme.txt': 'Bem-vindo ao terminal do Vessie AI Studio.\nDigite "help" para listar os comandos.\nUse "ai <prompt>" para falar com o modelo carregado.',
    '/notas.txt': 'Projeto: terminal web com WASM + WebGL + WebGPU + WebAudio.\nSandbox JS roda em Web Worker isolado.',
  };
}

export function loadFs(): FsRecord {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...seedFs(), ...(JSON.parse(raw) as FsRecord) };
  } catch { /* ignore */ }
  return seedFs();
}

export function saveFs(fs: FsRecord) {
  try { localStorage.setItem(KEY, JSON.stringify(fs)); } catch { /* ignore */ }
}

export function normalizePath(cwd: string, input: string): string {
  const parts = (input.startsWith('/') ? input : `${cwd}/${input}`).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return '/' + out.join('/');
}

export function parentDir(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx <= 0 ? '/' : path.slice(0, idx);
}

export function isDir(fs: FsRecord, path: string): boolean {
  if (path === '/') return true;
  if (fs[`${path}/`] !== undefined) return true;
  const prefix = `${path}/`;
  return Object.keys(fs).some(k => k.startsWith(prefix));
}

export function listDir(fs: FsRecord, path: string): string[] {
  if (!isDir(fs, path)) return [];
  const prefix = path === '/' ? '/' : `${path}/`;
  const names = new Set<string>();
  for (const key of Object.keys(fs)) {
    if (!key.startsWith(prefix) || key === prefix) continue;
    const rest = key.slice(prefix.length);
    if (!rest) continue;
    const [first, ...tail] = rest.split('/');
    names.add(tail.length || rest.endsWith('/') ? `${first}/` : first);
  }
  return [...names].sort();
}

export function readFile(fs: FsRecord, path: string): string | undefined {
  return fs[path];
}

export function writeFile(fs: FsRecord, path: string, content: string): FsRecord {
  return { ...fs, [path]: content };
}

export function removePath(fs: FsRecord, path: string): FsRecord {
  const prefix = `${path}/`;
  const next: FsRecord = {};
  for (const [k, v] of Object.entries(fs)) {
    if (k === path || k.startsWith(prefix)) continue;
    next[k] = v;
  }
  return next;
}

export function mkdir(fs: FsRecord, path: string): FsRecord {
  return { ...fs, [`${path}/`]: '' };
}

export function treeLines(fs: FsRecord, root: string): string[] {
  const lines: string[] = [root];
  const walk = (dir: string, indent: string) => {
    for (const name of listDir(fs, dir)) {
      lines.push(`${indent}${name}`);
      if (name.endsWith('/')) walk(normalizePath(dir, name), `${indent}  `);
    }
  };
  walk(root, '');
  return lines;
}
