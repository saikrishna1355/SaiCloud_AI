export interface ClaimedPhoto {
  job: { _id: string; mediaId: string; tripId: string };
  media: { _id: string; size: number; mime: string };
}
export interface ProcessingState {
  phase: 'waiting' | 'processing' | 'paused' | 'error';
  message: string;
  processed: number;
}
export interface ProcessingDependencies {
  claim: () => Promise<ClaimedPhoto | { job: null }>;
  infer: (photo: ClaimedPhoto, signal: AbortSignal) => Promise<unknown[]>;
  update: (
    jobId: string,
    action: 'heartbeat' | 'complete' | 'fail' | 'release' | 'skip',
    faces?: unknown[],
  ) => Promise<unknown>;
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
  allowed: () => string | null;
  state: (state: ProcessingState) => void;
  heartbeatMs?: number;
}
export class UnsupportedPhoto extends Error {}
export async function runBackgroundProcessing(deps: ProcessingDependencies, signal: AbortSignal) {
  let processed = 0,
    idle = 0,
    failures = 0;
  const report = (phase: ProcessingState['phase'], message: string) =>
    deps.state({ phase, message, processed });
  while (!signal.aborted) {
    const blocked = deps.allowed();
    if (blocked) {
      report('paused', blocked);
      await deps.wait(15000, signal).catch(() => {});
      continue;
    }
    let claimed: ClaimedPhoto | undefined, heartbeat: ReturnType<typeof setInterval> | undefined;
    const operation = new AbortController();
    const cancel = () => operation.abort();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      report('waiting', 'Checking for pending photos…');
      const result = await deps.claim();
      if (!result.job) {
        report('waiting', 'People albums are up to date. Watching for new photos.');
        await deps.wait(Math.min(15000 * 2 ** idle++, 120000), signal);
        continue;
      }
      claimed = result as ClaimedPhoto;
      idle = 0;
      const jobId = claimed.job._id;
      heartbeat = setInterval(() => {
        void deps.update(jobId, 'heartbeat').catch(() => operation.abort());
      }, deps.heartbeatMs || 30000);
      report('processing', 'Organising people in the background…');
      const faces = await deps.infer(claimed, operation.signal);
      operation.signal.throwIfAborted();
      await deps.update(claimed.job._id, 'complete', faces);
      clearInterval(heartbeat);
      heartbeat = undefined;
      claimed = undefined;
      processed++;
      failures = 0;
      report('waiting', 'Photo processed. Checking the next memory…');
      await deps.wait(1000, signal);
    } catch (error) {
      if (claimed)
        await deps
          .update(
            claimed.job._id,
            signal.aborted || operation.signal.aborted
              ? 'release'
              : error instanceof UnsupportedPhoto
                ? 'skip'
                : 'fail',
          )
          .catch(() => {});
      if (signal.aborted) break;
      if (!(error instanceof UnsupportedPhoto)) {
        failures++;
        report(
          'error',
          error instanceof Error ? error.message : 'Background processing will retry shortly.',
        );
        await deps
          .wait(Math.min(30000 * 2 ** Math.min(failures - 1, 3), 300000), signal)
          .catch(() => {});
      }
    } finally {
      clearInterval(heartbeat);
      signal.removeEventListener('abort', cancel);
    }
  }
}
