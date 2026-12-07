export function retryDelay(value: string | null, now = Date.now()) {
  const seconds = value && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
  const delay = Number.isFinite(seconds) ? seconds * 1000 : value ? Date.parse(value) - now : 60000;
  return Math.min(120000, Math.max(1000, Number.isFinite(delay) ? delay : 60000));
}
export function waitForRetry(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const finish = () => {
      signal?.removeEventListener('abort', abort);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', abort, { once: true });
  });
}
// Only explicit throttles are safe to replay; a lost response could follow a committed write.
export async function rateLimitedFetch(
  url: string,
  init: RequestInit = {},
  request: typeof fetch = fetch,
  wait: typeof waitForRetry = waitForRetry,
) {
  for (let attempt = 0; ; attempt++) {
    init.signal?.throwIfAborted();
    const response = await request(url, init);
    if (response.status !== 429 || attempt >= 4) return response;
    const delay = retryDelay(response.headers.get('retry-after'));
    if (typeof window !== 'undefined')
      window.dispatchEvent(
        new CustomEvent('saicloud:rate-wait', { detail: { until: Date.now() + delay } }),
      );
    else if (typeof self !== 'undefined' && 'postMessage' in self)
      self.postMessage({ type: 'rate-wait', until: Date.now() + delay });
    await response.body?.cancel();
    await wait(delay, init.signal);
  }
}
