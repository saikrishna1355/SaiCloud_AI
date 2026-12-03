import 'dotenv/config';
import { client } from '../lib/database/db';
import { repairLegacyGroupingDefaults } from '../services/grouping-defaults';
import { enqueueConsentedPhotos } from '../services/processing';

try {
  const result = await repairLegacyGroupingDefaults();
  let queued = 0;
  for (const userId of result.users) {
    let more = true;
    while (more) {
      const batch = await enqueueConsentedPhotos(userId);
      queued += batch.queued;
      more = batch.more;
    }
  }
  console.log(JSON.stringify({ members: result.members, photos: result.photos, queued }));
} finally {
  await (await client()).close();
}
