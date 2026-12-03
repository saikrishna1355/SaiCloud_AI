'use client';
import { useEffect, useRef, useState } from 'react';
import { ScanFace, Play, Pause, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/uploads/client';
import { Button } from '@/components/ui/button';
type Claimed = {
  job: { _id: string; mediaId: string; tripId: string } | null;
  media?: { _id: string; size: number; mime: string };
};
export default function AIProcessor({ notify }: { notify: (s: string) => void }) {
  const [running, setRunning] = useState(false),
    [count, setCount] = useState(0),
    [status, setStatus] = useState('Ready when you are'),
    [consent, setConsent] = useState(false);
  const stop = useRef(true);
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );
  async function start() {
    if (!consent) return;
    stop.current = false;
    setRunning(true);
    const workerId = crypto.randomUUID();
    let worker: Worker | undefined;
    try {
      worker = new Worker(new URL('../workers/face-processing.worker.ts', import.meta.url), {
        type: 'module',
      });
      while (!stop.current) {
        setStatus('Looking for a pending photo…');
        const result = await api<Claimed>('jobs/claim', 'POST', { workerId });
        if (!result.job) {
          setStatus('No eligible pending photos. Your trip consent must be enabled.');
          break;
        }
        const job = result.job;
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        try {
          if (!result.media || result.media.size > 64 * 1024 ** 2)
            throw Error('Photo exceeds safe browser decoding limit');
          heartbeat = setInterval(() => {
            void api(`jobs/${job._id}`, 'POST', { workerId, action: 'heartbeat' }).catch(() => {
              stop.current = true;
            });
          }, 30000);
          setStatus('Processing locally on this device…');
          const access = await api<{ url: string }>(`media/${job.mediaId}/access`);
          const response = await fetch(access.url);
          if (!response.ok) throw Error('Cannot read source');
          const bitmap = await createImageBitmap(await response.blob());
          const faces = await new Promise<unknown[]>((resolve, reject) => {
            const timeout = setTimeout(() => reject(Error('Inference timed out')), 90000);
            worker!.onmessage = (e) => {
              clearTimeout(timeout);
              if (e.data.error) reject(Error(e.data.error));
              else resolve(e.data.faces);
            };
            worker!.onerror = () => {
              clearTimeout(timeout);
              reject(Error('Face worker unavailable'));
            };
            worker!.postMessage({ bitmap }, [bitmap]);
          });
          await api(`jobs/${job._id}`, 'POST', { workerId, action: 'complete', faces });
          setCount((n) => n + 1);
        } catch (e) {
          await api(`jobs/${job._id}`, 'POST', { workerId, action: 'fail' }).catch(() => {});
          throw e;
        } finally {
          clearInterval(heartbeat);
        }
      }
    } catch (e) {
      setStatus((e as Error).message);
      notify((e as Error).message);
    } finally {
      worker?.terminate();
      setRunning(false);
      stop.current = true;
    }
  }
  return (
    <section className="panel ai-panel">
      <div className="feature-icon">
        <ScanFace size={30} />
      </div>
      <h2>A little help finding your people</h2>
      <p>
        Your browser detects faces and saves trip-specific groups. Originals and embeddings never go
        to a paid AI service.
      </p>
      <div className="notice">
        <ShieldCheck size={20} />
        <span>
          Only consented photos in your trips are eligible. Keep this tab open. Processing uses
          device battery; connect to power if possible.
        </span>
      </div>
      <label className="check-label">
        <input
          type="checkbox"
          disabled={running}
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />{' '}
        I choose to use this device for shared photo processing.
      </label>
      <div className="toolbar-actions">
        <Button disabled={!consent || running} onClick={() => void start()}>
          <Play size={16} />
          Start processing
        </Button>
        <Button
          disabled={!running}
          variant="outline"
          onClick={() => {
            stop.current = true;
            setStatus('Finishing current photo, then pausing…');
          }}
        >
          <Pause size={16} />
          Pause
        </Button>
      </div>
      <div className="processing-status">
        {running && <span className="pulse" />}
        {status}
        <span>{count} processed this session</span>
      </div>
    </section>
  );
}
