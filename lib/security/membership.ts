import { collections } from '@/lib/database/db';
import type { Role } from '@/models/types';
import { HttpError } from './errors';
export async function member(userId: string, tripId: string, roles?: Role[]) {
  const c = await collections(),
    u = await c.users.findOne({ _id: userId });
  if (!u || u.disabled) throw new HttpError(403, 'Access denied');
  const m = await c.members.findOne({ userId, tripId });
  if (!m || (roles && !roles.includes(m.role))) throw new HttpError(403, 'Trip access denied');
  return m;
}
