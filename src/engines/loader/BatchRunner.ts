/* Interpretador de subconjunto .bat/.cmd no navegador (não é o cmd.exe).
   Suporta: echo, set VAR=valor, %VAR%, goto/:label, if "%VAR%"=="x" goto,
   rem, cls, dir, type/cat (arquivos do pacote), pause (ignora), exit.
   Comandos fora do subconjunto são reportados e a execução continua. */

/** Título declarado com `title ...` (com %VAR% já expandido pelos `set` anteriores). */
export function parseBatchTitle(content: string): string | null {
  const env = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^@/, '');
    const setM = line.match(/^set\s+([^=]+)=(.*)$/i);
    if (setM) { env.set(setM[1].trim().toUpperCase(), setM[2].trim()); continue; }
    if (/^title\s+/i.test(line)) {
      return line.slice(6).trim().replace(/%([^%]+)%/g, (_, n: string) => env.get(n.toUpperCase()) || '');
    }
  }
  return null;
}

export function runBatch(content: string, files: { path: string; content: string }[] = [], depth = 0, signal?: AbortSignal): string[] {
  const lines = content.split(/\r?\n/);
  const env = new Map<string, string>();
  const byPath = new Map(files.map(f => [f.path.toLowerCase(), f.content] as const));
  const labels = new Map<string, number>();
  lines.forEach((l, i) => { const m = l.trim().match(/^:(\S+)/); if (m) labels.set(m[1].toLowerCase(), i); });

  const expand = (s: string) => s.replace(/%([^%]+)%/g, (_, name: string) => env.get(name.toUpperCase()) || '');
  const out: string[] = [];
  let steps = 0;

  for (let i = 0; i < lines.length; i++) {
    if (signal?.aborted) { out.push('[batch] cancelado (shutdown)'); break; }
    if (++steps > 5000) { out.push('[batch] limite de passos excedido (loop?)'); break; }
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('::') || /^rem\b/i.test(raw)) continue;
    if (raw.startsWith(':')) continue;

    // if ANTES de expandir %VAR% (senão o padrão some): if "%VAR%"=="valor" goto label
    const ifRaw = raw.replace(/^@/, '');
    const existMatch = ifRaw.match(/^if\s+exist\s+"?([^"\s]+)"?\s+goto\s+(\S+)/i);
    if (existMatch) {
      const wanted = existMatch[1].toLowerCase();
      const exists = byPath.has(wanted) || files.some(f => f.path.toLowerCase().endsWith(wanted));
      if (exists) {
        const target = labels.get(existMatch[2].toLowerCase());
        if (target === undefined) { out.push(`[batch] goto: rótulo não encontrado: ${existMatch[2]}`); break; }
        i = target;
      }
      continue;
    }
    const ifMatch = ifRaw.match(/^if\s+(\S+)\s*==\s*(\S+)\s+goto\s+(\S+)/i);
    if (ifMatch) {
      const lhsRaw = ifMatch[1].replace(/^"|"$/g, '');
      const varMatch = lhsRaw.match(/^%([^%]+)%$/);
      const actual = varMatch ? (env.get(varMatch[1].toUpperCase()) || '') : expand(lhsRaw);
      const expected = expand(ifMatch[2].replace(/^"|"$/g, ''));
      if (actual === expected) {
        const target = labels.get(ifMatch[3].toLowerCase());
        if (target === undefined) { out.push(`[batch] goto: rótulo não encontrado: ${ifMatch[3]}`); break; }
        i = target;
      }
      continue;
    }

    const line = expand(raw.replace(/^@/, ''));

    const lower = line.toLowerCase();
    if (lower.startsWith('echo')) {
      const rest = line.slice(4).trim();
      if (rest.toLowerCase() === 'off' || rest.toLowerCase() === 'on') continue;
      out.push(rest);
    } else if (lower.startsWith('set ')) {
      const m = line.slice(4).match(/^([^=]+)=(.*)$/);
      if (m) env.set(m[1].trim().toUpperCase(), m[2]);
    } else if (lower.startsWith('goto ')) {
      const target = labels.get(line.slice(5).trim().toLowerCase());
      if (target === undefined) { out.push(`[batch] goto: rótulo não encontrado: ${line.slice(5).trim()}`); break; }
      i = target;
    } else if (lower === 'cls') {
      out.length = 0;
    } else if (lower === 'dir') {
      out.push(...files.map(f => f.path));
    } else if (lower.startsWith('type ') || lower.startsWith('cat ')) {
      const name = line.slice(5).trim().toLowerCase();
      const content = byPath.get(name) || files.find(f => f.path.toLowerCase().endsWith(name))?.content;
      out.push(content === undefined ? `[batch] arquivo não encontrado no pacote: ${name}` : content);
    } else if (lower.startsWith('title ')) {
      out.push(`[title] ${line.slice(6).trim()}`);
    } else if (lower === 'ver') {
      out.push('Vessie Batch [versão 0.2.0 — subconjunto interpretado no navegador]');
    } else if (lower.startsWith('timeout')) {
      out.push(`[batch] ${line} (aguardo ignorado no navegador)`);
    } else if (lower.startsWith('setlocal') || lower.startsWith('endlocal')) {
      continue;
    } else if (lower.startsWith('call ')) {
      const name = line.slice(5).trim().toLowerCase();
      const target = files.find(f => f.path.toLowerCase() === name || f.path.toLowerCase().endsWith(name));
      if (!target) out.push(`[batch] call: arquivo não encontrado no pacote: ${name}`);
      else if (depth >= 3) out.push('[batch] call: profundidade máxima atingida');
      else out.push(...runBatch(target.content, files, depth + 1, signal));
    } else if (lower.startsWith('pause')) {
      out.push('[batch] pause (ignorado no navegador)');
    } else if (lower.startsWith('exit')) {
      break;
    } else {
      out.push(`[batch] não suportado neste subconjunto: ${line}`);
    }
  }
  return out;
}
