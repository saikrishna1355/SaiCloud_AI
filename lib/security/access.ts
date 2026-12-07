import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/options';
import { collections } from '@/lib/database/db';
import type { Role } from '@/models/types';
import { HttpError, RateLimitError } from './errors';
export { HttpError } from './errors';
export { member } from './membership';
export async function currentUser() {
  if (!process.env.AUTH_SECRET) throw new Error('CONFIGURATION_REQUIRED');
  const s = await getServerSession(authOptions);
  if (!s?.user?.email) throw new HttpError(401, 'Sign in required');
  const c = await collections(),
    u = await c.users.findOne({ email: s.user.email.toLowerCase() });
  if (
    !u ||
    u.disabled ||
    u.sessionVersion !== Number((s as unknown as { version: number }).version)
  )
    throw new HttpError(401, 'Session expired');
  return u;
}
export function admin(role: Role) {
  if (!['Owner', 'Admin'].includes(role)) throw new HttpError(403, 'Administrator required');
}
export function sameOrigin(req: Request) {
  const expected = new URL(process.env.APP_URL || 'http://localhost:3008').origin;
  if (req.headers.get('origin') !== expected) throw new HttpError(403, 'Invalid origin');
}
export async function limit(userId: string, action: string, max = 60) {
  const d = await (await import('@/lib/database/db')).database();
  const bucket = Math.floor(Date.now() / 60000),
    _id = `${userId}:${action}:${bucket}`;
  const result = await d
    .collection<{ _id: string; count: number; expiresAt: Date }>('rate_limits')
    .findOneAndUpdate(
      { _id },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(Date.now() + 120000) } },
      { upsert: true, returnDocument: 'after' },
    );
  if ((result?.count || 0) > max)
    throw new RateLimitError(
      Math.max(1, Math.ceil(((bucket + 1) * 60000 - Date.now()) / 1000)),
      action,
    );
}
export async function audit(userId: string, action: string, tripId?: string) {
  await (
    await collections()
  ).audit.insertOne({ _id: crypto.randomUUID(), userId, action, tripId, createdAt: new Date() });
}
