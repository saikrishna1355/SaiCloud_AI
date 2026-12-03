import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadConsent } from '../lib/ai/consent';
import {
  runBackgroundProcessing,
  UnsupportedPhoto,
  type ProcessingDependencies,
  type ClaimedPhoto,
} from '../lib/ai/background';
const photo: ClaimedPhoto = {
  job: { _id: 'job', tripId: 'trip', mediaId: 'photo' },
  media: { _id: 'photo', size: 100, mime: 'image/jpeg' },
};
test('automatic defaults preserve saved source opt-outs unless an uploader explicitly enables a photo', () => {
  assert.equal(uploadConsent(true, true), true);
  assert.equal(uploadConsent(true, false), false);
  assert.equal(uploadConsent(true, false, true), true);
  assert.equal(uploadConsent(false, true, true), false);
});
function dependencies(overrides: Partial<ProcessingDependencies>): ProcessingDependencies {
  return {
    claim: async () => ({ job: null }),
    infer: async () => [],
    update: async () => ({}),
    wait: async () => {},
    allowed: () => null,
    state: () => {},
    ...overrides,
  };
}
test('idle background processing picks up newly pending photos without another Start click', async () => {
  const controller = new AbortController(),
    actions: string[] = [];
  let checks = 0,
    completed = false;
  await runBackgroundProcessing(
    dependencies({
      claim: async () => (++checks === 1 ? { job: null } : photo),
      update: async (_id, action) => {
        actions.push(action);
        if (action === 'complete') completed = true;
      },
      wait: async () => {
        if (completed) controller.abort();
      },
    }),
    controller.signal,
  );
  assert.equal(checks, 2);
  assert.deepEqual(actions, ['complete']);
});
test('pausing active inference releases its lease instead of completing or failing it', async () => {
  const controller = new AbortController(),
    actions: string[] = [];
  await runBackgroundProcessing(
    dependencies({
      claim: async () => photo,
      infer: async () => {
        controller.abort();
        return [];
      },
      update: async (_id, action) => {
        actions.push(action);
      },
    }),
    controller.signal,
  );
  assert.deepEqual(actions, ['release']);
});
test('unsupported photos are skipped and the following photo still processes', async () => {
  const controller = new AbortController(),
    actions: string[] = [];
  let seen = 0,
    complete = false;
  await runBackgroundProcessing(
    dependencies({
      claim: async () => photo,
      infer: async () => {
        if (++seen === 1) throw new UnsupportedPhoto('unsupported');
        return [];
      },
      update: async (_id, action) => {
        actions.push(action);
        if (action === 'complete') complete = true;
      },
      wait: async () => {
        if (complete) controller.abort();
      },
    }),
    controller.signal,
  );
  assert.deepEqual(actions, ['skip', 'complete']);
});
test('battery/data/offline policy waits without acquiring a job', async () => {
  const controller = new AbortController();
  let calls = 0;
  await runBackgroundProcessing(
    dependencies({
      allowed: () => 'Waiting for power',
      claim: async () => {
        calls++;
        return photo;
      },
      wait: async () => {
        controller.abort();
      },
    }),
    controller.signal,
  );
  assert.equal(calls, 0);
});
