/* Execução JS não confiável em iframe sandboxado (origem opaca):
   sem acesso a DOM da página, cookies, storage ou rede da origem do app.
   Comunicação só por postMessage validado pela janela do iframe. */

export function runInSandboxFrame(code: string, timeoutMs = 3000): Promise<string[]> {
  return new Promise(resolve => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.style.display = 'none';
    const logs: string[] = [];
    let settled = false;

    const finish = (extra?: string) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      clearTimeout(timer);
      iframe.remove();
      if (extra) logs.push(extra);
      resolve(logs.length ? logs : ['(sem saída)']);
    };

    const onMsg = (e: MessageEvent) => {
      if (e.source !== iframe.contentWindow) return;
      const data = e.data as { type?: string; text?: string; logs?: string[] } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'done' && Array.isArray(data.logs)) { logs.push(...data.logs); finish(); }
      else if (data.type === 'error') finish(`Erro: ${data.text || 'erro no sandbox'}`);
    };
    window.addEventListener('message', onMsg);
    const timer = setTimeout(() => finish('(sandbox: tempo esgotado — iframe encerrado)'), timeoutMs);

    const escaped = code.replace(/<\/script>/gi, '<\\/script>');
    iframe.srcdoc = `<!doctype html><html><body><script>
      const __logs = [];
      const __fmt = v => { try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? String(v); } catch { return String(v); } };
      console.log = (...a) => __logs.push(a.map(__fmt).join(' '));
      console.info = console.log;
      console.warn = (...a) => __logs.push('[warn] ' + a.map(__fmt).join(' '));
      console.error = (...a) => __logs.push('[erro] ' + a.map(__fmt).join(' '));
      window.addEventListener('error', e => parent.postMessage({ type: 'error', text: e.message }, '*'));
      try {
        const __result = (function () { ${escaped} })();
        if (__result !== undefined) __logs.push(String(__result));
        parent.postMessage({ type: 'done', logs: __logs }, '*');
      } catch (e) {
        parent.postMessage({ type: 'error', text: (e && e.message) || String(e) }, '*');
      }
    <\/script></body></html>`;
    document.body.appendChild(iframe);
  });
}
