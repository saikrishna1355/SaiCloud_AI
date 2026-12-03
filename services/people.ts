import { collections } from '@/lib/database/db';
import { drive } from '@/lib/storage/drive';
export async function peopleWithAvatars(tripId: string) {
  const c = await collections(),
    people = await c.people
      .find({ tripId }, { projection: { centroid: 0 } })
      .limit(500)
      .toArray();
  const faces = await c.faces
    .find({ tripId, personId: { $in: people.map((p) => p._id) } }, { projection: { embedding: 0 } })
    .limit(10000)
    .toArray();
  const media = await c.media
    .find(
      { _id: { $in: [...new Set(faces.map((f) => f.mediaId))] }, tripId, deletedAt: null },
      { projection: { _id: 1, thumbnailId: 1, width: 1, height: 1, driveId: 1 } },
    )
    .toArray();
  await Promise.all(
    media
      .filter((m) => m.thumbnailId && (!m.width || !m.height))
      .slice(0, 12)
      .map(async (m) => {
        try {
          const metadata = await (
            await drive(
              `files/${encodeURIComponent(m.driveId)}?fields=imageMediaMetadata(width,height)`,
            )
          ).json();
          const info = metadata.imageMediaMetadata;
          if (
            Number.isInteger(info?.width) &&
            Number.isInteger(info?.height) &&
            info.width > 0 &&
            info.height > 0
          ) {
            m.width = info.width;
            m.height = info.height;
            await c.media.updateOne(
              { _id: m._id, tripId },
              { $set: { width: m.width, height: m.height } },
            );
          }
        } catch {
          /* Metadata enrichment is optional; the private photo remains a usable avatar. */
        }
      }),
  );
  return people.map((person) => {
    const options = faces
      .filter((f) => f.personId === person._id)
      .sort(
        (a, b) =>
          Number(b.mediaId === person.sampleMediaId) - Number(a.mediaId === person.sampleMediaId),
      );
    for (const face of options) {
      const source = media.find((m) => m._id === face.mediaId && m.thumbnailId);
      if (source)
        return {
          ...person,
          avatar: {
            mediaId: source._id,
            box: face.box,
            width: source.width,
            height: source.height,
          },
        };
    }
    return { ...person, avatar: null };
  });
}
