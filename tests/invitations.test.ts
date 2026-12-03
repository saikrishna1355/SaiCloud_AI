import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { collections, client, indexes } from '../lib/database/db';
import { hash } from '../lib/security/crypto';
import { acceptInvitation, invitationFromToken, validInvitation } from '../services/invitations';
test('reusable links enroll distinct verified accounts once and enforce expiry, revocation and email restrictions', async () => {
  const repl = await MongoMemoryReplSet.create({
    binary: { version: '7.0.24', downloadDir: '.artifacts/mongodb' },
    replSet: { count: 1 },
  });
  process.env.MONGODB_URI = repl.getUri();
  process.env.MONGODB_DB = 'invite_test';
  try {
    await indexes();
    const c = await collections(),
      tripId = crypto.randomUUID();
    const users = ['alice', 'bob', 'owner', 'disabled'].map((name) => ({
      _id: crypto.randomUUID(),
      email: `${name}@test.example`,
      name,
      role: 'Contributor' as const,
      sessionVersion: 0,
      createdAt: new Date(),
      disabled: name === 'disabled',
    }));
    await c.users.insertMany(users);
    await c.trips.insertOne({
      _id: tripId,
      name: 'Trip',
      description: '',
      ownerId: users[2]._id,
      folders: {},
      archived: false,
      usedBytes: 0,
      reservedBytes: 0,
      quotaBytes: 1000,
      createdAt: new Date(),
    });
    await c.members.insertOne({
      _id: crypto.randomUUID(),
      tripId,
      userId: users[2]._id,
      role: 'Owner',
      aiConsent: true,
    });
    const token = crypto.randomUUID() + crypto.randomUUID(),
      link = {
        _id: crypto.randomUUID(),
        tripId,
        kind: 'link' as const,
        role: 'Contributor' as const,
        tokenHash: hash(token),
        uses: 0,
        expiresAt: new Date(Date.now() + 60000),
      };
    await c.invitations.insertOne(link);
    assert(validInvitation(await invitationFromToken(token), 'new-account@test.example'));
    assert.notEqual(link.tokenHash, token);
    await Promise.all([
      acceptInvitation(token, users[0]),
      acceptInvitation(token, users[1]),
      acceptInvitation(token, users[0]),
    ]);
    assert.equal(await c.members.countDocuments({ tripId }), 3);
    assert.equal((await c.invitations.findOne({ _id: link._id }))?.uses, 2);
    await acceptInvitation(token, users[2]);
    assert.equal((await c.members.findOne({ tripId, userId: users[2]._id }))?.role, 'Owner');
    assert.equal((await c.invitations.findOne({ _id: link._id }))?.uses, 2);
    await assert.rejects(() => acceptInvitation(token, users[3]), /Account access denied/);
    await c.invitations.updateOne({ _id: link._id }, { $set: { revokedAt: new Date() } });
    assert.equal(await invitationFromToken(token), null);
    await assert.rejects(() => acceptInvitation(token, users[1]), /expired, revoked/);
    const expiredToken = crypto.randomUUID() + crypto.randomUUID();
    await c.invitations.insertOne({
      ...link,
      _id: crypto.randomUUID(),
      tokenHash: hash(expiredToken),
      expiresAt: new Date(0),
    });
    assert.equal(await invitationFromToken(expiredToken), null);
    await assert.rejects(() => acceptInvitation(expiredToken, users[1]));
    const emailToken = crypto.randomUUID() + crypto.randomUUID(),
      bound = {
        ...link,
        _id: crypto.randomUUID(),
        kind: 'email' as const,
        email: users[0].email,
        tokenHash: hash(emailToken),
        role: 'Viewer' as const,
      };
    await c.invitations.insertOne(bound);
    assert(!validInvitation(bound, users[1].email));
    await assert.rejects(() => acceptInvitation(emailToken, users[1]), /another email/);
    await acceptInvitation(emailToken, users[0]);
    assert.equal((await c.members.findOne({ tripId, userId: users[0]._id }))?.role, 'Contributor');
  } finally {
    await (await client()).close();
    await repl.stop();
  }
});
