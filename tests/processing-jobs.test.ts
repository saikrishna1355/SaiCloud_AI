import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { collections, client, indexes } from '../lib/database/db';
import { enqueueConsentedPhotos, acquireJob } from '../services/processing';
import { MODEL_VERSION } from '../lib/ai/matching';
test('background queue isolates trips, respects source opt-outs and does not reprocess completed photos', async () => {
  const repl = await MongoMemoryReplSet.create({
    binary: { version: '7.0.24', downloadDir: '.artifacts/mongodb' },
    replSet: { count: 1 },
  });
  process.env.MONGODB_URI = repl.getUri();
  process.env.MONGODB_DB = 'processing_test';
  try {
    await indexes();
    const c = await collections(),
      userId = crypto.randomUUID(),
      tripId = crypto.randomUUID(),
      outside = crypto.randomUUID();
    await c.members.insertOne({
      _id: crypto.randomUUID(),
      userId,
      tripId,
      role: 'Viewer',
      aiConsent: false,
    });
    const makeMedia = (trip: string, consent: boolean) => ({
      _id: crypto.randomUUID(),
      tripId: trip,
      uploaderId: crypto.randomUUID(),
      name: 'photo.jpg',
      mime: 'image/jpeg',
      size: 100,
      driveId: crypto.randomUUID(),
      sha256: crypto.randomUUID(),
      aiConsent: consent,
      createdAt: new Date(),
      deletedAt: null,
    });
    const done = makeMedia(tripId, true),
      pending = makeMedia(tripId, true),
      optedOut = makeMedia(tripId, false),
      notMember = makeMedia(outside, true);
    await c.media.insertMany([done, pending, optedOut, notMember]);
    await c.jobs.insertOne({
      _id: crypto.randomUUID(),
      tripId,
      mediaId: done._id,
      key: `${done._id}:${MODEL_VERSION}`,
      modelVersion: MODEL_VERSION,
      state: 'completed',
      attempts: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      leaseUntil: new Date(0),
    });
    await Promise.all([enqueueConsentedPhotos(userId), enqueueConsentedPhotos(userId)]);
    assert.equal(await c.jobs.countDocuments({ mediaId: pending._id }), 1);
    assert.equal(await c.jobs.countDocuments({ mediaId: optedOut._id }), 0);
    assert.equal(await c.jobs.countDocuments({ mediaId: notMember._id }), 0);
    assert.equal((await c.jobs.findOne({ mediaId: done._id }))?.state, 'completed');
    const result = await acquireJob(userId, crypto.randomUUID());
    assert.equal(result.job?.mediaId, pending._id);
    assert.equal((await acquireJob('not-a-member', crypto.randomUUID())).job, null);
    await c.media.updateOne({ _id: optedOut._id }, { $set: { aiConsent: true } });
    await enqueueConsentedPhotos(userId);
    assert.equal(await c.jobs.countDocuments({ mediaId: optedOut._id }), 1);
  } finally {
    await (await client()).close();
    await repl.stop();
  }
});
