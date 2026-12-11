/// <reference lib="webworker" />
// Download worker: streams a URL into OPFS incrementally.

type StartMsg = {
  type: 'start';
  taskId: string;
  url: string;
  modelId: string;
  fileName: string;
  offset?: number; // resume
};

type ControlMsg = { type: 'pause'; taskId: string } | { type: 'cancel'; taskId: string };

type Msg = StartMsg | ControlMsg;

const controllers = new Map<string, AbortController>();
const paused = new Set<string>();

function post(msg: any) { (self as any).postMessage(msg); }

function sanitize(segment: string): string {
  return segment.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').slice(0, 180);
}
function modelDirName(modelId: string) { return sanitize(modelId.replace(/\//g, '__')); }

async function ensureDir(root: FileSystemDirectoryHandle, parts: string[]): Promise<FileSystemDirectoryHandle> {
  let cur = root;
  for (const p of parts) cur = await cur.getDirectoryHandle(p, { create: true });
  return cur;
}

async function getSyncHandle(modelId: string, fileName: string) {
  const root = await (navigator.storage as any).getDirectory();
  const dir = await ensureDir(root, ['models', modelDirName(modelId)]);
  const handle: any = await dir.getFileHandle(sanitize(fileName), { create: true });
  if (handle.createSyncAccessHandle) {
    return await handle.createSyncAccessHandle();
  }
  // fallback
  return null;
}

self.onmessage = async (e: MessageEvent<Msg>) => {
  const msg = e.data;
  if (msg.type === 'pause') {
    paused.add(msg.taskId);
    controllers.get(msg.taskId)?.abort();
    return;
  }
  if (msg.type === 'cancel') {
    paused.add(msg.taskId);
    controllers.get(msg.taskId)?.abort();
    return;
  }
  if (msg.type === 'start') {
    const { taskId, url, modelId, fileName } = msg;
    let offset = msg.offset || 0;
    paused.delete(taskId);
    const controller = new AbortController();
    controllers.set(taskId, controller);

    let sync: any = null;
    let writable: any = null;
    let fileHandle: any = null;
    try {
      sync = await getSyncHandle(modelId, fileName);
      if (!sync) {
        // fallback writable
        const root = await (navigator.storage as any).getDirectory();
        const dir = await ensureDir(root, ['models', modelDirName(modelId)]);
        fileHandle = await dir.getFileHandle(sanitize(fileName), { create: true });
        // For resume without sync handle, we can't seek efficiently; only support from 0 or append
        writable = await fileHandle.createWritable({ keepExistingData: offset > 0 });
        if (offset > 0) await writable.seek(offset);
      }

      // If we have sync handle and offset > current size, clamp
      if (sync && offset > 0) {
        const size = sync.getSize();
        if (offset > size) offset = size;
      }

      const headers: Record<string, string> = {};
      if (offset > 0) headers['Range'] = `bytes=${offset}-`;
      const res = await fetch(url, { signal: controller.signal, headers });
      if (!res.ok && !(res.status === 206)) {
        // 416 Range Not Satisfiable - maybe already complete
        if (res.status === 416) {
          post({ type: 'complete', taskId, downloadedBytes: offset, totalBytes: offset });
          return;
        }
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }

      // Determine total size
      let totalBytes = 0;
      const contentLength = res.headers.get('content-length');
      if (res.status === 206) {
        const cr = res.headers.get('content-range'); // bytes start-end/total
        const m = cr?.match(/\/(\d+)/);
        if (m) totalBytes = parseInt(m[1], 10);
        else if (contentLength) totalBytes = offset + parseInt(contentLength, 10);
      } else {
        // server ignored Range, restart from 0
        if (offset > 0) {
          offset = 0;
          if (sync) { sync.truncate(0); }
          // writable fallback: recreate
          if (writable) { await writable.close(); writable = await fileHandle.createWritable({ keepExistingData: false }); }
        }
        if (contentLength) totalBytes = parseInt(contentLength, 10);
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
          if (sync) {
            sync.write(value, { at: downloadedBytes });
          } else if (writable) {
            await writable.write(value);
          }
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

      post({ type: 'complete', taskId, downloadedBytes, totalBytes: totalBytes || downloadedBytes });
    } catch (err: any) {
      if (sync) try { sync.flush(); sync.close(); } catch { /* */ }
      if (writable) try { await writable.close(); } catch { /* */ }
      if (err?.name === 'AbortError') {
        if (paused.has(taskId)) post({ type: 'paused', taskId });
        else post({ type: 'cancelled', taskId });
      } else {
        post({ type: 'error', taskId, error: err?.message || String(err) });
      }
    } finally {
      controllers.delete(taskId);
      paused.delete(taskId);
    }
  }
};
