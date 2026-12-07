'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/uploads/client';
import { Button } from '@/components/ui/button';
import SelfieCapture from './selfie-capture';
export function SelfieSearch({ tripId, notify }: { tripId: string; notify: (s: string) => void }) {
  const input = useRef<HTMLInputElement>(null),
    [busy, setBusy] = useState(false),
    [camera, setCamera] = useState(false),
    router = useRouter();
  async function search(file: Blob) {
    setCamera(false);
    if (!file) return;
    if (file.size > 20 * 1024 ** 2) {
      notify('Choose a selfie smaller than 20 MB.');
      return;
    }
    setBusy(true);
    let worker: Worker | undefined;
    try {
      const bitmap = await createImageBitmap(file);
      worker = new Worker(new URL('../workers/face-processing.worker.ts', import.meta.url), {
        type: 'module',
      });
      const faces = await new Promise<{ embedding: number[] }[]>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Inference timed out')), 90000);
        worker!.onmessage = (e) => {
          clearTimeout(timer);
          if (e.data.error) reject(Error(e.data.error));
          else resolve(e.data.faces);
        };
        worker!.onerror = () => {
          clearTimeout(timer);
          reject(Error('Face processing is unavailable on this device'));
        };
        worker!.postMessage({ bitmap }, [bitmap]);
      });
      if (faces.length !== 1) throw Error('Choose a selfie showing exactly one clear face.');
      const result = await api<{ personId: string | null }>(
        `trips/${tripId}/selfie-search`,
        'POST',
        { consent: true, embedding: faces[0].embedding },
      );
      if (result.personId) router.push(`/trips/${tripId}/people/${result.personId}`);
      else notify('No confident match yet. Process more trip photos or try another selfie.');
    } catch (e) {
      notify((e as Error).message);
    } finally {
      worker?.terminate();
      setBusy(false);
    }
  }
  return (
    <>
      <Button variant="outline" disabled={busy} onClick={() => setCamera(true)}>
        {busy ? 'Finding your photos…' : 'Find my photos'}
      </Button>
      {camera && (
        <SelfieCapture
          close={() => setCamera(false)}
          capture={(photo) => void search(photo)}
          choose={() => {
            setCamera(false);
            input.current?.click();
          }}
        />
      )}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void search(file);
        }}
      />
    </>
  );
}
export function FaceCorrections({
  tripId,
  personId,
  notify,
}: {
  tripId: string;
  personId: string;
  notify: (s: string) => void;
}) {
  const router = useRouter();
  const [faces, setFaces] = useState<{ _id: string; mediaId: string; score: number }[]>([]),
    [people, setPeople] = useState<{ _id: string; name: string }[]>([]),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [target, setTarget] = useState(''),
    [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    void api<{ faces: typeof faces }>(`trips/${tripId}/faces?personId=${personId}`)
      .then((r) => setFaces(r.faces))
      .catch((e) => notify(e.message));
    void api<{ people: typeof people }>(`trips/${tripId}/people`)
      .then((r) => setPeople(r.people))
      .catch((e) => notify(e.message));
  }, [tripId, personId, open, notify]);
  async function action(action: string) {
    if (!confirm('Apply this face grouping correction?')) return;
    try {
      await api(`trips/${tripId}/people/${personId}/correct`, 'POST', {
        action,
        targetId: target || undefined,
        faceIds: [...selected],
      });
      notify('Grouping corrected.');
      setOpen(false);
      setSelected(new Set());
      window.dispatchEvent(new Event('saicloud:people-updated'));
      if (action === 'merge' && target) router.replace(`/trips/${tripId}/people/${target}`);
    } catch (e) {
      notify((e as Error).message);
    }
  }
  return (
    <section className="panel">
      <Button variant="ghost" onClick={() => setOpen(!open)}>
        {open ? 'Close corrections' : 'Correct face matches'}
      </Button>
      {open && (
        <>
          <p>
            Select individual detections to split into a new person or remove an incorrect match.
            Removing a match deletes that detection’s embedding.
          </p>
          <div className="face-correction-list">
            {faces.map((f) => (
              <label className="check-label" key={f._id}>
                <input
                  type="checkbox"
                  checked={selected.has(f._id)}
                  onChange={() =>
                    setSelected((s) => {
                      const n = new Set(s);
                      if (n.has(f._id)) n.delete(f._id);
                      else n.add(f._id);
                      return n;
                    })
                  }
                />
                <span>
                  Photo {f.mediaId.slice(0, 8)} · confidence {Math.round(f.score * 100)}%
                </span>
              </label>
            ))}
          </div>
          <div className="toolbar-actions">
            <Button
              variant="outline"
              disabled={!selected.size}
              onClick={() => void action('split')}
            >
              Split selected faces
            </Button>
            <Button
              variant="outline"
              disabled={!selected.size}
              onClick={() => void action('remove')}
            >
              Remove matches
            </Button>
            <select
              aria-label="Merge into person"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">Merge into…</option>
              {people
                .filter((p) => p._id !== personId)
                .map((p) => (
                  <option value={p._id} key={p._id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <Button disabled={!target} onClick={() => void action('merge')}>
              Merge people
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
