import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownerRefreshToken, tripFolders, accessToken } from '../lib/storage/drive';
import { encrypt } from '../lib/security/crypto';
test('Drive rejects raw refresh tokens with actionable instructions', () => {
  process.env.GOOGLE_DRIVE_REFRESH_TOKEN = '1//test-raw-refresh-token';
  assert.throws(() => ownerRefreshToken(), /must be encrypted/);
});
test('Drive reports a mismatched encryption key without leaking credentials', () => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');
  const encrypted = encrypt('test-refresh-token');
  process.env.GOOGLE_DRIVE_REFRESH_TOKEN = encrypted;
  process.env.CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 2).toString('base64');
  assert.throws(
    () => ownerRefreshToken(),
    (error) => {
      assert(error instanceof Error);
      assert.match(error.message, /cannot be decrypted/);
      assert(!error.message.includes(encrypted));
      return true;
    },
  );
});
test('Drive refresh and inaccessible root fail safely before creating folders', async () => {
  const original = globalThis.fetch;
  process.env.CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
  process.env.GOOGLE_DRIVE_REFRESH_TOKEN = encrypt('test-refresh-token');
  process.env.GOOGLE_DRIVE_CLIENT_ID = 'test-client';
  process.env.GOOGLE_DRIVE_CLIENT_SECRET = 'test-client-secret';
  process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID = 'inaccessible-root';
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return calls === 1
      ? Response.json({ error: 'invalid_grant' }, { status: 400 })
      : Response.json({});
  };
  try {
    await assert.rejects(() => accessToken(), /Google rejected the storage credentials/);
    calls = 0;
    globalThis.fetch = async (_input, init) => {
      calls++;
      assert(init?.method !== 'POST' || calls === 1, 'No folders should be created');
      return calls === 1
        ? Response.json({ access_token: 'test-access-token', expires_in: 3600 })
        : Response.json({ error: { message: 'PRIVATE PROVIDER DETAIL' } }, { status: 404 });
    };
    await assert.rejects(
      () => tripFolders('test-trip'),
      (error) => {
        assert(error instanceof Error);
        assert.match(error.message, /unavailable to the storage OAuth client/);
        assert(!error.message.includes('PRIVATE PROVIDER DETAIL'));
        return true;
      },
    );
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = original;
  }
});
