'use client';
import { useEffect, useRef, useState } from 'react';
import { UploadCloud, Pause, Play, X, CheckCircle2, FileUp } from 'lucide-react';
import { api, cache, checksums, sendFile, type LocalUpload } from '@/lib/uploads/client';
import { bytes } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import exifr from 'exifr';
type Row = LocalUpload & { file?: File; error?: string; speed?: number };
export default function Uploads({
  tripId,
  notify,
}: {
  tripId: string;
  notify: (s: string) => void;
}) {
  const [rows, setRows] = useState<Row[]>([]),
    [consent, setConsent] = useState(false),
    [location, setLocation] = useState(false);
  const rowsRef = useRef<Row[]>([]),
    active = useRef(new Map<string, AbortController>()),
    input = useRef<HTMLInputElement>(null),
    processing = useRef(false);
  function update(id: string, patch: Partial<Row>) {
    setRows((prev) => {
      const next = prev.map((r) => (r.id === id ? { ...r, ...patch } : r));
      rowsRef.current = next;
      return next;
    });
  }
  useEffect(() => {
    let live = true;
    void cache.uploads
      .where('tripId')
      .equals(tripId)
      .toArray()
      .then((saved) => {
        if (live) {
          const restored = saved.map((r) => ({
            ...r,
            status: r.status === 'complete' ? 'complete' : 'reselect',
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
      for (const file of Array.from(files)) {
        notify(`Checking ${file.name}…`);
        const sums = await checksums(file);
        const existing = rowsRef.current.find(
          (r) => r.sha256 === sums.sha256 && r.size === file.size && r.status !== 'complete',
        );
        if (existing) {
          update(existing.id, { file, status: 'queued', error: undefined });
          continue;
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
        await cache.uploads.put({ ...row, file: undefined } as LocalUpload);
        rowsRef.current = [...rowsRef.current, row];
        setRows(rowsRef.current);
      }
      notify('Files added to your upload queue.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to add files');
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
      await api(`uploads/${row.id}`, 'DELETE');
      await cache.uploads.delete(row.id);
      rowsRef.current = rowsRef.current.filter((r) => r.id !== row.id);
      setRows(rowsRef.current);
    } catch (e) {
      notify((e as Error).message);
    }
  }
  const total = rows.reduce((a, r) => a + r.size, 0),
    done = rows.reduce((a, r) => a + r.offset, 0),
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
        <input ref={input} type="file" multiple hidden onChange={(e) => void add(e.target.files)} />
        <label className="check-label">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />{' '}
          I have permission from the people pictured to enable face processing.
        </label>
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
              {total ? Math.round((done / total) * 100) : 0}% · {bytes(done)} / {bytes(total)}
            </span>
          </div>
          <progress max={total || 1} value={done} />
          <p className="muted">
            {bytes(speed)}/s ·{' '}
            {speed
              ? `${Math.ceil((total - done) / speed / 60)} min remaining`
              : 'Ready when you are'}{' '}
            · {rows.filter((r) => r.status === 'complete').length} complete ·{' '}
            {rows.filter((r) => r.status === 'failed').length} failed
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
                <progress max={row.size} value={row.offset} />
                {row.error && <div className="error-text">{row.error}</div>}
              </div>
              {row.status === 'complete' ? (
                <CheckCircle2 className="green" />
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
                          ? update(row.id, { status: 'queued', error: undefined })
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
        headers: { 'content-type': 'image/jpeg' },
        body: blob,
      });
  } catch {
    /* Unsupported decoders leave a truthful original-only gallery card. */
  }
}
