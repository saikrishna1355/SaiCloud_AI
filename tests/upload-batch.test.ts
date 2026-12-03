import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admitBatch, ApiError, isDuplicateUpload } from '../lib/uploads/batch';

test('a duplicate at the start or middle never prevents later files from joining the queue', async () => {
  const checked: string[] = [],
    skipped: string[] = [];
  const summary = await admitBatch(
    ['duplicate-first', 'photo-a', 'duplicate-middle', 'photo-b'],
    async (file) => {
      checked.push(file);
      if (file.startsWith('duplicate'))
        throw new ApiError('Exact duplicate already exists', 409, 'DUPLICATE_FILE');
      return 'queued';
    },
    (file, _error, duplicate) => {
      assert(duplicate);
      skipped.push(file);
    },
  );
  assert.deepEqual(checked, ['duplicate-first', 'photo-a', 'duplicate-middle', 'photo-b']);
  assert.deepEqual(skipped, ['duplicate-first', 'duplicate-middle']);
  assert.deepEqual(summary, { queued: 2, resumed: 0, skipped: 2, failed: 0 });
});

test('quota and network errors remain failures while subsequent files are still checked', async () => {
  const failed: string[] = [],
    queued: string[] = [];
  const summary = await admitBatch(
    ['quota-error', 'network-error', 'good-photo'],
    async (file) => {
      if (file === 'quota-error') throw new ApiError('Trip archived or quota exceeded', 409);
      if (file === 'network-error') throw new TypeError('Failed to fetch');
      queued.push(file);
      return 'queued';
    },
    (file, _error, duplicate) => {
      assert.equal(duplicate, false);
      failed.push(file);
    },
  );
  assert.deepEqual(queued, ['good-photo']);
  assert.deepEqual(failed, ['quota-error', 'network-error']);
  assert.deepEqual(summary, { queued: 1, resumed: 0, skipped: 0, failed: 2 });
});

test('legacy duplicate responses are recognised without treating other conflicts as duplicates', () => {
  assert(isDuplicateUpload(new ApiError('Exact duplicate already exists', 409)));
  assert(
    isDuplicateUpload(new ApiError('An exact duplicate or active upload already exists.', 409)),
  );
  assert(!isDuplicateUpload(new ApiError('Trip archived or quota exceeded', 409)));
  assert(!isDuplicateUpload(new ApiError('Access denied', 403, 'DUPLICATE_FILE')));
  assert(!isDuplicateUpload(new Error('Exact duplicate already exists')));
});

test('local queued duplicates and resumed files have separate summary counts', async () => {
  const summary = await admitBatch(
    ['queued', 'resumed', 'skipped'] as const,
    async (result) => result,
    () => assert.fail('No admission should fail'),
  );
  assert.deepEqual(summary, { queued: 1, resumed: 1, skipped: 1, failed: 0 });
});
