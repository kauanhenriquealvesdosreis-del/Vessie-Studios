/* Workspace em OPFS: arquivos do projeto + metadados git locais (_git/). */

function sanitizeSegment(s: string): string {
  return s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120) || '_';
}

export function sanitizeWorkspace(name: string): string {
  return sanitizeSegment((name || 'meu-projeto').trim().toLowerCase().replace(/\s+/g, '-'));
}

async function rootDir(): Promise<FileSystemDirectoryHandle> {
  if (!navigator.storage || !('getDirectory' in navigator.storage)) {
    throw new Error('OPFS indisponível neste navegador — o workspace git precisa de Chrome/Edge atuais.');
  }
  return navigator.storage.getDirectory();
}

async function ensurePath(root: FileSystemDirectoryHandle, parts: string[], create: boolean): Promise<FileSystemDirectoryHandle | null> {
  let cur = root;
  for (const part of parts) {
    const seg = sanitizeSegment(part);
    if (!seg || seg === '.') continue;
    try { cur = await cur.getDirectoryHandle(seg, { create }); }
    catch { if (create) throw new Error(`Não foi possível criar a pasta ${seg} no workspace.`); return null; }
  }
  return cur;
}

export async function workspaceDir(name: string): Promise<FileSystemDirectoryHandle> {
  const root = await rootDir();
  const ws = await ensurePath(root, ['workspace', sanitizeWorkspace(name)], true);
  return ws!;
}

export async function writeWorkspaceFile(wsName: string, path: string, content: string | Uint8Array): Promise<void> {
  const root = await workspaceDir(wsName);
  const parts = path.split('/').filter(Boolean);
  const fileName = sanitizeSegment(parts.pop() || 'arquivo');
  const dir = (await ensurePath(root, parts, true)) || root;
  const handle = await dir.getFileHandle(fileName, { create: true });
  const writable = await (handle as any).createWritable();
  await writable.write(content as any);
  await writable.close();
}

export async function readWorkspaceBytes(wsName: string, path: string): Promise<Uint8Array | null> {
  try {
    const root = await workspaceDir(wsName);
    const parts = path.split('/').filter(Boolean);
    const fileName = sanitizeSegment(parts.pop() || '');
    const dir = await ensurePath(root, parts, false);
    if (!dir || !fileName) return null;
    const handle = await dir.getFileHandle(fileName, { create: false });
    return new Uint8Array(await (await handle.getFile()).arrayBuffer());
  } catch { return null; }
}

export async function readWorkspaceText(wsName: string, path: string): Promise<string | null> {
  const bytes = await readWorkspaceBytes(wsName, path);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

async function dirEntries(dir: FileSystemDirectoryHandle): Promise<any[]> {
  const anyDir: any = dir as any;
  const strategies: Array<() => AsyncIterable<any> | Iterable<any>> = [
    () => anyDir.values?.(),
    () => anyDir.entries?.(),
    () => anyDir[Symbol.asyncIterator]?.(),
    () => anyDir.keys?.(),
  ];
  for (const make of strategies) {
    try {
      const iter = make();
      if (!iter) continue;
      const out: any[] = [];
      for await (const entry of iter as AsyncIterable<any>) {
        // keys() yields strings (nomes) — resolve via getFileHandle/getDirectoryHandle
        if (typeof entry === 'string') {
          try { out.push(await dir.getFileHandle(entry)); continue; } catch { /* tenta pasta */ }
          try { out.push(await dir.getDirectoryHandle(entry)); continue; } catch { continue; }
        }
        // entries() yields [name, handle]
        out.push(Array.isArray(entry) ? entry[1] : entry);
      }
      return out;
    } catch { /* próxima estratégia */ }
  }
  throw new Error('Não foi possível listar o workspace (OPFS sem iteração de diretório neste navegador).');
}

export async function listWorkspaceFiles(wsName: string, prefix = ''): Promise<string[]> {
  const root = await workspaceDir(wsName);
  const out: string[] = [];
  const walk = async (dir: FileSystemDirectoryHandle, rel: string): Promise<void> => {
    for (const entry of await dirEntries(dir)) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        if (entry.name === '_git' && rel === '') continue;
        await walk(entry, relPath);
      } else out.push(relPath);
    }
  };
  await walk(root, prefix);
  return out.sort();
}
