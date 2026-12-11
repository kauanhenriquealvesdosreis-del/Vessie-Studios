import { describe, it, expect } from 'vitest';
import { buildVlPackage, parseVlPackage } from '../engines/loader/VlPackage';
import { parseBatchTitle, runBatch } from '../engines/loader/BatchRunner';
import { cliEngine } from '../engines/cli/CliEngine';
import { buildIntegrationPrompt } from '../engines/api/PromptMaster';
import { processLoadedFiles, progressBar, runVlContent } from '../engines/loader/VessieLoader';

describe('pacote .VL', () => {
  it('roundtrip com HTML + JS + C# + bat embutidos', () => {
    const text = buildVlPackage([
      { path: 'index.html', content: '<h1>oi</h1>' },
      { path: 'app.js', content: 'console.log(1)' },
      { path: 'main.cs', content: 'Console.WriteLine(2);' },
      { path: 'run.bat', content: 'echo oi' },
    ]);
    const parsed = parseVlPackage(text);
    expect(parsed.errors).toEqual([]);
    expect(parsed.files.map(f => f.path)).toEqual(['index.html', 'app.js', 'main.cs', 'run.bat']);
    expect(parsed.files[0].content).toBe('<h1>oi</h1>');
  });
});

describe('BatchRunner (.bat/.cmd subconjunto)', () => {
  it('echo, set, %VAR%, goto e if', () => {
    const out = runBatch([
      '@echo off',
      'set NOME=mundo',
      'echo Ola %NOME%',
      'if "%NOME%"=="mundo" goto fim',
      'echo nao deveria',
      ':fim',
      'echo pronto',
    ].join('\n'));
    expect(out).toEqual(['Ola mundo', 'pronto']);
  });

  it('title, call, if exist e ver', () => {
    expect(parseBatchTitle('@echo off\ntitle Minha Janela\nset X=1')).toBe('Minha Janela');
    const out = runBatch([
      'if exist helpers.bat goto tem',
      'echo nao tem',
      'goto fim',
      ':tem',
      'call helpers.bat',
      ':fim',
      'ver',
    ].join('\n'), [
      { path: 'helpers.bat', content: 'echo sou-helper' },
    ]);
    expect(out.join('\n')).toContain('sou-helper');
    expect(out.join('\n')).toContain('versão 0.2.0');
    expect(out.join('\n')).not.toContain('nao tem');
  });

  it('type lê arquivo do pacote e dir lista', () => {
    const out = runBatch('type notas.txt\ndir', [{ path: 'notas.txt', content: 'conteudo aqui' }]);
    expect(out).toContain('conteudo aqui');
    expect(out).toContain('notas.txt');
  });
});

describe('Start-Desktop (Interface.vl)', () => {
  it('abre o pacote embutido: HTML, título do batch e saídas', async () => {
    let shown = '';
    let title = '';
    const lines = await cliEngine.startDesktop({
      runJs: async () => ['[desktop] app.js carregado pelo loader .VL'],
      runCSharp: () => ({ logs: ['[desktop] main.cs executado'], widgets: [{ type: 'text' as const, label: 'Vessie Desktop' }] }),
      showHtml: html => { shown = html; },
      onTitle: t => { title = t; },
      showGui: () => undefined,
    });
    const text = lines.join('\n');
    expect(text).toContain('Start-Desktop → abrindo Interface.vl');
    expect(shown).toContain('Vessie Desktop');
    expect(title).toBe('Vessie Desktop');
    expect(text).toContain('[title] Vessie Desktop');
    expect(text).toContain('via-cmd' === text ? '' : 'Pronto. Este .bat foi interpretado');
  });

  it('Prompt Master cita MCP do site e ferramentas', () => {
    const md = buildIntegrationPrompt();
    expect(md).toContain('/mcp');
    expect(md).toContain('vessie.chat');
    expect(md).toContain('#/CLI');
  });
});

describe('processLoadedFiles + barra', () => {
  it('progressBar formata [███░░░] pct', () => {
    expect(progressBar(0)).toContain('] 0%');
    expect(progressBar(50)).toContain('] 50%');
    expect(progressBar(100)).toContain('] 100%');
    expect(progressBar(100)).not.toContain('░');
  });

  it('processa VL com HTML (captura p/ render), JS e C#', async () => {
    const vl = buildVlPackage([
      { path: 'index.html', content: '<p>pagina</p><script>1</script>' },
      { path: 'app.js', content: 'console.log("js")' },
      { path: 'main.cs', content: 'Console.WriteLine("cs");' },
      { path: 'run.cmd', content: 'echo via-cmd' },
    ]);
    let shownHtml = '';
    const pcts: number[] = [];
    const summary = await runVlContent(vl, 'pacote.vl', {
      onProgress: p => pcts.push(p),
      runJs: async () => ['log-js'],
      runCSharp: () => ({ logs: ['log-cs'], widgets: [] }),
      showHtml: html => { shownHtml = html; },
    });
    expect(shownHtml).toContain('<p>pagina</p>');
    expect(summary.html?.title).toBe('index.html');
    expect(summary.lines.join('\n')).toContain('log-js');
    expect(summary.lines.join('\n')).toContain('log-cs');
    expect(summary.lines.join('\n')).toContain('via-cmd');
    expect(Math.max(...pcts)).toBe(100);
  });
});
