import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundedBody } from '../lib/security/body';
test('bounded metadata reads reject oversized streams without trusting Content-Length', async () => {
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array(5));
      c.enqueue(new Uint8Array(6));
      c.close();
    },
  });
  await assert.rejects(
    () =>
      boundedBody(
        new Request('https://cloud.test', {
          method: 'POST',
          body: stream,
          duplex: 'half',
        } as RequestInit),
        10,
      ),
    /Request too large/,
  );
  const bytes = await boundedBody(
    new Request('https://cloud.test', { method: 'POST', body: 'hello' }),
    10,
  );
  assert.equal(new TextDecoder().decode(bytes), 'hello');
});
