/* Otimizador de conteúdo local real: limpa dados redundantes do app e mede o efeito. */

import { StorageManager } from '../../storage/StorageManager';
import { chatManager } from '../../chat/ChatManager';
import { getActivities, pruneActivities } from '../../storage/db';
import { dedupeFolderNotes } from '../../chat/contextMemory';

function fmtBytes(n: number): string {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0; let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}

export type CodeKind = 'js' | 'csharp' | 'batch' | 'html' | 'text';

export function kindFromPath(path: string): CodeKind {
  const p = path.toLowerCase();
  if (p.endsWith('.js') || p.endsWith('.mjs') || p.endsWith('.ts')) return 'js';
  if (p.endsWith('.cs')) return 'csharp';
  if (p.endsWith('.bat') || p.endsWith('.cmd')) return 'batch';
  if (p.endsWith('.html') || p.endsWith('.htm')) return 'html';
  return 'text';
}

/** Análise real de código (sintaxe/métricas) + versão otimizada segura por tipo. */
export function analyzeCode(content: string, kind: CodeKind): { lines: string[]; optimized: string } {
  const lines: string[] = [];
  const srcLines = content.split('\n');
  lines.push(`tipo: ${kind} · ${srcLines.length} linha(s) · ${content.length} caracteres`);
  let optimized = content;

  if (kind === 'js') {
    try { new Function(content); lines.push('sintaxe JS: OK (parseou sem erro)'); }
    catch (e: any) { lines.push(`sintaxe JS: ERRO — ${e?.message || String(e)}`); }
    const logs = (content.match(/console\.log/g) || []).length;
    const todos = (content.match(/TODO|FIXME/gi) || []).length;
    const longLines = srcLines.filter(l => l.length > 120).length;
    lines.push(`console.log: ${logs} · TODO/FIXME: ${todos} · linhas >120 chars: ${longLines}`);
    optimized = content.replace(/\/\/[^\n]*/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  } else if (kind === 'csharp') {
    const open = (content.match(/\{/g) || []).length;
    const close = (content.match(/\}/g) || []).length;
    lines.push(`chaves: { ${open} vs } ${close} ${open === close ? '(balanceadas)' : '(DESBALANCEADAS)'}`);
    const noSemi = srcLines.filter(l => {
      const t = l.trim();
      return t && !t.endsWith(';') && !t.endsWith('{') && !t.endsWith('}') && !/^(using|if|else|for|while|class|namespace|public|private|static|return\s*$)/.test(t) && !t.startsWith('//');
    }).length;
    lines.push(`linhas sem ";" (heurística): ${noSemi} — revise antes de executar`);
    lines.push('otimização C#: apenas espaços de fim de linha removidos (semântica preservada)');
    optimized = srcLines.map(l => l.replace(/\s+$/, '')).join('\n');
  } else if (kind === 'batch') {
    const cmds = new Set(srcLines.map(l => l.trim().split(/\s+/)[0]?.toLowerCase()).filter(Boolean));
    lines.push(`comandos usados: ${[...cmds].join(', ')}`);
    lines.push('otimização batch: linhas em branco duplicadas removidas');
    optimized = srcLines.filter((l, i) => !(l.trim() === '' && srcLines[i - 1]?.trim() === '')).join('\n');
  } else if (kind === 'html') {
    const divOpen = (content.match(/<div[\s>]/gi) || []).length;
    const divClose = (content.match(/<\/div>/gi) || []).length;
    lines.push(`tags div: abertura ${divOpen} vs fechamento ${divClose} ${divOpen === divClose ? '(ok)' : '(verificar)'}`);
    optimized = content.replace(/>\s+</g, '><').trim();
  } else {
    optimized = content.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  }

  const saved = content.length ? Math.max(0, Math.round((1 - optimized.length / content.length) * 100)) : 0;
  lines.push(`otimizado: ${content.length} → ${optimized.length} caracteres (${saved}% menor)`);
  return { lines, optimized };
}

export async function optimizeLocalData(): Promise<string[]> {
  const lines: string[] = [];
  const before = await StorageManager.estimate();
  lines.push(`antes: ${fmtBytes(before.usage)} usados / ${fmtBytes(before.quota)} quota`);

  const removedChats = await chatManager.cleanupEmptyConversations();
  lines.push(`conversas vazias (nunca iniciadas) removidas: ${removedChats}`);

  const actsBefore = (await getActivities(500)).length;
  const pruned = await pruneActivities(20);
  lines.push(`atividades antigas removidas: ${pruned} (restam ${Math.max(0, actsBefore - pruned)}; teto 20)`);

  const clearedDownloads = await StorageManager.clearCompletedDownloadMeta();
  lines.push(`metadados de downloads concluídos/cancelados removidos: ${clearedDownloads}`);

  const deduped = dedupeFolderNotes();
  lines.push(`notas duplicadas removidas da memória compartilhada das pastas: ${deduped}`);

  const after = await StorageManager.estimate();
  lines.push(`depois: ${fmtBytes(after.usage)} usados / ${fmtBytes(after.quota)} quota`);
  lines.push(`variação medida da quota: ${after.usage - before.usage >= 0 ? '+' : ''}${fmtBytes(Math.abs(after.usage - before.usage))}${after.usage - before.usage > 0 ? ' (estimate pode variar com GC do navegador)' : ''}`);
  lines.push('otimização concluída — nenhum dado de usuário com conteúdo (conversas iniciadas, modelos, notas únicas) foi apagado.');
  return lines;
}
