import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { type Env } from '../cloudflare-worker/src/index';
import { transferToken } from '../lib/security/transfer';
import { SignJWT } from 'jose';
const secret = 'test-secret-with-at-least-32-characters';
const env: Env = {
  APP_URL: 'https://cloud.test',
  ALLOWED_ORIGIN: 'https://cloud.test',
  TRANSFER_TOKEN_SECRET: secret,
  GATEWAY_INTERNAL_SECRET: 'internal',
  RATE_LIMITER: { limit: async () => ({ success: true }) },
};
test('gateway identifies mismatched, expired and missing transfer keys without exposing tokens', async () => {
  const wrong = await transferToken(
    { sub: 'u', tripId: 't', fileId: 'f', operation: 'status' },
    'a-different-signing-secret-at-least-32-chars',
  );
  const invalid = await worker.fetch(
    new Request('https://upload.test/status', {
      method: 'POST',
      headers: { Authorization: `Bearer ${wrong}` },
    }),
    env,
  );
  assert.equal(invalid.status, 403);
  assert.equal(invalid.headers.get('X-SaiCloud-Error'), 'TRANSFER_TOKEN_INVALID');
  assert(!(await invalid.text()).includes(wrong));
  const expired = await new SignJWT({ sub: 'u', tripId: 't', fileId: 'f', operation: 'status' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('saicloud')
    .setAudience('transfer')
    .setIssuedAt()
    .setExpirationTime(0)
    .sign(new TextEncoder().encode(secret));
  const result = await worker.fetch(
    new Request('https://upload.test/status', {
      method: 'POST',
      headers: { Authorization: `Bearer ${expired}` },
    }),
    env,
  );
  assert.equal(result.headers.get('X-SaiCloud-Error'), 'TRANSFER_TOKEN_EXPIRED');
  const missing = await worker.fetch(
    new Request('https://upload.test/status', { method: 'POST' }),
    { ...env, TRANSFER_TOKEN_SECRET: '' },
  );
  assert.equal(missing.status, 503);
  assert.equal(missing.headers.get('X-SaiCloud-Error'), 'TRANSFER_SECRET_MISSING');
});
test('upstream exceptions are distinct from invalid transfer tokens', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw Error('private upstream detail');
  };
  try {
    const token = await transferToken(
      { sub: 'u', tripId: 't', fileId: 'f', operation: 'status' },
      secret,
    );
    const result = await worker.fetch(
      new Request('https://upload.test/status', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
      env,
    );
    assert.equal(result.status, 502);
    assert.equal(result.headers.get('X-SaiCloud-Error'), 'GATEWAY_AUTH_FETCH_FAILED_REQUEST_ERROR');
    assert(!(await result.text()).includes('private upstream detail'));
  } finally {
    globalThis.fetch = original;
  }
});
test('gateway forwards an aligned fragmented upload with an exact streaming length', async () => {
  const original = globalThis.fetch;
  const previous = (globalThis as unknown as { FixedLengthStream?: unknown }).FixedLengthStream;
  class FixedLength {
    readable: ReadableStream;
    writable: WritableStream;
    constructor(length: number) {
      let count = 0;
      const transform = new TransformStream({
        transform(chunk, controller) {
          count += chunk.byteLength;
          if (count > length) throw Error('Too long');
          controller.enqueue(chunk);
        },
        flush() {
          if (count !== length) throw Error('Too short');
        },
      });
      this.readable = transform.readable;
      this.writable = transform.writable;
    }
  }
  Object.assign(globalThis, { FixedLengthStream: FixedLength });
  let calls = 0;
  globalThis.fetch = async (_input, init) => {
    if (++calls === 1)
      return Response.json({
        upstream: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=abc',
        size: 262144,
        mime: 'image/jpeg',
      });
    assert.equal(new Headers(init?.headers).get('content-length'), '262144');
    assert.equal((await new Response(init!.body).arrayBuffer()).byteLength, 262144);
    return new Response(null, { status: 200 });
  };
  try {
    const token = await transferToken(
      { sub: 'u', tripId: 't', fileId: 'f', operation: 'upload' },
      secret,
    );
    const payload = new Uint8Array(262144);
    payload.set([255, 216, 255]);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(payload.subarray(0, 2));
        c.enqueue(payload.subarray(2, 16));
        c.enqueue(payload.subarray(16));
        c.close();
      },
    });
    const result = await worker.fetch(
      new Request('https://upload.test/upload', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Range': 'bytes 0-262143/262144' },
        body: stream,
        duplex: 'half',
      } as RequestInit),
      env,
    );
    assert.equal(result.status, 200);
  } finally {
    globalThis.fetch = original;
    Object.assign(globalThis, { FixedLengthStream: previous });
  }
});
test('gateway rejects a forged upstream host and enforces its native limiter', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({ upstream: 'https://169.254.169.254/latest/meta-data', mime: 'image/jpeg' });
  try {
    const token = await transferToken(
      { sub: 'u', tripId: 't', fileId: 'f', operation: 'original' },
      secret,
    );
    const req = new Request(`https://upload.test/media?token=${token}`);
    assert.equal((await worker.fetch(req, env)).status, 502);
    const limited = await worker.fetch(req, {
      ...env,
      RATE_LIMITER: { limit: async () => ({ success: false }) },
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('Retry-After'), '60');
    assert(limited.headers.get('Access-Control-Expose-Headers')?.includes('Retry-After'));
    globalThis.fetch = async () =>
      new Response('', { status: 429, headers: { 'Retry-After': '17' } });
    const upstreamLimited = await worker.fetch(req, env);
    assert.equal(upstreamLimited.status, 429);
    assert.equal(upstreamLimited.headers.get('Retry-After'), '17');
  } finally {
    globalThis.fetch = original;
  }
});
test('gateway rejects bad origin, missing auth and operation escalation', async () => {
  const bad = await worker.fetch(
    new Request('https://upload.test/media', { headers: { origin: 'https://evil.test' } }),
    env,
  );
  assert.equal(bad.status, 403);
  assert.equal((await worker.fetch(new Request('https://upload.test/media'), env)).status, 403);
  const token = await transferToken(
    { sub: 'u', tripId: 't', fileId: 'f', operation: 'thumbnail' },
    secret,
  );
  assert.equal(
    (
      await worker.fetch(
        new Request('https://upload.test/upload', {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}` },
        }),
        env,
      )
    ).status,
    403,
  );
});
test('gateway preflight allows only the configured origin', async () => {
  const r = await worker.fetch(
    new Request('https://upload.test/upload', {
      method: 'OPTIONS',
      headers: { origin: 'https://cloud.test' },
    }),
    env,
  );
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://cloud.test');
});
test('gateway streams private Range responses without exposing owner credentials', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    if (calls === 1)
      return Response.json({
        upstream: 'https://www.googleapis.com/drive/v3/files/private-id?alt=media',
        accessToken: 'owner-secret',
        mime: 'video/mp4',
        name: 'trip.mp4',
      });
    assert.equal(new Headers(init?.headers).get('range'), 'bytes=10-19');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer owner-secret');
    return new Response(new Uint8Array(10), {
      status: 206,
      headers: { 'Content-Range': 'bytes 10-19/100', 'Content-Length': '10' },
    });
  };
  try {
    const token = await transferToken(
      { sub: 'u', tripId: 't', fileId: 'f', operation: 'original' },
      secret,
    );
    const result = await worker.fetch(
      new Request(`https://upload.test/media?token=${token}`, {
        headers: { Range: 'bytes=10-19' },
      }),
      env,
    );
    assert.equal(result.status, 206);
    assert.equal(result.headers.get('content-range'), 'bytes 10-19/100');
    assert(!JSON.stringify([...result.headers]).includes('owner-secret'));
    assert.equal((await result.arrayBuffer()).byteLength, 10);
  } finally {
    globalThis.fetch = original;
  }
});
test('gateway converts provider 308 to browser-safe 202 and rejects unaligned chunks', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return calls === 1
      ? Response.json({
          upstream: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=abc',
          size: 524288,
          mime: 'image/jpeg',
        })
      : new Response(null, { status: 308, headers: { range: 'bytes=0-262143' } });
  };
  try {
    const token = await transferToken(
      { sub: 'u', tripId: 't', fileId: 'f', operation: 'status' },
      secret,
    );
    const r = await worker.fetch(
      new Request('https://upload.test/status', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
      env,
    );
    assert.equal(r.status, 202);
    assert.equal(r.headers.get('range'), 'bytes=0-262143');
    calls = 0;
    const upload = await transferToken(
      { sub: 'u', tripId: 't', fileId: 'f', operation: 'upload' },
      secret,
    );
    const bad = await worker.fetch(
      new Request('https://upload.test/upload', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${upload}`, 'Content-Range': 'bytes 1-10/524288' },
        body: new Uint8Array(10),
      }),
      env,
    );
    assert.equal(bad.status, 400);
  } finally {
    globalThis.fetch = original;
  }
});
test('gateway rejects authorization redirects without forwarding credentials', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_url, init) => {
    calls++;
    assert.equal(init?.redirect, 'manual');
    return new Response(null, {
      status: 307,
      headers: { Location: 'https://untrusted.example/?private=token' },
    });
  };
  try {
    const token = await transferToken(
      { sub: 'u', tripId: 't', fileId: 'f', operation: 'status' },
      secret,
    );
    const result = await worker.fetch(
      new Request('https://upload.test/status', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }),
      env,
    );
    assert.equal(result.status, 502);
    assert.equal(result.headers.get('X-SaiCloud-Error'), 'GATEWAY_AUTH_REDIRECT');
    assert.equal(result.headers.get('location'), null);
    assert(!(await result.text()).includes('private=token'));
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});
