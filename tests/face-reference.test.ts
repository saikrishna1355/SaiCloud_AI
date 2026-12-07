import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nearest,
  unitEmbedding,
  updateFaceReference,
  mergeFaceReferences,
} from '../lib/ai/matching';
const vector = (degrees: number) => [
  Math.cos((degrees * Math.PI) / 180),
  Math.sin((degrees * Math.PI) / 180),
];

test('accepted angle variation updates the reference and can match a later angle at the same threshold', () => {
  const person = { _id: 'friend', centroid: unitEmbedding(vector(0)), centroidSamples: 1 };
  assert.equal(nearest(vector(50), [person], 0.6), 'friend');
  assert.equal(nearest(vector(70), [person], 0.6), null);
  Object.assign(person, updateFaceReference(person, vector(50)));
  assert.equal(person.centroidSamples, 2);
  assert.equal(nearest(vector(70), [person], 0.6), 'friend');
  assert.equal(nearest(vector(180), [person], 0.6), null);
});
test('reference averages normalized samples without bias from vector magnitude', () => {
  const first = updateFaceReference({ centroid: [10, 0] }, [0, 50]);
  assert.deepEqual(first.centroid, [0.5, 0.5]);
  const next = updateFaceReference(first, [20, 0]);
  assert.deepEqual(next.centroid, [2 / 3, 1 / 3]);
  assert.equal(next.centroidSamples, 3);
});
test('legacy first-photo references do not pretend the photo count is a learned average', () => {
  const reference = updateFaceReference({ centroid: [10, 0] }, [0, 1]);
  assert.equal(reference.centroidSamples, 2);
  assert.throws(() => unitEmbedding([0, 0]), /Invalid/);
  assert.throws(() => updateFaceReference(reference, [1]), /Incompatible/);
});
test('manual merges retain both learned references for future matching', () => {
  const left = updateFaceReference({ centroid: [1, 0] }, [0, 1]);
  const merged = mergeFaceReferences(left, { centroid: [10, 0] });
  assert.deepEqual(merged.centroid, [2 / 3, 1 / 3]);
  assert.equal(merged.centroidSamples, 3);
});
