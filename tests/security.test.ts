import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import { encrypt, decrypt } from '../lib/security/crypto';
import { transferToken, verifyTransfer } from '../lib/security/transfer';
import {
  allowedFile,
  validSignature,
  uploadSchema,
  confirmedOffset,
} from '../lib/uploads/validation';
import { safeSession } from '../lib/storage/drive';
import { cosine, nearest } from '../lib/ai/matching';
const secret = 'test-secret-with-at-least-32-characters';
test('encrypted credentials round trip and reject tampering', () => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');
  const value = encrypt('private-refresh-token');
  assert(!value.includes('private-refresh'));
  assert.equal(decrypt(value), 'private-refresh-token');
  const b = Buffer.from(value, 'base64url');
  b[15] ^= 1;
  assert.throws(() => decrypt(b.toString('base64url')));
});
test('transfer tokens bind subject, trip, file and operation', async () => {
  const token = await transferToken(
    { sub: 'u1', tripId: 't1', fileId: 'f1', operation: 'original' },
    secret,
  );
  assert.equal((await verifyTransfer(token, secret)).tripId, 't1');
  await assert.rejects(() => verifyTransfer(token, 'wrong-secret'));
});
test('expired and wrong-audience transfer tokens are rejected', async () => {
  for (const audience of ['transfer', 'different']) {
    const token = await new SignJWT({ sub: 'u', tripId: 't', fileId: 'f', operation: 'original' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('saicloud')
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(audience === 'transfer' ? 0 : '5m')
      .sign(new TextEncoder().encode(secret));
    await assert.rejects(() => verifyTransfer(token, secret));
  }
});
test('session URL validation blocks SSRF and deceptive Google hosts', () => {
  for (const url of [
    'http://www.googleapis.com/upload/drive/v3/files?upload_id=x',
    'https://www.googleapis.com.evil.test/upload/drive/v3/files?upload_id=x',
    'https://127.0.0.1/',
    'https://www.googleapis.com/drive/v3/files?upload_id=x',
  ])
    assert.throws(() => safeSession(url));
  assert.match(
    safeSession('https://www.googleapis.com/upload/drive/v3/files?upload_id=abc'),
    /upload_id=abc/,
  );
});
test('extension and binary signatures reject disguised executable files', () => {
  assert(allowedFile('photo.JPG', 'image/jpeg'));
  assert(!allowedFile('payload.html', 'image/jpeg'));
  assert(!allowedFile('a.svg', 'image/svg+xml'));
  assert(validSignature(new Uint8Array([255, 216, 255, 0]), 'image/jpeg'));
  assert(!validSignature(new TextEncoder().encode('<script>bad</script>'), 'image/jpeg'));
});
test('upload metadata enforces checksums, size and filename sanitisation', () => {
  const valid = {
    tripId: crypto.randomUUID(),
    name: '../../bad\u0000.jpg',
    mime: 'image/jpeg',
    size: 2,
    sha256: 'a'.repeat(64),
    md5: 'b'.repeat(32),
  };
  assert(!uploadSchema.parse(valid).name.includes('/'));
  assert(!uploadSchema.safeParse({ ...valid, size: 21 * 1024 ** 3 }).success);
  assert(!uploadSchema.safeParse({ ...valid, sha256: 'bad' }).success);
});
test('provider confirmed offsets never assume unacknowledged bytes', () => {
  assert.equal(confirmedOffset(null), 0);
  assert.equal(confirmedOffset('bytes=0-8388607'), 8388608);
  assert.throws(() => confirmedOffset('bytes=5-10'));
});
test('face matching handles invalid vectors and threshold separation', () => {
  assert.equal(cosine([0, 0], [1, 1]), -1);
  assert.equal(nearest([1, 0], [{ _id: 'a', centroid: [0, 1] }], 0.65), null);
  assert.equal(nearest([1, 0], [{ _id: 'a', centroid: [1, 0] }], 0.65), 'a');
});
