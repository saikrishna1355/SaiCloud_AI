'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { UploadCloud, Pause, Play, X, CheckCircle2, FileUp, SkipForward } from 'lucide-react';
import { api, cache, type LocalUpload } from '@/lib/uploads/client';
import { backgroundChecksums, backgroundSendFile } from '@/lib/uploads/background';
import { useUploadHost, type UploadStatus } from './upload-context';
import { bytes } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import exifr from 'exifr';
import { admitBatch, type Admission } from '@/lib/uploads/batch';
import { uploadMime } from '@/lib/uploads/metadata';
import { recoverUploadQueue, finishedUploadIds } from '@/lib/uploads/queue';
import { rateLimitedFetch } from '@/lib/uploads/rate-retry';
import { videoThumbnail } from '@/lib/uploads/video-thumbnail';
import { UploadSlots } from '@/lib/uploads/slots';
const thumbnailSlots = new UploadSlots(2);
type Row = LocalUpload & { file?: File; error?: string; speed?: number };
export default function Uploads({ tripId }: { tripId: string; notify: (s: string) => void }) {
  const mount = useRef<HTMLDivElement>(null),
    { register } = useUploadHost();
  useEffect(() => {
    if (mount.current) return register(tripId, mount.current);
  }, [tripId, register]);
  return <div ref={mount} />;
}
export function UploadQueue({
  tripId,
  notify,
  target,
  report,
}: {
  tripId: string;
  notify: (s: string) => void;
  target: HTMLElement | null;
  report: (tripId: string, status: UploadStatus) => void;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [admitting, setAdmitting] = useState(false);
  useEffect(
    () =>
      report(tripId, {
        active: rows.filter((r) => ['queued', 'uploading', 'waiting'].includes(r.status)).length,
        admitting,
      }),
    [rows, admitting, report, tripId],
  );
  const [retryAt, setRetryAt] = useState(0);
  useEffect(() => {
    const waiting = (event: Event) =>
      setRetryAt((previous) =>
        Math.max(previous, (event as CustomEvent<{ until: number }>).detail.until),
      );
    window.addEventListener('saicloud:rate-wait', waiting);
    return () => window.removeEventListener('saicloud:rate-wait', waiting);
  }, []);
  useEffect(() => {
    if (!retryAt) return;
    const timer = setTimeout(() => setRetryAt(0), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [retryAt]);
  const consent = true;
  const lifetime = useRef(new AbortController());
  const rowsRef = useRef<Row[]>([]),
    active = useRef(new Map<string, AbortController>()),
    input = useRef<HTMLInputElement>(null),
    processing = useRef(false);
  const clearFinished = useCallback(() => {
    const ids = finishedUploadIds(rowsRef.current, processing.current, active.current.size);
    if (!ids.length) return;
    const completed = rowsRef.current.filter(
      (row) => ids.includes(row.id) && row.status === 'complete',
    ).length;
    rowsRef.current = rowsRef.current.filter((row) => !ids.includes(row.id));
    setRows(rowsRef.current);
    void cache.uploads.bulkDelete(ids).catch(() => {});
    if (completed)
      notify(
        rowsRef.current.length
          ? `${completed} uploaded. Unfinished files remain in the queue.`
          : `${completed} uploaded. Queue cleared.`,
      );
  }, [notify]);
  function update(id: string, patch: Partial<Row>) {
    rowsRef.current = rowsRef.current.map((r) => (r.id === id ? { ...r, ...patch } : r));
    setRows(rowsRef.current);
  }
  function append(row: Row) {
    rowsRef.current = [...rowsRef.current, row];
    setRows(rowsRef.current);
  }
  const persist = useCallback(
    (row: Row) => {
      void cache.uploads
        .put({ ...row, file: undefined } as LocalUpload)
        .catch(() => notify('Local queue recovery could not be saved. Keep this tab open.'));
    },
    [notify],
  );
  useEffect(() => {
    let live = true;
    lifetime.current = new AbortController();
    void cache.uploads
      .where('tripId')
      .equals(tripId)
      .toArray()
      .then((saved) => {
        if (live) {
          const restored = recoverUploadQueue(saved);
          rowsRef.current = restored.rows;
          setRows(restored.rows);
          void cache.uploads.bulkDelete(restored.remove).catch(() => {});
        }
      });
    const running = active.current;
    return () => {
      live = false;
      lifetime.current.abort();
      for (const c of running.values()) c.abort();
    };
  }, [tripId]);
  useEffect(() => {
    const resume = () => {
      if (!navigator.onLine || document.visibilityState === 'hidden') return;
      rowsRef.current = rowsRef.current.map((row) =>
        row.status === 'waiting' && row.file && !row.localOnly
          ? { ...row, status: 'queued', error: undefined }
          : row,
      );
      setRows(rowsRef.current);
    };
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);
  async function add(files: FileList | File[] | null) {
    if (!files || processing.current) return;
    if (files.length > 100) {
      notify('Choose up to 100 files per batch.');
      return;
    }
    processing.current = true;
    setAdmitting(true);
    const signal = lifetime.current.signal;
    try {
      const summary = await admitBatch(
        Array.from(files),
        async (file): Promise<Admission> => {
          const previousFailure = rowsRef.current.find(
            (r) =>
              r.localOnly &&
              r.status !== 'skipped' &&
              r.name === file.name &&
              r.size === file.size &&
              r.lastModified === file.lastModified,
          );
          if (previousFailure) {
            rowsRef.current = rowsRef.current.filter((r) => r.id !== previousFailure.id);
            setRows(rowsRef.current);
            void cache.uploads.delete(previousFailure.id).catch(() => {});
          }
          notify(`Checking ${file.name}…`);
          const sums = await backgroundChecksums(file, signal);
          signal.throwIfAborted();
          const existing = rowsRef.current.find(
            (r) => r.sha256 === sums.sha256 && r.size === file.size && !r.localOnly,
          );
          if (existing) {
            if (['reselect', 'paused', 'failed'].includes(existing.status)) {
              update(existing.id, { file, status: 'queued', error: undefined });
              return 'resumed';
            }
            const skipped: Row = {
              ...existing,
              id: `local-${crypto.randomUUID()}`,
              name: file.name,
              lastModified: file.lastModified,
              status: 'skipped',
              localOnly: true,
              offset: 0,
              file: undefined,
              error:
                existing.status === 'complete'
                  ? 'Duplicate already uploaded.'
                  : 'Duplicate already in the upload queue.',
            };
            append(skipped);
            persist(skipped);
            return 'skipped';
          }
          const mime = uploadMime(file.name, file.type);
          let metadata: Record<string, unknown> = {};
          try {
            const exif = await exifr.parse(file);
            if (exif) {
              metadata = {
                capturedAt: exif.DateTimeOriginal?.toISOString(),
                width: exif.ExifImageWidth,
                height: exif.ExifImageHeight,
              };
            }
          } catch {
            /* EXIF is optional; an unsupported decoder never blocks originals. */
          }
          const server = await api<{ _id: string }>(
            'uploads',
            'POST',
            {
              tripId,
              name: file.name,
              size: file.size,
              mime,
              ...sums,
              aiConsent: consent,
              aiConsentExplicit: false,
              ...metadata,
            },
            signal,
          );
          const row: Row = {
            id: server._id,
            tripId,
            name: file.name,
            size: file.size,
            lastModified: file.lastModified,
            mime,
            ...sums,
            offset: 0,
            status: 'queued',
            aiConsent: consent,
            file,
          };
          append(row);
          persist(row);
          return 'queued';
        },
        (file, error, duplicate) => {
          const row: Row = {
            id: `local-${crypto.randomUUID()}`,
            tripId,
            name: file.name,
            size: file.size,
            lastModified: file.lastModified,
            mime: file.type || 'application/octet-stream',
            sha256: '',
            md5: '',
            offset: 0,
            status: duplicate ? 'skipped' : 'failed',
            aiConsent: consent,
            localOnly: true,
            file: duplicate ? undefined : file,
            error: duplicate
              ? 'Exact duplicate already exists. Skipped.'
              : error instanceof Error
                ? error.message
                : 'Unable to add file',
          };
          append(row);
          persist(row);
        },
        signal,
      );
      notify(
        `${summary.queued} queued · ${summary.resumed} resumed · ${summary.skipped} skipped · ${summary.failed} failed`,
      );
    } catch (error) {
      if (!signal.aborted) notify((error as Error).message);
    } finally {
      processing.current = false;
      setAdmitting(false);
      clearFinished();
    }
  }
  useEffect(() => {
    for (const row of rows) {
      if (active.current.size >= 3) break;
      if (row.status !== 'queued' || !row.file || active.current.has(row.id)) continue;
      const controller = new AbortController();
      active.current.set(row.id, controller);
      const started = Date.now(),
        base = row.offset;
      update(row.id, { status: 'uploading' });
      void backgroundSendFile(row.file, row, controller.signal, (offset) =>
        update(row.id, {
          offset,
          speed: (offset - base) / Math.max((Date.now() - started) / 1000, 1),
        }),
      )
        .then(() => {
          update(row.id, { status: 'complete', offset: row.size });
          void thumbnail(row.file!, row.id, lifetime.current.signal);
        })
        .catch((e) => {
          const current = rowsRef.current.find((item) => item.id === row.id);
          if (!current) return;
          const failure = {
            status: controller.signal.aborted
              ? 'paused'
              : ['TypeError', 'NetworkError', 'TimeoutError', 'AbortError'].includes(e.name)
                ? 'waiting'
                : 'failed',
            error: controller.signal.aborted
              ? undefined
              : ['TypeError', 'NetworkError', 'TimeoutError', 'AbortError'].includes(e.name)
                ? 'Connection interrupted. Will resume when you return or reconnect.'
                : e.message,
          };
          update(row.id, failure);
          persist({ ...current, ...failure });
        })
        .finally(() => {
          active.current.delete(row.id);
          clearFinished();
          setRows((r) => [...r]);
        });
    }
  }, [rows, clearFinished, persist]); // Queue is bounded to three controllers; each file sends sequential chunks.
  async function cancel(row: Row) {
    active.current.get(row.id)?.abort();
    try {
      if (!row.localOnly) await api(`uploads/${row.id}`, 'DELETE');
      await cache.uploads.delete(row.id);
      rowsRef.current = rowsRef.current.filter((r) => r.id !== row.id);
      setRows(rowsRef.current);
    } catch (e) {
      notify((e as Error).message);
    }
  }
  const total = rows.reduce((a, r) => a + (r.status === 'skipped' ? 0 : r.size), 0),
    done = rows.reduce((a, r) => a + (r.status === 'skipped' ? 0 : r.offset), 0),
    speed = rows.reduce((a, r) => a + (r.status === 'uploading' ? r.speed || 0 : 0), 0);
  return target
    ? createPortal(
        <>
          <div className="section-intro">
            <h2>Room for every moment</h2>
            <p>Your originals go straight through the secure transfer gateway to Google Drive.</p>
            <p className="muted">
              You can browse other pages while uploads run. Keep this browser open. Phones may pause
              uploads while minimized; return here to resume.
            </p>
          </div>
          <div
            className="dropzone"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void add(e.dataTransfer.files);
            }}
          >
            <div className="upload-cloud">
              <UploadCloud size={30} />
            </div>
            <h3>Drop your memories here</h3>
            <p>Photos, videos & RAW originals · Up to 100 files per batch · Up to 20 GB per file</p>
            <Button onClick={() => input.current?.click()}>Choose files</Button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                const files = Array.from(e.currentTarget.files || []);
                e.currentTarget.value = '';
                void add(files);
              }}
            />
          </div>
          {rows.length > 0 && (
            <section className="panel">
              {retryAt > 0 && (
                <p role="status">
                  Server request limit reached. Your queue is waiting and will resume automatically.
                  Keep this tab open.
                </p>
              )}
              <div className="section-heading">
                <h3>
                  Upload queue <span className="badge">{rows.length}</span>
                </h3>
                <span>
                  {total ? Math.round((done / total) * 100) : 100}% · {bytes(done)} / {bytes(total)}
                </span>
              </div>
              <progress max={total || 1} value={total ? done : 1} />
              <p className="muted">
                {bytes(speed)}/s ·{' '}
                {speed
                  ? `${Math.ceil((total - done) / speed / 60)} min remaining`
                  : 'Ready when you are'}{' '}
                · {rows.filter((r) => r.status === 'complete').length} complete ·{' '}
                {rows.filter((r) => r.status === 'failed').length} failed ·{' '}
                {rows.filter((r) => r.status === 'skipped').length} skipped
              </p>
              {rows.map((row) => (
                <div className="upload-row" key={row.id}>
                  <FileUp />
                  <div className="grow">
                    <strong>{row.name}</strong>
                    <div className="muted">
                      {bytes(row.size)} · {row.status}{' '}
                      {row.status === 'reselect' && '— choose the same file to resume'}
                    </div>
                    {row.status !== 'skipped' && <progress max={row.size} value={row.offset} />}
                    {row.error && (
                      <div className={row.status === 'skipped' ? 'muted' : 'error-text'}>
                        {row.error}
                      </div>
                    )}
                  </div>
                  {row.status === 'complete' ? (
                    <CheckCircle2 className="green" />
                  ) : row.status === 'skipped' ? (
                    <>
                      <SkipForward size={18} className="muted" />
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Dismiss skipped file"
                        onClick={() => void cancel(row)}
                      >
                        <X size={18} />
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={row.status === 'uploading' ? 'Pause' : 'Resume'}
                        onClick={() =>
                          row.status === 'uploading'
                            ? active.current.get(row.id)?.abort()
                            : row.file
                              ? row.localOnly
                                ? void add([row.file])
                                : update(row.id, { status: 'queued', error: undefined })
                              : input.current?.click()
                        }
                      >
                        {row.status === 'uploading' ? <Pause size={18} /> : <Play size={18} />}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Cancel upload"
                        onClick={() => void cancel(row)}
                      >
                        <X size={18} />
                      </Button>
                    </>
                  )}
                </div>
              ))}
            </section>
          )}
        </>,
        target,
      )
    : null;
}
async function thumbnail(file: File, mediaId: string, signal: AbortSignal) {
  const release = await thumbnailSlots.acquire(signal).catch(() => null);
  if (!release) return;
  try {
    await createThumbnail(file, mediaId, signal);
  } finally {
    release();
  }
}
async function createThumbnail(file: File, mediaId: string, signal: AbortSignal) {
  if (uploadMime(file.name, file.type).startsWith('video/')) {
    try {
      const frame = await videoThumbnail(file);
      await rateLimitedFetch(`/api/media/${mediaId}/thumbnail`, {
        signal,
        method: 'POST',
        headers: {
          'content-type': 'image/jpeg',
          'x-image-width': String(frame.width),
          'x-image-height': String(frame.height),
        },
        body: frame.blob,
      });
    } catch {
      /* Drive's private generated poster is the fallback for unsupported codecs. */
    }
    return;
  }
  if (!uploadMime(file.name, file.type).startsWith('image/') || file.size > 64 * 1024 ** 2) return;
  try {
    const bitmap = await createImageBitmap(file);
    const sourceWidth = bitmap.width,
      sourceHeight = bitmap.height;
    const ratio = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * ratio);
    canvas.height = Math.round(bitmap.height * ratio);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.75));
    if (blob && blob.size <= 400000)
      await rateLimitedFetch(`/api/media/${mediaId}/thumbnail`, {
        signal,
        method: 'POST',
        headers: {
          'content-type': 'image/jpeg',
          'x-image-width': String(sourceWidth),
          'x-image-height': String(sourceHeight),
        },
        body: blob,
      });
  } catch {
    /* Unsupported decoders leave a truthful original-only gallery card. */
  }
}
