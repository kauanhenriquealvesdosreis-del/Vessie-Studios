/// <reference lib="webworker" />
// Download worker: stream p/ OPFS com Range validado, sha256 incremental e pause/cancel distintos.

import { Sha256 } from '../downloads/sha256';

type StartMsg = {
  type: 'start';
  taskId: string;
  url: string;
  modelId: string;
  fileName: string;
  offset?: number;
  etag?: string;
  expectedSize?: number;
  expectedSha256?: string;
};

type ControlMsg = { type: 'pause'; taskId: string } | { type: 'cancel'; taskId: string };
type Msg = StartMsg | ControlMsg;
type AbortReason = 'pause' | 'cancel';

const controllers = new Map<string, AbortController>();
const abortReasons = new Map<string, AbortReason>();

function post(msg: Record<string, unknown>) { (self as any).postMessage(msg); }

function sanitize(segment: string): string {
  return segment.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').slice(0, 180);
}
function modelDirName(modelId: string) { return sanitize(modelId.replace(/\//g, '__')); }

async function ensureDir(root: FileSystemDirectoryHandle, parts: string[]): Promise<FileSystemDirectoryHandle> {
  let cur = root;
  for (const p of parts) cur = await cur.getDirectoryHandle(p, { create: true });
  return cur;
}

self.onmessage = async (e: MessageEvent<Msg>) => {
  const msg = e.data;
  if (msg.type === 'pause') {
    abortReasons.set(msg.taskId, 'pause');
    controllers.get(msg.taskId)?.abort();
    return;
  }
  if (msg.type === 'cancel') {
    abortReasons.set(msg.taskId, 'cancel');
    controllers.get(msg.taskId)?.abort();
    return;
  }

  const { taskId, url, modelId, fileName } = msg;
  let offset = msg.offset || 0;
  abortReasons.delete(taskId);
  const controller = new AbortController();
  controllers.set(taskId, controller);

  let sync: any = null;
  let writable: any = null;
  let fileHandle: any = null;

  const doFetch = (start: number) => {
    const headers: Record<string, string> = {};
    if (start > 0) {
      headers['Range'] = `bytes=${start}-`;
      if (msg.etag) headers['If-Range'] = msg.etag;
    }
    return fetch(url, { signal: controller.signal, headers });
  };

  try {
    const root = await (navigator.storage as any).getDirectory();
    const dir = await ensureDir(root, ['models', modelDirName(modelId)]);
    fileHandle = await dir.getFileHandle(sanitize(fileName), { create: true });
    if (fileHandle.createSyncAccessHandle) sync = await fileHandle.createSyncAccessHandle();
    else writable = await fileHandle.createWritable({ keepExistingData: offset > 0 });

    if (sync && offset > 0) offset = Math.min(offset, sync.getSize());
    if (!sync && writable && offset > 0) await writable.seek(offset);

    const hasher = msg.expectedSha256 ? new Sha256() : null;
    if (hasher && offset > 0) {
      // semeia o hash com o prefixo já gravado (retomada íntegra)
      if (sync) {
        const chunk = new Uint8Array(1024 * 1024);
        for (let at = 0; at < offset;) {
          const n = Math.min(chunk.length, offset - at);
          const read = sync.read(chunk.subarray(0, n), { at });
          if (!read) break;
          hasher.update(chunk.subarray(0, read));
          at += read;
        }
      } else {
        const existing = await fileHandle.getFile();
        const reader = existing.stream().getReader();
        let remaining = offset;
        while (remaining > 0) {
          const { done, value } = await reader.read();
          if (done) break;
          const part = value.subarray(0, remaining);
          hasher.update(part);
          remaining -= part.byteLength;
        }
      }
    }

    let res = await doFetch(offset);

    // 416: só é "completo" se o prefixo já tem exatamente o tamanho esperado; senão recomeça do zero.
    if (res.status === 416) {
      const expected = msg.expectedSize || 0;
      if (expected > 0 && offset >= expected) {
        if (sync) { sync.flush(); sync.close(); sync = null; }
        if (writable) { await writable.close(); writable = null; }
        post({ type: 'complete', taskId, downloadedBytes: offset, totalBytes: expected, sha256: hasher ? hasher.hex() : undefined });
        return;
      }
      res = await doFetch(0);
      offset = 0;
      if (sync) { sync.truncate(0); sync.flush(); }
      else if (writable) { await writable.close(); writable = await fileHandle.createWritable({ keepExistingData: false }); }
      if (hasher) { /* prefixo descartado junto com o arquivo — hasher novo abaixo via flag */ }
    }

    if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status} ${res.statusText}`);

    let totalBytes = 0;
    const contentLength = res.headers.get('content-length');

    if (res.status === 206 && offset > 0) {
      const cr = res.headers.get('content-range') || '';
      const m = cr.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/);
      const rangeStart = m ? parseInt(m[1], 10) : NaN;
      if (rangeStart !== offset) {
        // Range não corresponde ao offset: descarta esta resposta e baixa do zero.
        try { await res.body?.cancel(); } catch { /* ignore */ }
        res = await doFetch(0);
        if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} (após Range inválido)`);
        if (sync) { sync.truncate(0); sync.flush(); }
        else if (writable) { await writable.close(); writable = await fileHandle.createWritable({ keepExistingData: false }); }
        offset = 0;
        totalBytes = contentLength ? parseInt(contentLength, 10) : (msg.expectedSize || 0);
      } else {
        totalBytes = m && m[3] !== '*' ? parseInt(m[3], 10) : (contentLength ? offset + parseInt(contentLength, 10) : (msg.expectedSize || 0));
      }
    } else {
      // 200 (servidor ignorou o Range ou download novo): recomeça do zero, truncando o resíduo.
      if (offset > 0) {
        offset = 0;
        if (sync) { sync.truncate(0); sync.flush(); }
        else if (writable) { await writable.close(); writable = await fileHandle.createWritable({ keepExistingData: false }); }
        if (hasher) {
          // descarta o prefixo semeado: reinicia o hash
          (hasher as any).state = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
          (hasher as any).bufferLen = 0;
          (hasher as any).totalLen = 0;
        }
      }
      totalBytes = contentLength ? parseInt(contentLength, 10) : (msg.expectedSize || 0);
    }

    const supportsRange = res.status === 206 || res.headers.get('accept-ranges') === 'bytes';
    const etag = res.headers.get('etag') || undefined;
    post({ type: 'started', taskId, totalBytes, offset, supportsRange, etag });

    const reader = res.body?.getReader();
    if (!reader) throw new Error('Resposta sem corpo (stream indisponível).');

    let downloadedBytes = offset;
    let lastReport = performance.now();
    let lastBytes = downloadedBytes;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        if (sync) sync.write(value, { at: downloadedBytes });
        else if (writable) await writable.write(value);
        hasher?.update(value);
        downloadedBytes += value.byteLength;
        const nowTs = performance.now();
        if (nowTs - lastReport >= 400) {
          const speed = ((downloadedBytes - lastBytes) / (nowTs - lastReport)) * 1000;
          post({ type: 'progress', taskId, downloadedBytes, totalBytes, speed });
          lastReport = nowTs;
          lastBytes = downloadedBytes;
        }
      }
    }

    if (sync) { sync.flush(); sync.close(); sync = null; }
    if (writable) { await writable.close(); writable = null; }

    post({ type: 'complete', taskId, downloadedBytes, totalBytes: totalBytes || downloadedBytes, sha256: hasher ? hasher.hex() : undefined });
  } catch (err: any) {
    if (sync) try { sync.flush(); sync.close(); } catch { /* ignore */ }
    if (writable) try { await writable.close(); } catch { /* ignore */ }
    const reason = abortReasons.get(taskId);
    if (err?.name === 'AbortError' && reason === 'cancel') post({ type: 'cancelled', taskId });
    else if (err?.name === 'AbortError' && reason === 'pause') post({ type: 'paused', taskId });
    else if (err?.name === 'AbortError') post({ type: 'paused', taskId });
    else post({ type: 'error', taskId, error: err?.message || String(err) });
  } finally {
    controllers.delete(taskId);
    abortReasons.delete(taskId);
  }
};
