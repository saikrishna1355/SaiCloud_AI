import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewSigner } from '../lib/security/preview';
import { verifyTransfer } from '../lib/security/transfer';

test('batched previews remain short-lived, user/trip scoped and use the smallest available source', async () => {
  const oldSecret = process.env.TRANSFER_TOKEN_SECRET,
    oldUrl = process.env.CLOUDFLARE_WORKER_URL;
  process.env.TRANSFER_TOKEN_SECRET = 'test-preview-secret-32-characters-long';
  process.env.CLOUDFLARE_WORKER_URL = 'https://transfer.example';
  try {
    const sign = previewSigner('member-a');
    const media = { _id: 'photo', tripId: 'trip', thumbnailId: 'thumb' };
    const url = await sign(media);
    assert.equal(await sign(media), url);
    const token = new URL(url).searchParams.get('token')!;
    const claims = await verifyTransfer(token, process.env.TRANSFER_TOKEN_SECRET);
    assert.equal(claims.sub, 'member-a');
    assert.equal(claims.tripId, 'trip');
    assert.equal(claims.fileId, 'photo');
    assert.equal(claims.operation, 'thumbnail');
    const raw = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    assert.equal(raw.exp - raw.iat, 300);
    const original = await sign({ _id: 'other', tripId: 'trip' });
    assert.equal(
      (
        await verifyTransfer(
          new URL(original).searchParams.get('token')!,
          process.env.TRANSFER_TOKEN_SECRET,
        )
      ).operation,
      'original',
    );
    const other = await previewSigner('member-b')(media);
    assert.equal(
      (
        await verifyTransfer(
          new URL(other).searchParams.get('token')!,
          process.env.TRANSFER_TOKEN_SECRET,
        )
      ).sub,
      'member-b',
    );
  } finally {
    if (oldSecret === undefined) delete process.env.TRANSFER_TOKEN_SECRET;
    else process.env.TRANSFER_TOKEN_SECRET = oldSecret;
    if (oldUrl === undefined) delete process.env.CLOUDFLARE_WORKER_URL;
    else process.env.CLOUDFLARE_WORKER_URL = oldUrl;
  }
});
