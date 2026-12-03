'use client';
import { useEffect, useRef, useState } from 'react';
import { UploadCloud, Pause, Play, X, CheckCircle2, FileUp, SkipForward } from 'lucide-react';
import { api, cache, checksums, sendFile, type LocalUpload } from '@/lib/uploads/client';
import { bytes } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import exifr from 'exifr';
import { admitBatch, type Admission } from '@/lib/uploads/batch';
type Row = LocalUpload & { file?: File; error?: string; speed?: number };
export default function Uploads({
  tripId,
  notify,
}: {
  tripId: string;
  notify: (s: string) => void;
}) {
  const [rows, setRows] = useState<Row[]>([]),
    [consent, setConsent] = useState(true),
    [location, setLocation] = useState(false);
  const rowsRef = useRef<Row[]>([]),
    active = useRef(new Map<string, AbortController>()),
    input = useRef<HTMLInputElement>(null),
    processing = useRef(false);
  const consentTouched = useRef(false);
  function update(id: string, patch: Partial<Row>) {
    rowsRef.current = rowsRef.current.map((r) => (r.id === id ? { ...r, ...patch } : r));
    setRows(rowsRef.current);
  }
  function append(row: Row) {
    rowsRef.current = [...rowsRef.current, row];
    setRows(rowsRef.current);
  }
  function persist(row: Row) {
    void cache.uploads
      .put({ ...row, file: undefined } as LocalUpload)
      .catch(() => notify('Local queue recovery could not be saved. Keep this tab open.'));
  }
  useEffect(() => {
    let live = true;
    consentTouched.current = false;
    void api<{ membership: { aiConsent: boolean } }>(`trips/${tripId}`)
      .then((result) => {
        if (live && !consentTouched.current) setConsent(result.membership.aiConsent);
      })
      .catch(() => {});
    void cache.uploads
      .where('tripId')
      .equals(tripId)
      .toArray()
      .then((saved) => {
        if (live) {
          const restored = saved.map((r) => ({
            ...r,
            status: ['complete', 'skipped'].includes(r.status) ? r.status : 'reselect',
          }));
          rowsRef.current = restored;
          setRows(restored);
        }
      });
    const running = active.current;
    return () => {
      live = false;
      for (const c of running.values()) c.abort();
    };
  }, [tripId]);
  async function add(files: FileList | File[] | null) {
    if (!files || processing.current) return;
    processing.current = true;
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
          const sums = await checksums(file);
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
          let mime = file.type;
          if (
            ['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'orf', 'rw2'].includes(
              file.name.split('.').pop()?.toLowerCase() || '',
            )
          )
            mime = 'application/octet-stream';
          if (!mime) {
            const ext = file.name.split('.').pop()?.toLowerCase();
            mime = ['heic', 'heif'].includes(ext || '')
              ? 'image/heic'
              : ['mov'].includes(ext || '')
                ? 'video/quicktime'
                : 'application/octet-stream';
          }
          let metadata: Record<string, unknown> = {};
          try {
            const exif = await exifr.parse(file);
            if (exif) {
              metadata = {
                capturedAt: exif.DateTimeOriginal?.toISOString(),
                width: exif.ExifImageWidth,
                height: exif.ExifImageHeight,
                ...(location ? { latitude: exif.latitude, longitude: exif.longitude } : {}),
              };
            }
          } catch {
            /* EXIF is optional; an unsupported decoder never blocks originals. */
          }
          const server = await api<{ _id: string }>('uploads', 'POST', {
            tripId,
            name: file.name,
            size: file.size,
            mime,
            ...sums,
            aiConsent: consent,
            aiConsentExplicit: consentTouched.current,
            ...metadata,
          });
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
      );
      notify(
        `${summary.queued} queued · ${summary.resumed} resumed · ${summary.skipped} skipped · ${summary.failed} failed`,
      );
    } finally {
      processing.current = false;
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
      void sendFile(row.file, row, controller.signal, (offset) =>
        update(row.id, {
          offset,
          speed: (offset - base) / Math.max((Date.now() - started) / 1000, 1),
        }),
      )
        .then(async () => {
          update(row.id, { status: 'complete', offset: row.size });
          await thumbnail(row.file!, row.id);
        })
        .catch((e) => {
          update(row.id, {
            status: controller.signal.aborted ? 'paused' : 'failed',
            error: controller.signal.aborted ? undefined : e.message,
          });
        })
        .finally(() => {
          active.current.delete(row.id);
          setRows((r) => [...r]);
        });
    }
  }, [rows]); // Queue is bounded to three controllers; each file sends sequential chunks.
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
  return (
    <>
      <div className="section-intro">
        <h2>Room for every moment</h2>
        <p>Your originals go straight through the secure transfer gateway to Google Drive.</p>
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
        <p>Photos, videos & RAW originals · Up to 20 GB per file</p>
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
        <label className="check-label">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => {
              consentTouched.current = true;
              setConsent(e.target.checked);
            }}
          />{' '}
          Automatically group these photos by people.
        </label>
        <p className="muted">
          Use photos you have permission to process. Turn grouping off here or in Settings.
        </p>
        <label className="check-label">
          <input
            type="checkbox"
            checked={location}
            onChange={(e) => setLocation(e.target.checked)}
          />
          Include GPS location metadata in this private trip.
        </label>
      </div>
      {rows.length > 0 && (
        <section className="panel">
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
    </>
  );
}
async function thumbnail(file: File, mediaId: string) {
  if (!file.type.startsWith('image/') || file.size > 64 * 1024 ** 2) return;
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
      await fetch(`/api/media/${mediaId}/thumbnail`, {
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
