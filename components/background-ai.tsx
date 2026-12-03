'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Pause, Play, ScanFace } from 'lucide-react';
import { api } from '@/lib/uploads/client';
import {
  runBackgroundProcessing,
  UnsupportedPhoto,
  type ClaimedPhoto,
  type ProcessingState,
} from '@/lib/ai/background';
import { Button } from './ui/button';
type Identity = { _id: string; aiProcessingEnabled?: boolean };
type AIContext = {
  state: ProcessingState;
  paused: boolean;
  enabled: boolean;
  configure: (user: Identity) => void;
  pause: (paused: boolean) => void;
  setEnabled: (enabled: boolean) => Promise<void>;
  wake: () => void;
};
const Context = createContext<AIContext | null>(null);
export const useBackgroundAI = () => {
  const context = useContext(Context);
  if (!context) throw Error('Background AI provider missing');
  return context;
};
export function BackgroundAIProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname(),
    [user, setUser] = useState<Identity | null>(null),
    [paused, setPaused] = useState<boolean | null>(null),
    [state, setState] = useState<ProcessingState>({
      phase: 'waiting',
      message: 'Waiting for your cloud…',
      processed: 0,
    });
  const wakeRef = useRef<(() => void) | null>(null),
    processed = useRef(0);
  const configure = useCallback(
    (next: Identity) =>
      setUser((previous) =>
        previous?._id === next._id && previous.aiProcessingEnabled === next.aiProcessingEnabled
          ? previous
          : next,
      ),
    [],
  );
  const wake = useCallback(() => wakeRef.current?.(), []);
  const pause = useCallback(
    (value: boolean) => {
      setPaused(value);
      if (user) localStorage.setItem(`saicloud-ai-paused:${user._id}`, String(value));
    },
    [user],
  );
  const setEnabled = useCallback(async (enabled: boolean) => {
    await api('me', 'PATCH', { aiProcessingEnabled: enabled });
    setUser((previous) => (previous ? { ...previous, aiProcessingEnabled: enabled } : previous));
  }, []);
  const publicPage = pathname === '/' || pathname === '/login';
  const userId = user?._id;
  useEffect(() => {
    if (publicPage) setUser(null);
  }, [publicPage]);
  useEffect(() => {
    processed.current = 0;
    if (!userId) {
      setPaused(null);
      return;
    }
    const key = `saicloud-ai-paused:${userId}`;
    setPaused(localStorage.getItem(key) === 'true');
    const changed = (event: StorageEvent) => {
      if (event.key === key) setPaused(event.newValue === 'true');
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [userId]);
  useEffect(() => {
    if (!user || publicPage || paused === null) return;
    if (paused || user.aiProcessingEnabled === false) {
      setState((s) => ({
        ...s,
        phase: 'paused',
        message: paused
          ? 'Paused on this browser.'
          : 'Automatic processing is disabled in Settings.',
      }));
      return;
    }
    const controller = new AbortController(),
      workerId = crypto.randomUUID();
    let worker: Worker | null = null;
    let battery: { level: number; charging: boolean } | undefined,
      lastCount = 0;
    const navigation = navigator as Navigator & {
      connection?: { saveData?: boolean };
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
      locks?: LockManager;
    };
    void navigation
      .getBattery?.()
      .then((value) => {
        battery = value;
      })
      .catch(() => {});
    const allowed = () =>
      !navigator.onLine
        ? 'Waiting for an internet connection.'
        : navigation.connection?.saveData
          ? 'Paused while data-saving mode is enabled.'
          : battery && !battery.charging && battery.level < 0.2
            ? 'Paused to preserve battery.'
            : typeof Worker === 'undefined' ||
                typeof OffscreenCanvas === 'undefined' ||
                typeof createImageBitmap === 'undefined'
              ? 'This browser does not support background face processing.'
              : null;
    const wait = (ms: number, signal: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const finish = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', abort);
          if (wakeRef.current === finish) wakeRef.current = null;
          resolve();
        };
        const abort = () => {
          clearTimeout(timer);
          if (wakeRef.current === finish) wakeRef.current = null;
          reject(new DOMException('Aborted', 'AbortError'));
        };
        const timer = setTimeout(finish, ms);
        wakeRef.current = finish;
        signal.addEventListener('abort', abort, { once: true });
      });
    const eventWake = () => wake();
    window.addEventListener('saicloud:media-added', eventWake);
    window.addEventListener('online', eventWake);
    const update = async (jobId: string, action: string, faces?: unknown[]) => {
      const result = await api(`jobs/${jobId}`, 'POST', { workerId, action, faces });
      if (action === 'complete') window.dispatchEvent(new Event('saicloud:people-updated'));
      return result;
    };
    const infer = async (photo: ClaimedPhoto, signal: AbortSignal) => {
      if (photo.media.size > 64 * 1024 ** 2)
        throw new UnsupportedPhoto('Photo exceeds the browser decoding limit.');
      const access = await api<{ url: string }>(
          `media/${photo.media._id}/access`,
          'GET',
          undefined,
          signal,
        ),
        response = await fetch(access.url, { signal, redirect: 'error' });
      if (!response.ok) throw Error('Cannot read a pending photo. Processing will retry.');
      const blob = await response.blob();
      signal.throwIfAborted();
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(blob);
      } catch {
        throw new UnsupportedPhoto('This photo format is not supported by this browser.');
      }
      const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height)),
        originalWidth = bitmap.width,
        originalHeight = bitmap.height;
      if (scale < 1) {
        const resized = await createImageBitmap(bitmap, {
          resizeWidth: Math.round(bitmap.width * scale),
          resizeHeight: Math.round(bitmap.height * scale),
        });
        bitmap.close();
        bitmap = resized;
      }
      const scaleX = originalWidth / bitmap.width,
        scaleY = originalHeight / bitmap.height;
      if (signal.aborted) {
        bitmap.close();
        signal.throwIfAborted();
      }
      worker ??= new Worker(new URL('../workers/face-processing.worker.ts', import.meta.url), {
        type: 'module',
      });
      return new Promise<unknown[]>((resolve, reject) => {
        const clean = () => {
          clearTimeout(timeout);
          signal.removeEventListener('abort', abort);
          if (worker) {
            worker.onmessage = null;
            worker.onerror = null;
          }
        };
        const fail = (error: Error) => {
          clean();
          worker?.terminate();
          worker = null;
          reject(error);
        };
        const abort = () => fail(new DOMException('Paused', 'AbortError'));
        const timeout = setTimeout(
          () => fail(Error('Face processing timed out. Retrying later.')),
          90000,
        );
        signal.addEventListener('abort', abort, { once: true });
        worker!.onerror = () => fail(Error('Face processing is unavailable on this device.'));
        worker!.onmessage = (event) => {
          if (event.data.error) {
            fail(Error(event.data.error));
            return;
          }
          clean();
          const faces = event.data.faces as { box: number[]; embedding: number[]; score: number }[];
          resolve(
            faces.map((face) => ({
              ...face,
              box: face.box.map((value, index) => value * (index % 2 ? scaleY : scaleX)),
            })),
          );
        };
        worker!.postMessage({ bitmap }, [bitmap]);
      });
    };
    const run = async () => {
      let more = true;
      while (more && !controller.signal.aborted) {
        try {
          const result = await api<{ more: boolean }>(
            'processing/bootstrap',
            'POST',
            {},
            controller.signal,
          );
          more = result.more;
          if (more) await wait(500, controller.signal);
        } catch {
          break;
        }
      }
      await runBackgroundProcessing(
        {
          claim: () => api('jobs/claim', 'POST', { workerId }, controller.signal),
          infer,
          update,
          wait,
          allowed,
          state: (next) => {
            processed.current += Math.max(0, next.processed - lastCount);
            lastCount = next.processed;
            setState({ ...next, processed: processed.current });
          },
        },
        controller.signal,
      );
    };
    const lead = async () => {
      while (!controller.signal.aborted) {
        if (navigation.locks) {
          await navigation.locks.request(
            `saicloud-ai:${user._id}`,
            { ifAvailable: true },
            async (lock) => {
              if (lock) await run();
              else {
                setState((s) => ({
                  ...s,
                  phase: 'waiting',
                  message: 'Another tab is organising your people albums.',
                }));
                await wait(15000, controller.signal).catch(() => {});
              }
            },
          );
        } else await run();
      }
    };
    void lead().catch(() => {});
    return () => {
      controller.abort();
      worker?.terminate();
      window.removeEventListener('saicloud:media-added', eventWake);
      window.removeEventListener('online', eventWake);
    };
  }, [user, paused, publicPage, wake]);
  return (
    <Context.Provider
      value={{
        state,
        paused: paused === true,
        enabled: user?.aiProcessingEnabled !== false,
        configure,
        pause,
        setEnabled,
        wake,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function BackgroundAIIdentity({ user }: { user: Identity | null }) {
  const { configure } = useBackgroundAI();
  useEffect(() => {
    if (user) configure(user);
  }, [user, configure]);
  return null;
}
export function BackgroundAIStatus() {
  const { state, paused, pause, enabled } = useBackgroundAI();
  return (
    <button
      className="background-ai-status"
      title={`${state.message} ${state.processed} processed this session. Click to ${paused ? 'resume' : 'pause'}.`}
      onClick={() => pause(!paused)}
      disabled={!enabled}
    >
      <ScanFace size={16} />
      <span>
        {paused || !enabled
          ? 'People: paused'
          : state.phase === 'processing'
            ? 'Organising people…'
            : state.phase === 'error'
              ? 'People: retrying'
              : 'People: automatic'}
      </span>
      {paused ? <Play size={13} /> : <Pause size={13} />}
    </button>
  );
}
export function BackgroundAISettings() {
  const { enabled, setEnabled, paused, pause } = useBackgroundAI();
  const [error, setError] = useState('');
  return (
    <section className="panel">
      <h2>Automatic background processing</h2>
      <p>
        While you browse SaiCloud, this device helps organise eligible photos in your trips.
        Processing stays in your browser and results are shared with trip members.
      </p>
      <label className="consent-row">
        Use my signed-in browsers for automatic face processing
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            setError('');
            void setEnabled(e.target.checked).catch((error) => setError(error.message));
          }}
        />
      </label>
      <Button variant="outline" onClick={() => pause(!paused)}>
        {paused ? 'Resume this browser' : 'Pause this browser'}
      </Button>
      {error && <p className="error-text">{error}</p>}
    </section>
  );
}
