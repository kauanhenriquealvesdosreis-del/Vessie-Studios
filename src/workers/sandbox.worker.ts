/// <reference lib="webworker" />
// Sandbox JS: executa código do usuário em Worker isolado (sem acesso ao DOM/UI).

type Msg = { type: 'run'; code: string };

function post(msg: unknown) { (self as any).postMessage(msg); }

self.onmessage = (e: MessageEvent<Msg>) => {
  if (e.data?.type !== 'run') return;
  const logs: string[] = [];
  const fmt = (v: unknown) => {
    try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? String(v); }
    catch { return String(v); }
  };
  const fakeConsole = {
    log: (...a: unknown[]) => logs.push(a.map(fmt).join(' ')),
    info: (...a: unknown[]) => logs.push(a.map(fmt).join(' ')),
    warn: (...a: unknown[]) => logs.push('[warn] ' + a.map(fmt).join(' ')),
    error: (...a: unknown[]) => logs.push('[erro] ' + a.map(fmt).join(' ')),
  };
  try {
    const fn = new Function('console', `"use strict";\n${e.data.code}`);
    const result = fn(fakeConsole);
    if (result !== undefined) logs.push(String(result));
    post({ type: 'done', logs });
  } catch (err: any) {
    logs.push(`Erro: ${err?.message || String(err)}`);
    post({ type: 'error', logs });
  }
};
