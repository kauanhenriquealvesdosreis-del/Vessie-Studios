/* Git local real (navegador): objetos loose (SHA-1 + deflate), índice, commits e clone via tarball.
   O histórico de um clone vem como snapshot único (tarball não traz o histórico) — informado ao usuário. */

import { listWorkspaceFiles, readWorkspaceBytes, readWorkspaceText, sanitizeWorkspace, writeWorkspaceFile } from './WorkspaceStore';

const te = new TextEncoder();
const td = new TextDecoder();

export function gitHashHeader(type: string, content: Uint8Array): Uint8Array {
  const header = te.encode(`${type} ${content.length}\0`);
  const full = new Uint8Array(header.length + content.length);
  full.set(header); full.set(content, header.length);
  return full;
}

export async function sha1Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', data as BufferSource);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function blobHash(content: string | Uint8Array): Promise<string> {
  const bytes = typeof content === 'string' ? te.encode(content) : content;
  return sha1Hex(gitHashHeader('blob', bytes));
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function parseTar(buffer: ArrayBuffer): Array<{ path: string; content: Uint8Array }> {
  const bytes = new Uint8Array(buffer);
  const out: Array<{ path: string; content: Uint8Array }> = [];
  let off = 0;
  const readStr = (start: number, len: number) => td.decode(bytes.subarray(start, start + len)).replace(/\0.*$/s, '');
  const readOctal = (start: number, len: number) => parseInt(readStr(start, len).trim() || '0', 8) || 0;
  while (off + 512 <= bytes.length) {
    const name = readStr(off, 100);
    if (!name) break;
    const prefix = readStr(off + 345, 155);
    const fullName = prefix ? `${prefix}/${name}` : name;
    const size = readOctal(off + 124, 12);
    const type = String.fromCharCode(bytes[off + 156] || 48);
    const dataStart = off + 512;
    if ((type === '0' || type === '\0') && size > 0) {
      out.push({ path: fullName.replace(/^\.\//, ''), content: bytes.slice(dataStart, dataStart + size) });
    }
    off = dataStart + Math.ceil(size / 512) * 512;
  }
  return out;
}

export function diffLines(a: string, b: string, path = 'arquivo'): string[] {
  const A = a.split('\n'); const B = b.split('\n');
  const dp: number[][] = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) {
    dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const out = [`diff --git a/${path} b/${path}`];
  let i = 0; let j = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { out.push(` ${A[i]}`); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push(`-${A[i]}`); i++; }
    else { out.push(`+${B[j]}`); j++; }
  }
  while (i < A.length) out.push(`-${A[i++]}`);
  while (j < B.length) out.push(`+${B[j++]}`);
  return out.slice(0, 300);
}

interface GitMeta { parent?: string; remotes?: Record<string, string> }

export class GitEngine {
  workspace: string;

  constructor(workspace = 'meu-projeto') {
    this.workspace = sanitizeWorkspace(workspace);
  }

  setWorkspace(name: string) { this.workspace = sanitizeWorkspace(name); }
  getWorkspace() { return this.workspace; }

  private async metaPath() { return '_git/index.json'; }
  private async readIndex(): Promise<Record<string, string>> {
    const txt = await readWorkspaceText(this.workspace, await this.metaPath());
    try { return txt ? JSON.parse(txt) : {}; } catch { return {}; }
  }
  private async writeIndex(index: Record<string, string>) {
    await writeWorkspaceFile(this.workspace, await this.metaPath(), JSON.stringify(index));
  }
  private async readMeta(): Promise<GitMeta> {
    const txt = await readWorkspaceText(this.workspace, '_git/meta.json');
    try { return txt ? JSON.parse(txt) : {}; } catch { return {}; }
  }
  private async writeMeta(meta: GitMeta) {
    await writeWorkspaceFile(this.workspace, '_git/meta.json', JSON.stringify(meta));
  }

  async init(): Promise<string[]> {
    await writeWorkspaceFile(this.workspace, await this.metaPath(), JSON.stringify(await this.readIndex()));
    return [`git init: repositório em workspace/${this.workspace} (branch main)`];
  }

  async writeObject(type: string, content: Uint8Array): Promise<string> {
    const full = gitHashHeader(type, content);
    const sha = await sha1Hex(full);
    const compressed = await deflate(full);
    await writeWorkspaceFile(this.workspace, `_git/objects/${sha.slice(0, 2)}/${sha.slice(2)}`, compressed);
    return sha;
  }

  async readObject(sha: string): Promise<{ type: string; content: Uint8Array }> {
    const raw = await readWorkspaceBytes(this.workspace, `_git/objects/${sha.slice(0, 2)}/${sha.slice(2)}`);
    if (!raw) throw new Error(`objeto git não encontrado: ${sha.slice(0, 12)}…`);
    const full = await inflate(raw);
    const nul = full.indexOf(0);
    const header = td.decode(full.subarray(0, nul));
    const [type] = header.split(' ');
    return { type, content: full.subarray(nul + 1) };
  }

  async workFiles(): Promise<string[]> {
    return (await listWorkspaceFiles(this.workspace)).filter(p => !p.startsWith('_git/'));
  }

  private async headSha(): Promise<string | null> {
    const txt = await readWorkspaceText(this.workspace, '_git/refs/heads/main');
    return txt?.trim() || null;
  }

  private async flattenTree(treeSha: string, prefix = '', out = new Map<string, string>()): Promise<Map<string, string>> {
    const { content } = await this.readObject(treeSha);
    let i = 0;
    while (i < content.length) {
      const sp = content.indexOf(32, i);
      const mode = td.decode(content.subarray(i, sp));
      const nul = content.indexOf(0, sp);
      const name = td.decode(content.subarray(sp + 1, nul));
      const shaBytes = content.subarray(nul + 1, nul + 21);
      const sha = [...shaBytes].map(b => b.toString(16).padStart(2, '0')).join('');
      const path = prefix ? `${prefix}/${name}` : name;
      if (mode === '40000') await this.flattenTree(sha, path, out);
      else out.set(path, sha);
      i = nul + 21;
    }
    return out;
  }

  private async headTree(): Promise<Map<string, string>> {
    const head = await this.headSha();
    if (!head) return new Map();
    const commit = await this.readObject(head);
    const treeLine = td.decode(commit.content).split('\n')[0];
    const treeSha = treeLine.replace('tree ', '').trim();
    return this.flattenTree(treeSha);
  }

  async status(): Promise<string[]> {
    const index = await this.readIndex();
    const head = await this.headTree();
    const work = await this.workFiles();
    const staged: string[] = []; const modified: string[] = []; const untracked: string[] = []; const committed: string[] = [];
    for (const path of work) {
      const bytes = await readWorkspaceBytes(this.workspace, path);
      const hash = bytes ? await blobHash(bytes) : '';
      if (!(path in index)) untracked.push(path);
      else if (index[path] !== hash) modified.push(path);
      else if (head.get(path) !== hash) staged.push(path);
      else committed.push(path);
    }
    for (const path of Object.keys(index)) {
      if (!work.includes(path) && !committed.includes(path)) { /* deletado no worktree */ }
    }
    const lines = [`na branch main — workspace/${this.workspace}`];
    const section = (label: string, arr: string[]) => { if (arr.length) lines.push(label, ...arr.map(p => `  ${p}`)); };
    section('Staged (git add):', staged);
    section('Modificados (não staged):', modified);
    section('Untracked:', untracked);
    section('Sem alterações:', committed);
    if (!staged.length && !modified.length && !untracked.length) lines.push('  (limpo)');
    return lines;
  }

  async add(spec: string): Promise<string[]> {
    const work = await this.workFiles();
    const targets = spec === '.' || spec === '*' ? work : work.filter(p => p === spec || p.startsWith(spec.endsWith('/') ? spec : `${spec}/`));
    if (!targets.length) return [`git add: nenhum arquivo corresponde a "${spec}"`];
    const index = await this.readIndex();
    for (const path of targets) {
      const bytes = await readWorkspaceBytes(this.workspace, path);
      if (!bytes) continue;
      index[path] = await this.writeObject('blob', bytes);
    }
    await this.writeIndex(index);
    return targets.map(p => `add: ${p}`);
  }

  private async buildTreeFromIndex(index: Record<string, string>, prefix = ''): Promise<string> {
    const entries: Array<{ mode: string; name: string; sha: string }> = [];
    const subdirs = new Map<string, Record<string, string>>();
    for (const [path, sha] of Object.entries(index)) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length).replace(/^\//, '');
      const slash = rest.indexOf('/');
      if (slash < 0) entries.push({ mode: '100644', name: rest, sha });
      else {
        const dir = rest.slice(0, slash);
        const sub = subdirs.get(dir) || {};
        sub[path] = sha;
        subdirs.set(dir, sub);
      }
    }
    for (const [dir, sub] of subdirs) {
      const sha = await this.buildTreeFromIndex(sub, prefix ? `${prefix}${dir}/` : `${dir}/`);
      entries.push({ mode: '40000', name: dir, sha });
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const parts: Uint8Array[] = [];
    for (const e of entries) {
      parts.push(te.encode(`${e.mode} ${e.name}\0`));
      parts.push(new Uint8Array(e.sha.match(/.{2}/g)!.map(h => parseInt(h, 16))));
    }
    const total = parts.reduce((s, p) => s + p.length, 0);
    const content = new Uint8Array(total);
    let off = 0;
    for (const p of parts) { content.set(p, off); off += p.length; }
    return this.writeObject('tree', content);
  }

  async commit(message: string): Promise<string[]> {
    const index = await this.readIndex();
    if (!Object.keys(index).length) return ['commit: nada staged (rode git add primeiro — ou Vessie-Setup p/ sincronizar a pasta)'];
    const treeSha = await this.buildTreeFromIndex(index);
    const parent = await this.headSha();
    const ts = Math.floor(Date.now() / 1000);
    const body = [
      `tree ${treeSha}`,
      ...(parent ? [`parent ${parent}`] : []),
      `author Vessie CLI <cli@vessie.local> ${ts} -0300`,
      `committer Vessie CLI <cli@vessie.local> ${ts} -0300`,
      '',
      message || 'commit',
      '',
    ].join('\n');
    const sha = await this.writeObject('commit', te.encode(body));
    await writeWorkspaceFile(this.workspace, '_git/refs/heads/main', sha);
    return [`commit ${sha.slice(0, 12)} — "${message || 'commit'}" (tree ${treeSha.slice(0, 12)})`];
  }

  async log(n = 10): Promise<string[]> {
    let sha = await this.headSha();
    if (!sha) return ['log: nenhum commit ainda (git commit após Vessie-Setup/git add)'];
    const out: string[] = [];
    while (sha && out.length < n) {
      const { content } = await this.readObject(sha);
      const text = td.decode(content);
      const msg = text.split('\n\n')[1]?.trim().split('\n')[0] || '';
      const date = text.match(/author .*? (\d+) -0300/)?.[1];
      out.push(`${sha.slice(0, 12)}  ${date ? new Date(Number(date) * 1000).toLocaleString('pt-BR') : ''}  ${msg}`);
      sha = text.match(/^parent ([0-9a-f]{40})/m)?.[1] || null;
    }
    return out;
  }

  async diff(spec?: string): Promise<string[]> {
    const index = await this.readIndex();
    const out: string[] = [];
    for (const [path, sha] of Object.entries(index)) {
      if (spec && path !== spec) continue;
      const bytes = await readWorkspaceBytes(this.workspace, path);
      if (!bytes) continue;
      const workHash = await blobHash(bytes);
      if (workHash === sha) continue;
      const obj = await this.readObject(sha);
      out.push(...diffLines(td.decode(obj.content), td.decode(bytes), path));
    }
    return out.length ? out : ['diff: nenhuma alteração não staged'];
  }

  /** Sincroniza arquivos escolhidos no Vessie-Setup para o workspace git (uso obrigatório de pastas). */
  async syncFolder(name: string, files: Array<{ path: string; content: string }>): Promise<string[]> {
    this.setWorkspace(name);
    await this.init();
    let written = 0;
    const failures: string[] = [];
    for (const f of files) {
      try { await writeWorkspaceFile(this.workspace, f.path, f.content); written++; }
      catch (e: any) { failures.push(`${f.path}: ${e?.message || String(e)}`); }
    }
    const meta = await this.readMeta();
    await this.writeMeta({ ...meta, remotes: meta.remotes || {} });
    const lines = [`git sync: pasta "${name}" sincronizada (${written}/${files.length} arquivo(s)) → workspace/${this.workspace}`];
    lines.push(...failures.map(f => `[git sync] falhou: ${f}`));
    try { lines.push(...(await this.status())); }
    catch (e: any) { lines.push(`[git sync] arquivos gravados, mas status falhou aqui: ${e?.message || String(e)}`); }
    return lines;
  }

  async clone(url: string, dirName?: string): Promise<string[]> {
    const m = url.trim().replace(/\.git$/, '').match(/^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+?)\/?$/);
    if (!m) return ['git clone: use uma URL do GitHub: https://github.com/<dono>/<repo>'];
    const [, owner, repo] = m;
    const target = sanitizeWorkspace(dirName || repo);
    this.setWorkspace(target);
    await this.init();
    let tarBuf: ArrayBuffer | null = null;
    for (const branch of ['main', 'master']) {
      try {
        const res = await fetch(`https://codeload.github.com/${owner}/${repo}/tar.gz/refs/heads/${branch}`);
        if (res.ok) { tarBuf = await res.arrayBuffer(); break; }
      } catch { /* próxima branch */ }
    }
    if (!tarBuf) return [`git clone: não foi possível baixar ${owner}/${repo} (repo inexistente/privado ou rede).`];
    const gzStream = new Blob([tarBuf as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    const tarData = await new Response(gzStream).arrayBuffer();
    const entries = parseTar(tarData);
    const written: string[] = [];
    for (const e of entries) {
      const rel = e.path.split('/').slice(1).join('/');
      if (!rel) continue;
      await writeWorkspaceFile(this.workspace, rel, e.content);
      written.push(rel);
    }
    await this.add('.');
    const lines = [`git clone: ${owner}/${repo} → workspace/${this.workspace} (${written.length} arquivo(s))`, 'histórico não incluído no tarball: snapshot inicial criado como primeiro commit.'];
    lines.push(...(await this.commit(`clone de ${owner}/${repo} (snapshot)`)));
    return lines;
  }

  async addRemote(name: string, url: string): Promise<string[]> {
    const meta = await this.readMeta();
    meta.remotes = { ...(meta.remotes || {}), [name]: url };
    await this.writeMeta(meta);
    return [`remote ${name} → ${url}`];
  }

  async remotes(): Promise<string[]> {
    const meta = await this.readMeta();
    const entries = Object.entries(meta.remotes || {});
    return entries.length ? entries.map(([n, u]) => `${n}\t${u}`) : ['(nenhum remote — git remote add <nome> <url>)'];
  }
}
