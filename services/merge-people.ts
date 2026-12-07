import { client, collections } from '@/lib/database/db';
import { mergeFaceReferences } from '@/lib/ai/matching';
import { HttpError } from '@/lib/security/errors';

export async function mergePeople(tripId: string, targetId: string, sourceIds: string[]) {
  const sources = [...new Set(sourceIds)];
  if (!sources.length || sources.includes(targetId))
    throw new HttpError(400, 'Select different groups to merge.');
  const c = await collections(),
    session = (await client()).startSession();
  try {
    const result = await session.withTransaction(async () => {
      await c.trips.updateOne({ _id: tripId }, { $inc: { clusterVersion: 1 } }, { session });
      const groups = await c.people
        .find({ tripId, _id: { $in: [targetId, ...sources] } }, { session })
        .toArray();
      if (groups.length !== sources.length + 1)
        throw new HttpError(404, 'A selected group is unavailable. Refresh and try again.');
      const target = groups.find((group) => group._id === targetId)!;
      let reference = { centroid: target.centroid, centroidSamples: target.centroidSamples };
      for (const source of groups.filter((group) => group._id !== targetId))
        reference = mergeFaceReferences(reference, source);
      await c.faces.updateMany(
        { tripId, personId: { $in: sources } },
        { $set: { personId: targetId } },
        { session },
      );
      const count = await c.faces.countDocuments({ tripId, personId: targetId }, { session });
      await c.people.updateOne(
        { tripId, _id: targetId },
        { $set: { ...reference, count } },
        { session },
      );
      await c.people.deleteMany({ tripId, _id: { $in: sources } }, { session });
      return { targetId, count, merged: sources.length + 1 };
    });
    return result!;
  } finally {
    await session.endSession();
  }
}
