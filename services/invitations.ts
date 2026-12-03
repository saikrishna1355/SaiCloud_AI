import { collections, client } from '@/lib/database/db';
import { hash, id } from '@/lib/security/crypto';
import { HttpError } from '@/lib/security/errors';
import type { Invitation } from '@/models/types';
export const INVITE_COOKIE = 'saicloud.invite';
export function validInvitation(invitation: Invitation | null, email?: string, now = new Date()) {
  if (
    !invitation ||
    invitation.revokedAt ||
    invitation.expiresAt <= now ||
    !['Contributor', 'Viewer'].includes(invitation.role)
  )
    return false;
  return (
    invitation.kind === 'link' ||
    (!!email && invitation.email === email.toLowerCase() && !invitation.acceptedAt)
  );
}
export async function invitationFromToken(token: string) {
  if (!/^[a-zA-Z0-9_-]{32,160}$/.test(token)) return null;
  return (await collections()).invitations.findOne({
    tokenHash: hash(token),
    expiresAt: { $gt: new Date() },
    revokedAt: null,
  });
}
export async function acceptInvitation(token: string, actor: { _id: string; email: string }) {
  const c = await collections(),
    session = (await client()).startSession();
  let tripId = '';
  try {
    await session.withTransaction(async () => {
      const inv = await c.invitations.findOne(
        { tokenHash: hash(token), expiresAt: { $gt: new Date() }, revokedAt: null },
        { session },
      );
      if (
        !inv ||
        !['Contributor', 'Viewer'].includes(inv.role) ||
        (inv.kind !== 'link' && inv.email !== actor.email.toLowerCase())
      )
        throw new HttpError(410, 'Invitation expired, revoked or belongs to another email.');
      if (
        !(await c.users.findOne(
          { _id: actor._id, email: actor.email.toLowerCase(), disabled: { $ne: true } },
          { session },
        ))
      )
        throw new HttpError(403, 'Account access denied');
      const existing = await c.members.findOne(
        { tripId: inv.tripId, userId: actor._id },
        { session },
      );
      if (inv.kind !== 'link' && inv.acceptedAt && !existing)
        throw new HttpError(410, 'Invitation already used');
      if (!(await c.trips.findOne({ _id: inv.tripId }, { session })))
        throw new HttpError(410, 'Trip unavailable');
      if (!existing) {
        await c.members.insertOne(
          { _id: id(), tripId: inv.tripId, userId: actor._id, role: inv.role, aiConsent: true },
          { session },
        );
        await c.invitations.updateOne(
          { _id: inv._id, revokedAt: null },
          {
            $inc: { uses: 1 },
            ...(inv.kind !== 'link'
              ? { $set: { acceptedAt: new Date(), acceptedBy: actor._id } }
              : {}),
          },
          { session },
        );
      }
      tripId = inv.tripId;
    });
  } finally {
    await session.endSession();
  }
  return { tripId };
}
