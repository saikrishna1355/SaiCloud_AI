import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acknowledgedOffset } from '../lib/uploads/protocol';

test('browser upload acknowledgements use non-redirect status and confirmed bytes', () => {
  assert.equal(acknowledgedOffset(new Response(null, { status: 202 }), 524288), 0);
  assert.equal(
    acknowledgedOffset(
      new Response(null, { status: 202, headers: { Range: 'bytes=0-262143' } }),
      524288,
    ),
    262144,
  );
  assert.equal(acknowledgedOffset(new Response(null, { status: 200 }), 524288), 524288);
  assert.throws(
    () =>
      acknowledgedOffset(
        new Response(null, { status: 202, headers: { Range: 'bytes=0-999999' } }),
        524288,
      ),
    /Invalid confirmed/,
  );
  assert.throws(
    () =>
      acknowledgedOffset(
        new Response(null, { status: 202, headers: { Range: 'bytes=8-12' } }),
        524288,
      ),
    /Invalid provider range/,
  );
  assert.throws(
    () => acknowledgedOffset({ status: 0, headers: new Headers() }, 524288),
    /Transfer failed/,
  );
});
