import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { collections, indexes, client } from '../lib/database/db';
import { member } from '../lib/security/membership';
import { uploadSchema } from '../lib/uploads/validation';
test('MongoDB trip isolation, unique records, quota reservations and job leases', async () => {
  const repl = await MongoMemoryReplSet.create({
    binary: { version: '7.0.24', downloadDir: '.artifacts/mongodb' },
    replSet: { count: 1 },
  });
  process.env.MONGODB_URI = repl.getUri();
  process.env.MONGODB_DB = 'saicloud_test';
  try {
    await indexes();
    const c = await collections();
    const tripId = crypto.randomUUID(),
      userId = crypto.randomUUID();
    await c.users.insertOne({
      _id: userId,
      email: 'a@test.example',
      name: 'A',
      role: 'Contributor',
      sessionVersion: 0,
      createdAt: new Date(),
    });
    await c.members.insertOne({
      _id: crypto.randomUUID(),
      tripId,
      userId,
      role: 'Contributor',
      aiConsent: true,
    });
    await assert.rejects(() =>
      c.members.insertOne({
        _id: crypto.randomUUID(),
        tripId,
        userId,
        role: 'Viewer',
        aiConsent: false,
      }),
    );
    assert.equal(await c.members.findOne({ userId, tripId: crypto.randomUUID() }), null);
    await assert.rejects(() => member(userId, crypto.randomUUID()), /Trip access denied/);
    await assert.rejects(() => member(userId, tripId, ['Owner', 'Admin']), /Trip access denied/);
    assert.equal((await member(userId, tripId, ['Contributor'])).userId, userId);
    assert.equal(
      (await member(userId, tripId, ['Owner', 'Admin', 'Contributor'])).role,
      'Contributor',
    );
    const cameraUpload = uploadSchema.parse({
      tripId,
      name: 'friend.JPG',
      mime: 'image/jpeg',
      size: 3000000,
      sha256: 'a'.repeat(64),
      md5: 'b'.repeat(32),
      width: null,
      height: '4000',
      capturedAt: '',
    });
    assert.equal(cameraUpload.height, 4000);
    assert.equal(cameraUpload.width, undefined);
    await c.users.updateOne({ _id: userId }, { $set: { disabled: true } });
    await assert.rejects(() => member(userId, tripId), /Access denied/);
    await c.users.updateOne({ _id: userId }, { $set: { disabled: false } });
    await c.trips.insertOne({
      _id: tripId,
      name: 'Test trip',
      description: '',
      folders: {},
      archived: false,
      ownerId: userId,
      createdAt: new Date(),
      quotaBytes: 100,
      reservedBytes: 0,
      usedBytes: 0,
    });
    const reserve = () =>
      c.trips.findOneAndUpdate(
        {
          _id: tripId,
          $expr: { $lte: [{ $add: ['$usedBytes', '$reservedBytes', 60] }, '$quotaBytes'] },
        },
        { $inc: { reservedBytes: 60 } },
        { returnDocument: 'after' },
      );
    const reservations = await Promise.all([reserve(), reserve()]);
    assert.equal(
      reservations.filter(Boolean).length,
      1,
      'Concurrent requests cannot exceed trip quota',
    );
    const jobId = crypto.randomUUID();
    await c.jobs.insertOne({
      _id: jobId,
      tripId,
      mediaId: crypto.randomUUID(),
      modelVersion: 'test',
      key: 'unique-job',
      state: 'pending',
      attempts: 0,
      leaseUntil: new Date(0),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const claim = (workerId: string) =>
      c.jobs.findOneAndUpdate(
        {
          _id: jobId,
          attempts: { $lt: 3 },
          $or: [{ state: 'pending' }, { state: 'processing', leaseUntil: { $lt: new Date() } }],
        },
        {
          $set: { state: 'processing', workerId, leaseUntil: new Date(Date.now() + 120000) },
          $inc: { attempts: 1 },
        },
        { returnDocument: 'after' },
      );
    const claims = await Promise.all([claim('one'), claim('two'), claim('three')]);
    assert.equal(claims.filter(Boolean).length, 1, 'Exactly one browser acquires a pending job');
    await c.jobs.updateOne({ _id: jobId }, { $set: { leaseUntil: new Date(0) } });
    assert(await claim('reclaimed'), 'Expired browser lease is reclaimable');
    const session = (await client()).startSession();
    try {
      await assert.rejects(() =>
        session.withTransaction(async () => {
          await c.trips.updateOne({ _id: tripId }, { $inc: { usedBytes: 9 } }, { session });
          throw Error('Simulated failure');
        }),
      );
      assert.equal(
        (await c.trips.findOne({ _id: tripId }))?.usedBytes,
        0,
        'Failed finalization rolls back quota and metadata',
      );
    } finally {
      await session.endSession();
    }
  } finally {
    await (await client()).close();
    await repl.stop();
  }
});
