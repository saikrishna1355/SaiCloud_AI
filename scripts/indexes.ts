import 'dotenv/config';
import { indexes, database } from '../lib/database/db';
await indexes();
await (
  await database()
)
  .collection('rate_limits')
  .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
console.log('Indexes created');
process.exit(0);
