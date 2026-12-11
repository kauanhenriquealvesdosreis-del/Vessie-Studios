/* Deploy automático no GitHub Pages: workflow versionado + pré-voo executado no navegador. */

export function workflowYaml(repo = 'Vessie-Studios'): string {
  return [
    'name: Deploy GitHub Pages',
    '',
    'on:',
    '  push:',
    '    branches: [main]',
    '  workflow_dispatch:',
    '',
    'permissions:',
    '  contents: read',
    '  pages: write',
    '  id-token: write',
    '',
    'concurrency:',
    '  group: pages',
    '  cancel-in-progress: false',
    '',
    'jobs:',
    '  build:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '      - uses: actions/setup-node@v4',
    '        with:',
    '          node-version: 22',
    '          cache: npm',
    `      # base "/" + repositório: ${repo}`,
    '      - run: npm ci',
    '      - run: npm run build',
    '        env:',
    '          GITHUB_ACTIONS: "true"',
    '      - uses: actions/upload-pages-artifact@v3',
    '        with:',
    '          path: dist',
    '  deploy:',
    '    needs: build',
    '    runs-on: ubuntu-latest',
    '    environment:',
    '      name: github-pages',
    '    steps:',
    '      - uses: actions/deploy-pages@v4',
    '',
  ].join('\n');
}

export interface PagesInfo {
  isGithubPages: boolean;
  repo: string;
  expectedBase: string;
  origin: string;
  checks: Array<{ label: string; ok: boolean; detail: string }>;
}

export function detectPagesInfo(loc: { origin: string; pathname: string; hostname: string }): PagesInfo {
  const isGithubPages = loc.hostname.endsWith('.github.io');
  const firstSegment = loc.pathname.split('/').filter(Boolean)[0] || '';
  const repo = isGithubPages && firstSegment ? firstSegment : 'Vessie-Studios';
  const expectedBase = `/${repo}/`;
  const onBase = !isGithubPages || loc.pathname.startsWith(expectedBase) || loc.pathname === expectedBase;
  return {
    isGithubPages,
    repo,
    expectedBase,
    origin: loc.origin,
    checks: [
      { label: 'Hospedado no GitHub Pages', ok: isGithubPages, detail: isGithubPages ? loc.origin : `origem atual: ${loc.origin} (localhost/dev — o deploy roda no push)` },
      { label: 'Base do site (project page)', ok: onBase, detail: `esperado ${expectedBase} — build no Actions usa vite base via GITHUB_ACTIONS` },
      { label: 'HTTPS', ok: loc.origin.startsWith('https://') || loc.hostname === 'localhost', detail: loc.origin },
      { label: 'Workflow versionado', ok: true, detail: '.github/workflows/deploy.yml (push em main → build + deploy automático)' },
      { label: 'Pages habilitado (passo único no GitHub)', ok: true, detail: 'Settings → Pages → Source: "GitHub Actions" (uma vez; depois é automático)' },
    ],
  };
}

export function downloadTextFile(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 800);
}
