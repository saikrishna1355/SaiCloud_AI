import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checksums, cache, sendFile, type LocalUpload } from '../lib/uploads/client';
import {
  backgroundChecksums,
  backgroundSendFile,
  stopUploadWorker,
} from '../lib/uploads/background';
import { UploadSlots } from '../lib/uploads/slots';
import { admitBatch } from '../lib/uploads/batch';

test('worker checksum mode hashes multiple slices without relying on hidden-tab timers', async () => {
  const bytes = Buffer.alloc(5 * 1024 * 1024 + 23, 7);
  const result = await checksums(new File([bytes], 'photo.jpg'), undefined, false);
  assert.equal(result.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(result.md5, createHash('md5').update(bytes).digest('hex'));
});
test('leaving the signed-in app cancels admission without hashing or reserving the remaining files', async () => {
  const controller = new AbortController(),
    checked: number[] = [];
  await assert.rejects(
    admitBatch(
      [1, 2, 3],
      async (file) => {
        checked.push(file);
        controller.abort();
        controller.signal.throwIfAborted();
        return 'queued';
      },
      () => assert.fail('Cancelled files must not become failures'),
      controller.signal,
    ),
    { name: 'AbortError' },
  );
  assert.deepEqual(checked, [1]);
});
test('a shared worker retains tasks, reports progress, cancels transfers and stops on logout', async () => {
  const previous = globalThis.Worker;
  const messages: { id: string; action: string }[] = [];
  const instances: FakeWorker[] = [];
  let created = 0,
    terminated = false;
  class FakeWorker {
    onmessage?: (event: { data: unknown }) => void;
    onerror?: () => void;
    constructor() {
      instances.push(this);
      created++;
    }
    postMessage(message: { id: string; action: string }) {
      messages.push(message);
    }
    terminate() {
      terminated = true;
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: FakeWorker });
  try {
    const file = new File(['hello'], 'photo.jpg');
    const hash = backgroundChecksums(file);
    instances[0].onmessage?.({
      data: { id: messages[0].id, type: 'done', result: { sha256: 'sha', md5: 'md5' } },
    });
    assert.equal((await hash).sha256, 'sha');
    const controller = new AbortController();
    const offsets: number[] = [];
    const transfer = backgroundSendFile(
      file,
      { id: 'record' } as LocalUpload,
      controller.signal,
      (offset) => offsets.push(offset),
    );
    instances[0].onmessage?.({ data: { id: messages[1].id, type: 'progress', offset: 4 } });
    assert.deepEqual(offsets, [4]);
    assert.equal(created, 1);
    controller.abort();
    await assert.rejects(transfer, { name: 'AbortError' });
    assert.equal(messages.at(-1)?.action, 'abort');
    const pending = backgroundChecksums(file);
    stopUploadWorker();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(terminated, true);
  } finally {
    stopUploadWorker();
    if (previous === undefined) Reflect.deleteProperty(globalThis, 'Worker');
    else Object.defineProperty(globalThis, 'Worker', { configurable: true, value: previous });
  }
});

test('returning from suspension renews an expired transfer token before retrying status', async () => {
  const request = globalThis.fetch,
    update = cache.uploads.update;
  let issued = 0,
    statuses = 0,
    completed = false;
  cache.uploads.update = (async () => 1) as unknown as typeof update;
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/access')) {
      issued++;
      return Response.json({
        statusUrl: 'https://transfer.test/status',
        uploadUrl: 'https://transfer.test/upload',
        statusToken: `status-${issued}`,
        token: `upload-${issued}`,
      });
    }
    if (String(url).endsWith('/status')) {
      statuses++;
      assert.equal(new Headers(options?.headers).get('Authorization'), `Bearer status-${statuses}`);
      return statuses === 1
        ? new Response('', {
            status: 403,
            headers: { 'X-SaiCloud-Error': 'TRANSFER_TOKEN_EXPIRED' },
          })
        : new Response('', { status: 202 });
    }
    if (String(url).endsWith('/complete')) {
      completed = true;
      return Response.json({});
    }
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer upload-2');
    return new Response('', { status: 200 });
  };
  try {
    await sendFile(
      new File(['video'], 'clip.mp4'),
      { id: 'upload', mime: 'video/mp4' } as LocalUpload,
      new AbortController().signal,
      () => {},
    );
    assert.equal(issued, 2);
    assert.equal(completed, true);
  } finally {
    globalThis.fetch = request;
    cache.uploads.update = update;
  }
});
test('all trips share three transfer slots and queued cancellation never starts a fourth transfer', async () => {
  const slots = new UploadSlots(3),
    controller = new AbortController();
  const releases = await Promise.all(
    [1, 2, 3].map(() => slots.acquire(new AbortController().signal)),
  );
  let started = false;
  const cancelled = slots.acquire(controller.signal);
  const next = slots.acquire(new AbortController().signal).then((release) => {
    started = true;
    return release;
  });
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(started, false);
  releases[0]();
  const releaseNext = await next;
  assert.equal(started, true);
  releaseNext();
  releases.forEach((release) => release());
});
