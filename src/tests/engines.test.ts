import { describe, it, expect } from 'vitest';
import { runCSharp } from '../engines/csharp/CSharpSandbox';
import { detectPagesInfo, workflowYaml } from '../engines/deploy/GitHubPagesDeploy';
import { cliEngine } from '../engines/cli/CliEngine';

describe('C# sandbox', () => {
  it('executa aritmética e Console.WriteLine', () => {
    const r = runCSharp('var x = 1 + 2 * 3; Console.WriteLine(x);');
    expect(r.logs).toEqual(['7']);
  });

  it('executa for, interpolação e Math', () => {
    const r = runCSharp('int soma = 0; for (int i = 1; i <= 4; i++) { soma += i; } Console.WriteLine($"soma={soma} raiz={Math.Sqrt(16)}");');
    expect(r.logs).toEqual(['soma=10 raiz=4']);
  });

  it('executa if/else e while', () => {
    const r = runCSharp('int n = 0; while (n < 3) { n++; } if (n == 3) { Console.WriteLine("ok"); } else { Console.WriteLine("no"); }');
    expect(r.logs).toEqual(['ok']);
  });

  it('ImGui: Text/Button/Slider produzem widgets e Button retorna o clique', () => {
    const code = 'double vel = 0; ImGui.Text("painel"); ImGui.SliderFloat("velocidade", ref vel, 0, 10, 4); if (ImGui.Button("OK")) { Console.WriteLine("clicou"); }';
    const sem = runCSharp(code);
    expect(sem.widgets.map(w => w.type)).toEqual(['text', 'slider', 'button']);
    const com = runCSharp(code, { clickedLabel: 'OK', vars: {} });
    expect(com.logs).toEqual(['clicou']);
  });

  it('aceita programa completo com class/Main', () => {
    const r = runCSharp('using System; class Program { static void Main(string[] args) { Console.WriteLine("oi"); } }');
    expect(r.logs).toEqual(['oi']);
  });
});

describe('deploy GitHub Pages', () => {
  it('gera workflow com deploy-pages', () => {
    const y = workflowYaml('Vessie-Studios');
    expect(y).toContain('actions/deploy-pages@v4');
    expect(y).toContain('npm run build');
    expect(y).toContain('branches: [main]');
  });

  it('detecta project page e base esperada', () => {
    const info = detectPagesInfo({ origin: 'https://kauat.github.io', pathname: '/Vessie-Studios/', hostname: 'kauat.github.io' });
    expect(info.isGithubPages).toBe(true);
    expect(info.expectedBase).toBe('/Vessie-Studios/');
    expect(info.checks.every(c => c.ok)).toBe(true);
  });
});

describe('CliEngine', () => {
  it('sumJs e matrixJs executam de verdade', () => {
    expect(cliEngine.sumJs(100).sum).toBe(5050);
    const m = cliEngine.matrixJs(5);
    expect(m.ms).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(m.checksum)).toBe(true);
  });
});
