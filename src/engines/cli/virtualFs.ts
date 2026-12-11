/* Sistema de arquivos virtual do terminal (persistido em localStorage). Funções puras sobre Record<path, conteúdo>. */

export type FsRecord = Record<string, string>;
const KEY = 'vessie-cli-fs';

export function seedFs(): FsRecord {
  const dirs = ['/', '/home/', '/home/user/', '/tmp/', '/bin/', '/sbin/', '/etc/', '/usr/', '/usr/bin/', '/var/', '/var/tmp/', '/dev/', '/proc/', '/mnt/', '/opt/', '/saida/'];
  const fs: FsRecord = {};
  for (const d of dirs) fs[d] = '';
  fs['/readme.txt'] = 'Bem-vindo ao terminal do Vessie AI Studio.\nDigite "help" para listar os comandos.\nUse "ai <prompt>" para falar com o modelo carregado.';
  fs['/notas.txt'] = 'Projeto: terminal web com WASM + WebGL + WebGPU + WebAudio.\nSandbox JS roda em Web Worker isolado.';
  fs['/etc/os-release'] = 'NAME="VessieOS (sandbox)"\nID=vessie\nPRETTY_NAME="VessieOS 0.2 (Web)"\nHOME_URL="https://kauanhenriquealvesdosreis-del.github.io/Vessie-Studios/"';
  fs['/home/user/readme.txt'] = 'Área do usuário no VFS Linux do sandbox.\nls: lista a pasta atual · dirs: todas as pastas · tree: árvore completa.';
  return fs;
}

/** Todas as pastas do VFS (marcadores de diretório + prefixos de caminhos), ordenadas. */
export function listAllDirs(fs: FsRecord): string[] {
  const dirs = new Set<string>(['/']);
  for (const key of Object.keys(fs)) {
    const parts = key.split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const p = '/' + parts.slice(0, i).join('/');
      if (key.endsWith('/') || i < parts.length) dirs.add(p.endsWith('/') ? p : `${p}/`);
    }
  }
  return [...dirs].sort();
}

export function loadFs(): FsRecord {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...seedFs(), ...(JSON.parse(raw) as FsRecord) };
  } catch { /* ignore */ }
  return seedFs();
}

export function saveFs(fs: FsRecord): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(fs)); return true; }
  catch { return false; } // quota/corrompido: chamador deve avisar, não fingir persistido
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
  if (fs[`${path}/`] !== undefined) throw new Error(`write: é diretório: ${path}`);
  return { ...fs, [path]: content };
}

export function removePath(fs: FsRecord, path: string): FsRecord {
  if (path === '/' || path === '') throw new Error('rm: recusado remover a raiz do VFS');
  const prefix = `${path}/`;
  if (fs[path] === undefined && fs[prefix] === undefined && !Object.keys(fs).some(k => k.startsWith(prefix))) {
    throw new Error(`rm: não existe: ${path}`);
  }
  const next: FsRecord = {};
  for (const [k, v] of Object.entries(fs)) {
    if (k === path || k.startsWith(prefix)) continue;
    next[k] = v;
  }
  return next;
}

export function mkdir(fs: FsRecord, path: string): FsRecord {
  if (readFile(fs, path) !== undefined) throw new Error(`mkdir: arquivo existente: ${path}`);
  if (fs[`${path}/`] !== undefined || isDir(fs, path)) throw new Error(`mkdir: diretório já existe: ${path}`);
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
