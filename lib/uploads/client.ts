import Dexie, { type EntityTable } from 'dexie';
import { createSHA256, createMD5 } from 'hash-wasm';
import { acknowledgedOffset } from './protocol';
import { ApiError } from './batch';
import { rateLimitedFetch } from './rate-retry';
export interface LocalUpload {
  id: string;
  tripId: string;
  name: string;
  size: number;
  lastModified: number;
  sha256: string;
  md5: string;
  offset: number;
  status: string;
  mime: string;
  aiConsent: boolean;
  localOnly?: boolean;
  error?: string;
}
export const cache = new Dexie('saicloud-v1') as Dexie & {
  uploads: EntityTable<LocalUpload, 'id'>;
};
cache.version(1).stores({ uploads: 'id,tripId,status' });
export async function api<T = Record<string, unknown>>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const r = await rateLimitedFetch(`/api/${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  const data = await r.json();
  if (!r.ok) throw new ApiError(data.error || 'Request failed', r.status, data.code);
  return data;
}
export async function checksums(file: File, onProgress?: (p: number) => void, yieldToUI = true) {
  const sha = await createSHA256(),
    md5 = await createMD5();
  sha.init();
  md5.init();
  for (let offset = 0; offset < file.size; offset += 4 * 1024 ** 2) {
    const bytes = new Uint8Array(await file.slice(offset, offset + 4 * 1024 ** 2).arrayBuffer());
    sha.update(bytes);
    md5.update(bytes);
    onProgress?.(Math.min(1, (offset + bytes.length) / file.size));
    if (yieldToUI) await new Promise((r) => setTimeout(r, 0));
  }
  return { sha256: sha.digest('hex'), md5: md5.digest('hex') };
}
export interface UploadAccess {
  uploadUrl: string;
  statusUrl: string;
  token: string;
  statusToken: string;
}
export async function sendFile(
  file: File,
  record: LocalUpload,
  signal: AbortSignal,
  onProgress: (offset: number) => void,
) {
  let access = await api<UploadAccess>(`uploads/${record.id}/access`, 'POST', {}, signal),
    lastAccess = Date.now();
  let offset = 0;
  async function refresh() {
    if (Date.now() - lastAccess > 180000) {
      access = await api<UploadAccess>(`uploads/${record.id}/access`, 'POST', {}, signal);
      lastAccess = Date.now();
    }
  }
  async function status() {
    await refresh();
    const r = await transferRequest('status', {
      method: 'POST',
      headers: { Authorization: `Bearer ${access.statusToken}` },
      signal,
      redirect: 'error',
    });
    if (r.status === 410) throw Error('Session expired. Cancel this upload and start it again.');
    return acknowledgedOffset(r, file.size);
  }
  function transferRequest(kind: 'status' | 'upload', init: RequestInit) {
    return rateLimitedFetch(
      kind === 'status' ? access.statusUrl : access.uploadUrl,
      init,
      async (_url, options) => {
        await refresh();
        const headers = new Headers(options?.headers);
        headers.set(
          'Authorization',
          `Bearer ${kind === 'status' ? access.statusToken : access.token}`,
        );
        let response = await fetch(kind === 'status' ? access.statusUrl : access.uploadUrl, {
          ...options,
          headers,
        });
        if (
          response.status === 403 &&
          response.headers.get('X-SaiCloud-Error') === 'TRANSFER_TOKEN_EXPIRED'
        ) {
          await response.body?.cancel();
          access = await api<UploadAccess>(`uploads/${record.id}/access`, 'POST', {}, signal);
          lastAccess = Date.now();
          headers.set(
            'Authorization',
            `Bearer ${kind === 'status' ? access.statusToken : access.token}`,
          );
          response = await fetch(kind === 'status' ? access.statusUrl : access.uploadUrl, {
            ...options,
            headers,
          });
        }
        return response;
      },
    );
  }
  offset = await status();
  let retries = 0;
  while (offset < file.size) {
    signal.throwIfAborted();
    await refresh();
    const end = Math.min(offset + 32 * 1024 ** 2, file.size);
    try {
      const r = await transferRequest('upload', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${access.token}`,
          'Content-Range': `bytes ${offset}-${end - 1}/${file.size}`,
          'Content-Type': record.mime,
        },
        body: file.slice(offset, end),
        signal,
        redirect: 'error',
      });
      if (r.status === 200) offset = file.size;
      else if (r.status === 202) {
        const next = acknowledgedOffset(r, file.size);
        if (next <= offset || next > end) throw Error('Invalid confirmed offset');
        offset = next;
      } else throw Error(`Transfer failed (${r.status})`);
      retries = 0;
      await cache.uploads.update(record.id, { offset, status: 'uploading' });
      onProgress(offset);
    } catch (e) {
      if (signal.aborted) throw e;
      if (++retries > 5) throw e;
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** retries, 15000)));
      offset = await status();
    }
  }
  await api(`uploads/${record.id}/complete`, 'POST', {}, signal);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('saicloud:media-added'));
  await cache.uploads.update(record.id, { offset: file.size, status: 'complete' });
}
