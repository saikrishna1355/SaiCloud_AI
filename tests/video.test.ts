import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { collections, client, indexes } from '../lib/database/db';
import { safePosterUrl } from '../lib/storage/poster';
import { uploadMime } from '../lib/uploads/metadata';
import { admitBatch, ApiError } from '../lib/uploads/batch';

test('video poster sources cannot redirect credentials to an arbitrary host', () => {
  assert.equal(
    safePosterUrl('https://lh3.googleusercontent.com/poster'),
    'https://lh3.googleusercontent.com/poster',
  );
  for (const url of [
    'http://lh3.googleusercontent.com/a',
    'https://googleusercontent.com.evil.test/a',
    'https://127.0.0.1/a',
    'https://user:pass@lh3.googleusercontent.com/a',
  ])
    assert.throws(() => safePosterUrl(url));
});
test('MOV and M4V browser aliases retain canonical upload types', () => {
  assert.equal(uploadMime('clip.MOV', 'video/x-quicktime'), 'video/quicktime');
  assert.equal(uploadMime('clip.m4v', 'video/x-m4v'), 'video/mp4');
});
test('renaming an exact video does not bypass trip checksum uniqueness and duplicates do not stop the batch', async () => {
  const repl = await MongoMemoryReplSet.create({
    binary: { version: '7.0.24', downloadDir: '.artifacts/mongodb' },
    replSet: { count: 1 },
  });
  process.env.MONGODB_URI = repl.getUri();
  process.env.MONGODB_DB = 'video_test';
  try {
    await indexes();
    const c = await collections();
    const bytes = Buffer.from('same video bytes'),
      sha256 = createHash('sha256').update(bytes).digest('hex');
    const media = {
      _id: 'original',
      tripId: 'trip',
      uploaderId: 'u',
      name: 'clip.mov',
      mime: 'video/quicktime',
      size: bytes.length,
      sha256,
      driveId: 'original',
      aiConsent: false,
      createdAt: new Date(),
      deletedAt: null,
    };
    await c.media.insertOne(media);
    await assert.rejects(
      c.media.insertOne({ ...media, _id: 'renamed', driveId: 'renamed', name: 'renamed.mov' }),
      { code: 11000 },
    );
    const summary = await admitBatch(
      ['renamed.mov', 'new.mp4'],
      async (name) => {
        if (name === 'renamed.mov' && (await c.media.findOne({ tripId: 'trip', sha256 })))
          throw new ApiError('Exact duplicate already exists', 409, 'DUPLICATE_FILE');
        return 'queued';
      },
      () => {},
    );
    assert.equal(summary.skipped, 1);
    assert.equal(summary.queued, 1);
    assert.equal(summary.failed, 0);
  } finally {
    await (await client()).close();
    await repl.stop();
  }
});
