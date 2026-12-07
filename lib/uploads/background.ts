import { checksums, sendFile, type LocalUpload } from './client';
let worker: Worker | undefined;
type Task = {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  progress?: (offset: number) => void;
  cleanup: () => void;
};
const pending = new Map<string, Task>();
export function stopUploadWorker() {
  worker?.terminate();
  worker = undefined;
  for (const task of pending.values()) {
    task.cleanup();
    task.reject(new DOMException('Upload stopped', 'AbortError'));
  }
  pending.clear();
}
function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('../../workers/upload.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event) => {
      const data = event.data;
      if (data.type === 'media-added') {
        window.dispatchEvent(new Event('saicloud:media-added'));
        return;
      }
      if (data.type === 'rate-wait') {
        window.dispatchEvent(
          new CustomEvent('saicloud:rate-wait', { detail: { until: data.until } }),
        );
        return;
      }
      const task = pending.get(data.id);
      if (!task) return;
      if (data.type === 'progress') {
        task.progress?.(data.offset);
        return;
      }
      pending.delete(data.id);
      task.cleanup();
      if (data.type === 'error') {
        const error = Object.assign(new Error(data.error.message), data.error);
        task.reject(error);
      } else task.resolve(data.result);
    };
    worker.onerror = () => stopUploadWorker();
  }
  return worker;
}
function task<T>(
  action: 'hash' | 'send',
  file: File,
  record?: LocalUpload,
  signal?: AbortSignal,
  progress?: (offset: number) => void,
) {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const id = crypto.randomUUID(),
      target = getWorker();
    const abort = () => {
      target.postMessage({ id, action: 'abort' });
      pending.delete(id);
      signal?.removeEventListener('abort', abort);
      reject(signal?.reason);
    };
    pending.set(id, {
      resolve: (result) => resolve(result as T),
      reject,
      progress,
      cleanup: () => signal?.removeEventListener('abort', abort),
    });
    signal?.addEventListener('abort', abort, { once: true });
    try {
      target.postMessage({ id, action, file, record });
    } catch (error) {
      pending.delete(id);
      signal?.removeEventListener('abort', abort);
      reject(error);
    }
  });
}
export const backgroundChecksums = (file: File, signal?: AbortSignal) =>
  typeof Worker === 'undefined'
    ? checksums(file)
    : task<{ sha256: string; md5: string }>('hash', file, undefined, signal);
export const backgroundSendFile = (
  file: File,
  record: LocalUpload,
  signal: AbortSignal,
  progress: (offset: number) => void,
) =>
  typeof Worker === 'undefined'
    ? sendFile(file, record, signal, progress)
    : task<void>('send', file, record, signal, progress);
