import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Binary } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { collections, client, indexes } from '../lib/database/db';
import { mergePeople } from '../services/merge-people';

test('selected groups merge atomically, keep the target name and reject cross-trip or missing sources', async () => {
  const repl = await MongoMemoryReplSet.create({
    binary: { version: '7.0.24', downloadDir: '.artifacts/mongodb' },
    replSet: { count: 1 },
  });
  process.env.MONGODB_URI = repl.getUri();
  process.env.MONGODB_DB = 'merge_test';
  try {
    await indexes();
    const c = await collections();
    for (const key of ['target', 'one', 'two', 'outsider']) {
      const tripId = key === 'outsider' ? 'other-trip' : 'trip';
      await c.people.insertOne({
        _id: key,
        tripId,
        name: key,
        count: 1,
        centroid: [1, 0],
        centroidSamples: 1,
        sampleMediaId: key,
        createdAt: new Date(),
      });
      await c.faces.insertOne({
        _id: key,
        tripId,
        personId: key,
        mediaId: key,
        box: [0, 0, 10, 10],
        score: 1,
        embedding: new Binary(Buffer.from(new Float32Array([1, 0]).buffer)),
      });
    }
    await assert.rejects(mergePeople('trip', 'target', ['one', 'outsider']), /unavailable/);
    assert.equal(await c.people.countDocuments({ tripId: 'trip' }), 3);
    assert.equal(await c.faces.countDocuments({ personId: 'one' }), 1);
    const result = await mergePeople('trip', 'target', ['one', 'two', 'one']);
    assert.equal(result.count, 3);
    assert.equal(result.merged, 3);
    assert.equal(await c.people.countDocuments({ tripId: 'trip' }), 1);
    assert.equal(await c.faces.countDocuments({ tripId: 'trip', personId: 'target' }), 3);
    const target = await c.people.findOne({ _id: 'target' });
    assert.equal(target?.name, 'target');
    assert.equal(target?.centroidSamples, 3);
    assert.equal(await c.people.countDocuments({ tripId: 'other-trip' }), 1);
    await assert.rejects(mergePeople('trip', 'target', ['one']), /unavailable/);
    await assert.rejects(mergePeople('trip', 'target', ['target']), /different/);
  } finally {
    await (await client()).close();
    await repl.stop();
  }
});
