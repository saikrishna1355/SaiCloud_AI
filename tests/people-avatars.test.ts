import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Binary } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { faceCrop } from '../lib/ai/avatar';
import { peopleWithAvatars } from '../services/people';
import { collections, client, indexes } from '../lib/database/db';
test('face crop stays within its source image for centred and edge faces', () => {
  for (const box of [
    [100, 50, 100, 120],
    [-20, -10, 60, 80],
    [980, 790, 100, 100],
  ]) {
    const crop = faceCrop(box, 1000, 800)!;
    const width = parseFloat(crop.width),
      height = parseFloat(crop.height),
      left = parseFloat(crop.left),
      top = parseFloat(crop.top);
    assert(width >= 100 && height >= 100);
    assert(left <= 0 && top <= 0);
    assert(left >= -(width - 100) - 0.001);
    assert(top >= -(height - 100) - 0.001);
  }
});
test('missing or invalid crop metadata falls back to the photo', () => {
  assert.equal(faceCrop([1, 2, 3, 4], undefined, 100), null);
  assert.equal(faceCrop([1, 2, 0, 4], 100, 100), null);
  assert.equal(faceCrop([NaN, 2, 3, 4], 100, 100), null);
});
test('people avatars use private in-trip thumbnails, fall back from trashed samples and omit embeddings', async () => {
  const repl = await MongoMemoryReplSet.create({
    binary: { version: '7.0.24', downloadDir: '.artifacts/mongodb' },
    replSet: { count: 1 },
  });
  process.env.MONGODB_URI = repl.getUri();
  process.env.MONGODB_DB = 'avatar_test';
  try {
    await indexes();
    const c = await collections(),
      tripId = crypto.randomUUID(),
      personId = crypto.randomUUID(),
      source = crypto.randomUUID(),
      fallback = crypto.randomUUID();
    await c.people.insertOne({
      _id: personId,
      tripId,
      name: 'Friend',
      count: 2,
      sampleMediaId: source,
      centroid: [0.1, 0.2],
      createdAt: new Date(),
    });
    for (const mediaId of [source, fallback]) {
      await c.media.insertOne({
        _id: mediaId,
        tripId,
        uploaderId: 'u',
        name: 'photo.jpg',
        mime: 'image/jpeg',
        size: 100,
        sha256: mediaId,
        driveId: mediaId,
        thumbnailId: `thumb-${mediaId}`,
        width: 1000,
        height: 800,
        createdAt: new Date(),
        deletedAt: mediaId === source ? new Date() : null,
        aiConsent: true,
      });
      await c.faces.insertOne({
        _id: crypto.randomUUID(),
        tripId,
        personId,
        mediaId,
        box: [10, 20, 50, 60],
        score: 0.99,
        embedding: new Binary(new Uint8Array([1, 2, 3, 4])),
      });
    }
    const people = await peopleWithAvatars(tripId);
    assert.equal(people[0].avatar?.mediaId, fallback);
    assert.deepEqual(people[0].avatar?.box, [10, 20, 50, 60]);
    assert(!('centroid' in JSON.parse(JSON.stringify(people[0]))));
    assert(!JSON.stringify(people).includes('embedding'));
    assert.deepEqual(await peopleWithAvatars(crypto.randomUUID()), []);
  } finally {
    await (await client()).close();
    await repl.stop();
  }
});
