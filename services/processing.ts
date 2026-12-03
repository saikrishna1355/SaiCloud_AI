import { collections } from '@/lib/database/db';
import { id } from '@/lib/security/crypto';
import { MODEL_VERSION } from '@/lib/ai/matching';

export async function enqueueConsentedPhotos(userId: string, limit = 100) {
  const c = await collections();
  const tripIds = (await c.members.find({ userId }).toArray()).map((m) => m.tripId);
  if (!tripIds.length) return { queued: 0, more: false };
  const images = await c.media
    .aggregate<{ _id: string; tripId: string }>([
      { $match: { tripId: { $in: tripIds }, aiConsent: true, deletedAt: null, mime: /^image\// } },
      {
        $lookup: {
          from: 'processing_jobs',
          let: { jobKey: { $concat: ['$_id', ':', MODEL_VERSION] } },
          pipeline: [{ $match: { $expr: { $eq: ['$key', '$$jobKey'] } } }, { $limit: 1 }],
          as: 'existingJob',
        },
      },
      { $match: { 'existingJob.0': { $exists: false } } },
      { $limit: limit },
      { $project: { _id: 1, tripId: 1 } },
    ])
    .toArray();
  if (images.length) {
    try {
      await c.jobs.bulkWrite(
        images.map((media) => ({
          updateOne: {
            filter: { key: `${media._id}:${MODEL_VERSION}` },
            update: {
              $setOnInsert: {
                _id: id(),
                tripId: media.tripId,
                mediaId: media._id,
                modelVersion: MODEL_VERSION,
                key: `${media._id}:${MODEL_VERSION}`,
                state: 'pending' as const,
                attempts: 0,
                leaseUntil: new Date(0),
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    } catch (error) {
      const writeErrors =
        error && typeof error === 'object' && 'writeErrors' in error
          ? error.writeErrors
          : undefined;
      if (
        !Array.isArray(writeErrors) ||
        !writeErrors.length ||
        !writeErrors.every((e) => e.code === 11000)
      )
        throw error;
    }
  }
  return { queued: images.length, more: images.length === limit };
}

export async function acquireJob(userId: string, workerId: string) {
  const c = await collections(),
    tripIds = (await c.members.find({ userId }).toArray()).map((m) => m.tripId);
  await c.jobs.updateMany(
    {
      tripId: { $in: tripIds },
      state: 'processing',
      leaseUntil: { $lt: new Date() },
      attempts: { $gte: 3 },
    },
    { $set: { state: 'failed', updatedAt: new Date() } },
  );
  for (let scanned = 0; scanned < 10; scanned++) {
    const job = await c.jobs.findOneAndUpdate(
      {
        tripId: { $in: tripIds },
        modelVersion: MODEL_VERSION,
        attempts: { $lt: 3 },
        $or: [{ state: 'pending' }, { state: 'processing', leaseUntil: { $lt: new Date() } }],
      },
      {
        $set: {
          state: 'processing',
          workerId,
          userId,
          leaseUntil: new Date(Date.now() + 120000),
          updatedAt: new Date(),
        },
        $inc: { attempts: 1 },
      },
      { returnDocument: 'after' },
    );
    if (!job) return { job: null };
    const media = await c.media.findOne({
      _id: job.mediaId,
      tripId: job.tripId,
      aiConsent: true,
      deletedAt: null,
    });
    if (media) return { job, media };
    await c.jobs.updateOne(
      { _id: job._id, workerId, state: 'processing' },
      { $set: { state: 'skipped', updatedAt: new Date() } },
    );
  }
  return { job: null };
}
