/* Previsão de comando do terminal: comandos, subcomandos, caminhos e histórico. */

export interface Suggestion {
  text: string;
  kind: 'comando' | 'subcomando' | 'caminho' | 'histórico';
  score: number;
}

export const COMMAND_NAMES = [
  'help', 'ls', 'cd', 'pwd', 'cat', 'echo', 'write', 'mkdir', 'rm', 'tree',
  'compress', 'decompress', 'optimize', 'hash', 'encode', 'decode', 'js', 'ai',
  'models', 'server', 'open', 'gpu', 'audio', 'wasm', 'kernels', 'kernel',
  'csharp', 'cs', 'gui', 'imgui', 'deploy', 'vessie-setup', 'vl', 'start-desktop',
  'mem', 'resources', 'rest', 'mcp', 'api', 'git', 'node', 'pc', 'devtools', 'fetch', 'sysinfo', 'history', 'clear', 'chat', 'exit',
];

const SUBCOMMANDS: Record<string, string[]> = {
  server: ['status', 'start', 'stop'],
  mcp: ['url', 'json', 'manifest', 'call ', 'list', 'add ', 'remove'],
  rest: ['endpoints', 'call '],
  kernels: ['list'],
  kernel: ['run'],
  open: ['chat', 'library', 'model-server', 'lm-link', 'model-search', 'cli'],
  optimize: ['system', 'code ', 'json', 'css', 'js', 'text'],
  audio: ['beep'],
  wasm: ['bench', 'info'],
  gpu: ['info', 'kernel'],
  deploy: ['status', 'preflight', 'workflow'],
  vl: ['info', 'open', 'run'],
  api: ['status', 'prompt'],
  pc: ['status', 'check'],
  git: ['init', 'status', 'add ', 'commit ', 'log', 'diff', 'clone ', 'remote'],
  node: ['--version', '-e ', 'bench'],
};

const SUBCOMMANDS_L2: Record<string, string[]> = {
  kernel: ['sum', 'matrix', 'gpu-add'],
};

const PATH_COMMANDS = new Set(['cat', 'write', 'rm', 'cd', 'ls', 'tree']);

export function buildSuggestions(input: string, opts: { history: string[]; paths: string[] }): Suggestion[] {
  const out: Suggestion[] = [];
  const push = (text: string, kind: Suggestion['kind'], score: number) => {
    if (text && text !== input && !out.some(s => s.text === text)) out.push({ text, kind, score });
  };

  /* Histórico: comandos anteriores que começam com o texto digitado */
  if (input.trim()) {
    for (const h of opts.history) {
      if (h.startsWith(input) && h !== input) push(h, 'histórico', 90 - Math.min(30, h.length - input.length));
    }
  } else {
    /* Campo vazio: prevê pelos comandos mais recentes do histórico */
    const seen = new Set<string>();
    for (const h of [...opts.history].reverse()) {
      if (seen.has(h)) continue;
      seen.add(h);
      push(h, 'histórico', 50 - seen.size);
      if (out.length >= 5) break;
    }
    return out.sort((a, b) => b.score - a.score);
  }

  const parts = input.split(' ');
  const current = parts[parts.length - 1];
  const first = (parts[0] || '').toLowerCase();
  const prefix = parts.slice(0, -1).join(' ');

  if (parts.length === 1) {
    for (const c of COMMAND_NAMES) {
      if (c.startsWith(current.toLowerCase()) && c !== current) push(c, 'comando', 80);
    }
  } else {
    const subs = parts.length === 2 ? SUBCOMMANDS[first] : parts[1] === 'run' ? SUBCOMMANDS_L2[first] : undefined;
    if (subs) {
      for (const s of subs) {
        if (s.trim().toLowerCase().startsWith(current.toLowerCase())) push(`${prefix} ${s}`.trim(), 'subcomando', 100);
      }
    }
    if (PATH_COMMANDS.has(first) || (first === 'optimize' && parts.length >= 3)) {
      for (const p of opts.paths) {
        if (p.toLowerCase().startsWith(current.toLowerCase())) push(prefix ? `${prefix} ${p}` : p, 'caminho', 100);
      }
    }
  }

  /* Frequência no histórico sobe comandos equivalentes já usados */
  const freq = new Map<string, number>();
  for (const h of opts.history) freq.set(h, (freq.get(h) || 0) + 1);
  for (const s of out) s.score += Math.min(9, freq.get(s.text) || 0);

  return out.sort((a, b) => b.score - a.score).slice(0, 7);
}
