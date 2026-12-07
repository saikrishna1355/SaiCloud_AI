import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rateLimitedFetch, retryDelay, waitForRetry } from '../lib/uploads/rate-retry';

test('100-file batch survives periodic throttles without dropping a file or changing its body', async () => {
  const received: number[] = [],
    delayed: number[] = [];
  for (let file = 0; file < 100; file++) {
    let attempts = 0;
    const response = await rateLimitedFetch(
      '/api/uploads',
      { method: 'POST', body: String(file) },
      async (_url, init) => {
        if (file % 10 === 0 && attempts++ === 0)
          return new Response('limited', { status: 429, headers: { 'Retry-After': '12' } });
        received.push(Number(init?.body));
        return new Response('{}');
      },
      async (ms) => {
        delayed.push(ms);
      },
    );
    assert.equal(response.status, 200);
  }
  assert.deepEqual(
    received,
    Array.from({ length: 100 }, (_, i) => i),
  );
  assert.deepEqual(delayed, Array(10).fill(12000));
});
test('rate retries are bounded and do not replay other failures or network errors', async () => {
  let calls = 0;
  const response = await rateLimitedFetch(
    '/api/uploads',
    {},
    async () => {
      calls++;
      return new Response('', { status: 429 });
    },
    async () => {},
  );
  assert.equal(calls, 5);
  assert.equal(response.status, 429);
  calls = 0;
  await rateLimitedFetch('/api/uploads', {}, async () => {
    calls++;
    return new Response('', { status: 500 });
  });
  assert.equal(calls, 1);
  await assert.rejects(
    rateLimitedFetch('/api/uploads', {}, async () => {
      throw Error('offline');
    }),
    /offline/,
  );
});
test('retry timing handles seconds, dates and invalid headers; pause aborts waiting', async () => {
  assert.equal(retryDelay('4'), 4000);
  assert.equal(retryDelay(new Date(15000).toUTCString(), 10000), 5000);
  assert.equal(retryDelay('broken'), 60000);
  assert.equal(retryDelay(null), 60000);
  const controller = new AbortController();
  const waiting = waitForRetry(60000, controller.signal);
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
});
