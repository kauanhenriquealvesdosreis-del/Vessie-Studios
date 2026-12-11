/* Formato de pacote .VL: texto com vários arquivos embutidos.
 *
 * #VL1
 * ---FILE: caminho/do/arquivo.ext
 * <conteúdo>
 * ---FILE: outro.js
 * <conteúdo>
 * ---END
 */

export interface VlFile { path: string; content: string }
export interface VlPackage { files: VlFile[]; errors: string[] }

export function parseVlPackage(text: string): VlPackage {
  const errors: string[] = [];
  const files: VlFile[] = [];
  if (!text.includes('#VL1')) errors.push('Cabeçalho #VL1 não encontrado — tratando o arquivo como texto puro.');
  const blocks = text.split(/^---FILE:\s*/m);
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];
    const nl = block.indexOf('\n');
    if (nl < 0) { errors.push(`Bloco ${i} sem caminho/conteúdo.`); continue; }
    const path = block.slice(0, nl).trim();
    let content = block.slice(nl + 1);
    const endIdx = content.search(/^---END\s*$/m);
    if (endIdx >= 0) content = content.slice(0, endIdx);
    content = content.replace(/\n$/, '');
    if (!path) { errors.push(`Bloco ${i} sem caminho.`); continue; }
    files.push({ path, content });
  }
  if (!files.length && !text.includes('#VL1')) {
    files.push({ path: 'arquivo.txt', content: text });
  }
  return { files, errors };
}

export function buildVlPackage(files: VlFile[]): string {
  const parts = ['#VL1'];
  for (const f of files) parts.push(`---FILE: ${f.path}`, f.content);
  parts.push('---END');
  return parts.join('\n');
}

export type VlKind = 'html' | 'js' | 'csharp' | 'batch' | 'vl' | 'text' | 'other';

export function kindOfPath(path: string): VlKind {
  const p = path.toLowerCase();
  if (p.endsWith('.vl')) return 'vl';
  if (p.endsWith('.html') || p.endsWith('.htm')) return 'html';
  if (p.endsWith('.js') || p.endsWith('.mjs')) return 'js';
  if (p.endsWith('.cs')) return 'csharp';
  if (p.endsWith('.bat') || p.endsWith('.cmd')) return 'batch';
  if (p.endsWith('.txt') || p.endsWith('.md') || p.endsWith('.json') || p.endsWith('.css')) return 'text';
  return 'other';
}
