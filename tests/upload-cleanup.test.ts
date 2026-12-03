import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadSchema } from '../lib/uploads/validation';
import { uploadMime } from '../lib/uploads/metadata';
import { recoverUploadQueue, finishedUploadIds } from '../lib/uploads/queue';

const jpg = {
  tripId: crypto.randomUUID(),
  name: 'DSC_0015.JPG',
  mime: 'image/jpeg',
  size: 3 * 1024 ** 2,
  sha256: 'a'.repeat(64),
  md5: 'b'.repeat(32),
};
test('optional JPG camera metadata cannot reject a valid original upload', () => {
  const normal = uploadSchema.parse({
    ...jpg,
    width: '4000',
    height: '3000',
    capturedAt: '2026-12-03T05:30:00Z',
  });
  assert.equal(normal.width, 4000);
  assert.equal(normal.height, 3000);
  assert(normal.capturedAt instanceof Date);
  for (const values of [
    { width: null, height: null, capturedAt: null },
    { width: 0, height: -1, capturedAt: 'not-a-date' },
    { width: [4000], height: '', latitude: NaN, longitude: Infinity },
  ]) {
    const result = uploadSchema.parse({ ...jpg, ...values });
    assert.equal(result.width, undefined);
    assert.equal(result.height, undefined);
    assert.equal(result.latitude, undefined);
    assert.equal(result.longitude, undefined);
  }
  assert(!uploadSchema.safeParse({ ...jpg, sha256: 'invalid' }).success);
  assert(!uploadSchema.safeParse({ ...jpg, tripId: 'invalid' }).success);
  assert(!uploadSchema.safeParse({ ...jpg, size: 0 }).success);
});
test('camera JPGs with empty or alias MIME types use the canonical supported type', () => {
  for (const type of ['', 'application/octet-stream', 'image/jpg', 'image/pjpeg', 'image/jpeg'])
    assert.equal(uploadMime('DSC_0015.JPG', type), 'image/jpeg');
  assert.equal(uploadMime('photo.NEF', 'image/x-nikon-nef'), 'application/octet-stream');
  assert.equal(uploadMime('video.MOV', ''), 'video/quicktime');
});
test('reload recovery removes old successful rows while preserving errors and interrupted files', () => {
  const result = recoverUploadQueue([
    { id: 'done', status: 'complete' },
    { id: 'skip', status: 'skipped' },
    { id: 'bad', status: 'failed', error: 'Retry me' },
    { id: 'partial', status: 'uploading' },
  ]);
  assert.deepEqual(result.remove, ['done', 'skip']);
  assert.deepEqual(
    result.rows.map((r) => [r.id, r.status]),
    [
      ['bad', 'failed'],
      ['partial', 'reselect'],
    ],
  );
  assert.equal(result.rows[0].error, 'Retry me');
});
test('finished batch clears successes without removing failures or paused files', () => {
  const rows = [
    { id: 'done', status: 'complete' },
    { id: 'skip', status: 'skipped' },
    { id: 'bad', status: 'failed' },
    { id: 'paused', status: 'paused' },
  ];
  assert.deepEqual(finishedUploadIds(rows, false, 0), ['done', 'skip']);
  assert.deepEqual(finishedUploadIds(rows, true, 0), []);
  assert.deepEqual(finishedUploadIds(rows, false, 1), []);
  assert.deepEqual(finishedUploadIds([...rows, { id: 'next', status: 'queued' }], false, 0), []);
});
