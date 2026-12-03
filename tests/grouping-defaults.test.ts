import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { client, collections, indexes } from '../lib/database/db';
import { repairLegacyGroupingDefaults } from '../services/grouping-defaults';
import { enqueueConsentedPhotos, acquireJob } from '../services/processing';

test('legacy Contributor photos become eligible while saved opt-outs and deleted biometrics stay disabled', async () => {
  const repl = await MongoMemoryReplSet.create({
    binary: { version: '7.0.24', downloadDir: '.artifacts/mongodb' },
    replSet: { count: 1 },
  });
  process.env.MONGODB_URI = repl.getUri();
  process.env.MONGODB_DB = 'grouping_defaults_test';
  try {
    await indexes();
    const c = await collections();
    for (const state of ['legacy', 'explicit', 'deleted'] as const) {
      await c.members.insertOne({
        _id: state,
        tripId: state,
        userId: state,
        role: 'Contributor',
        aiConsent: false,
        ...(state === 'explicit' ? { aiConsentUpdatedAt: new Date() } : {}),
      });
      await c.media.insertOne({
        _id: state,
        tripId: state,
        uploaderId: state,
        name: 'photo.jpg',
        mime: 'image/jpeg',
        size: 100,
        driveId: state,
        sha256: state,
        aiConsent: false,
        createdAt: new Date(),
        deletedAt: null,
      });
    }
    await c.audit.insertOne({
      _id: 'deleted',
      tripId: 'deleted',
      userId: 'deleted',
      action: 'biometrics.delete',
      createdAt: new Date(),
    });
    const repaired = await repairLegacyGroupingDefaults();
    assert.equal(repaired.members, 1);
    assert.equal(repaired.photos, 1);
    assert.deepEqual(repaired.users, ['legacy']);
    assert.equal((await c.members.findOne({ _id: 'legacy' }))?.aiConsent, true);
    for (const state of ['explicit', 'deleted']) {
      assert.equal((await c.members.findOne({ _id: state }))?.aiConsent, false);
      assert.equal((await c.media.findOne({ _id: state }))?.aiConsent, false);
    }
    assert.equal((await enqueueConsentedPhotos('legacy')).queued, 1);
    assert.equal((await acquireJob('legacy', 'browser')).job?.mediaId, 'legacy');
    assert.equal((await enqueueConsentedPhotos('explicit')).queued, 0);
    assert.equal((await repairLegacyGroupingDefaults()).members, 0);
  } finally {
    await (await client()).close();
    await repl.stop();
  }
});
