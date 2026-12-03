import { client, collections } from '@/lib/database/db';

// Maintenance only: recover the old invitation default, never a saved choice.
export async function repairLegacyGroupingDefaults() {
  const c = await collections();
  const candidates = await c.members
    .find({
      role: { $in: ['Contributor', 'Viewer'] },
      aiConsent: false,
      aiConsentUpdatedAt: { $exists: false },
    })
    .toArray();
  let members = 0,
    photos = 0;
  const users = new Set<string>();
  for (const candidate of candidates) {
    const session = (await client()).startSession();
    try {
      const result = await session.withTransaction(async () => {
        // Older biometric deletion also lacked a choice timestamp.
        if (
          await c.audit.findOne(
            { tripId: candidate.tripId, action: 'biometrics.delete' },
            { session },
          )
        )
          return null;
        const changed = await c.members.updateOne(
          {
            _id: candidate._id,
            aiConsent: false,
            aiConsentUpdatedAt: { $exists: false },
          },
          { $set: { aiConsent: true, aiConsentUpdatedAt: new Date() } },
          { session },
        );
        if (!changed.modifiedCount) return null;
        const changedPhotos = await c.media.updateMany(
          {
            tripId: candidate.tripId,
            uploaderId: candidate.userId,
            aiConsent: false,
            deletedAt: null,
          },
          { $set: { aiConsent: true } },
          { session },
        );
        await c.uploads.updateMany(
          {
            tripId: candidate.tripId,
            userId: candidate.userId,
            state: 'active',
            aiConsent: false,
          },
          { $set: { aiConsent: true } },
          { session },
        );
        return changedPhotos.modifiedCount;
      });
      if (result !== null && result !== undefined) {
        members++;
        photos += result;
        users.add(candidate.userId);
      }
    } finally {
      await session.endSession();
    }
  }
  return { members, photos, users: [...users] };
}
