import { NextResponse } from 'next/server';
import { z } from 'zod';
import { Binary } from 'mongodb';
import { collections, client } from '@/lib/database/db';
import {
  currentUser,
  member,
  admin,
  HttpError,
  sameOrigin,
  limit,
  audit,
} from '@/lib/security/access';
import { id, hash, encrypt, decrypt, equal } from '@/lib/security/crypto';
import { transferToken, verifyTransfer } from '@/lib/security/transfer';
import {
  drive,
  tripFolders,
  beginUpload,
  generatedId,
  accessToken,
  safeSession,
} from '@/lib/storage/drive';
import { uploadSchema, allowedFile, validSignature } from '@/lib/uploads/validation';
import {
  MODEL_VERSION,
  nearest,
  unitEmbedding,
  updateFaceReference,
  mergeFaceReferences,
} from '@/lib/ai/matching';
import { boundedBody } from '@/lib/security/body';
import { acquireJob, enqueueConsentedPhotos } from '@/services/processing';
import { uploadConsent } from '@/lib/ai/consent';
import { INVITE_COOKIE, invitationFromToken, acceptInvitation } from '@/services/invitations';
import { peopleWithAvatars } from '@/services/people';
import { previewSigner } from '@/lib/security/preview';
import { RateLimitError } from '@/lib/security/errors';
import { mergePeople } from '@/services/merge-people';
import { videoPoster } from '@/lib/storage/poster';
export const runtime = 'nodejs';
export const maxDuration = 30;
export const dynamic = 'force-dynamic';
const uuid = z.string().uuid();
const writeRoles = ['Owner', 'Admin', 'Contributor'] as const;
async function body(req: Request) {
  return JSON.parse(new TextDecoder().decode(await boundedBody(req, 1024 * 1024)));
}
const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
async function handle(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const path = (await params).path,
      route = path.join('/'),
      url = new URL(req.url),
      method = req.method;
    if (route === 'health')
      return json({
        application: 'SaiCloud AI',
        configured: !!(
          process.env.MONGODB_URI &&
          process.env.AUTH_SECRET &&
          process.env.GOOGLE_DRIVE_REFRESH_TOKEN
        ),
        version: '0.1.0',
      });
    if (route === 'gateway' && method === 'POST') {
      const secret = process.env.GATEWAY_INTERNAL_SECRET;
      if (!secret || !equal(req.headers.get('authorization') || '', `Bearer ${secret}`))
        throw new HttpError(403, 'Access denied');
      const { token } = z.object({ token: z.string().max(4096) }).parse(await body(req));
      const claims = await verifyTransfer(token, process.env.TRANSFER_TOKEN_SECRET || '');
      await member(claims.sub, claims.tripId);
      await limit(claims.sub, 'transfer', 180);
      const c = await collections();
      if (['upload', 'status'].includes(claims.operation)) {
        const u = await c.uploads.findOne({
          _id: claims.uploadId,
          userId: claims.sub,
          tripId: claims.tripId,
          driveId: claims.fileId,
          state: 'active',
          expiresAt: { $gt: new Date() },
        });
        if (!u) throw new HttpError(410, 'Upload expired');
        await member(claims.sub, claims.tripId, [...writeRoles]);
        const settings = await c.settings.findOne({ _id: 'global' });
        if (settings?.uploadsEnabled === false) throw new HttpError(403, 'Uploads disabled');
        return json({
          upstream: safeSession(decrypt(u.sessionEncrypted)),
          size: u.size,
          mime: u.mime,
          operation: claims.operation,
        });
      }
      const media = await c.media.findOne({
        _id: claims.fileId,
        tripId: claims.tripId,
        deletedAt: null,
      });
      if (!media) throw new HttpError(404, 'Media not found');
      const driveId = claims.operation === 'thumbnail' ? media.thumbnailId : media.driveId;
      if (!driveId) throw new HttpError(404, 'Thumbnail unavailable');
      return json({
        upstream: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?alt=media`,
        accessToken: await accessToken(),
        name: media.name,
        mime: claims.operation === 'thumbnail' ? 'image/jpeg' : media.mime,
        operation: claims.operation,
      });
    }
    if (route === 'invitations/prepare' && method === 'POST') {
      sameOrigin(req);
      await limit(
        `invite:${hash(req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown')}`,
        'prepare',
        30,
      );
      const { token } = z
        .object({ token: z.string().regex(/^[a-zA-Z0-9_-]{32,160}$/) })
        .parse(await body(req));
      const invitation = await invitationFromToken(token);
      if (!invitation || !['Contributor', 'Viewer'].includes(invitation.role))
        throw new HttpError(410, 'This invitation has expired or been revoked.');
      const trip = await (await collections()).trips.findOne({ _id: invitation.tripId });
      if (!trip) throw new HttpError(410, 'Trip unavailable');
      const response = json({
        tripName: trip.name,
        role: invitation.role,
        kind: invitation.kind || 'email',
      });
      response.cookies.set(INVITE_COOKIE, token, {
        httpOnly: true,
        secure: new URL(process.env.APP_URL || req.url).protocol === 'https:',
        sameSite: 'lax',
        path: '/',
        maxAge: Math.min(
          900,
          Math.max(1, Math.floor((invitation.expiresAt.getTime() - Date.now()) / 1000)),
        ),
      });
      return response;
    }
    const user = await currentUser(),
      c = await collections();
    await limit(user._id, 'api', 180);
    if (method !== 'GET') {
      sameOrigin(req);
      await limit(
        user._id,
        path[0] === 'jobs' || path[0] === 'processing' ? 'ai-processing' : 'mutation',
        path[0] === 'jobs' || path[0] === 'processing' ? 90 : 40,
      );
    }
    const memberships = async () => c.members.find({ userId: user._id }).toArray();
    if (route === 'me' && method === 'GET')
      return json({
        user,
        trips: await c.trips
          .find({ _id: { $in: (await memberships()).map((m) => m.tripId) } })
          .sort({ createdAt: -1 })
          .toArray(),
      });
    if (route === 'me' && method === 'PATCH') {
      const b = z
        .object({
          name: z.string().min(1).max(80).optional(),
          aiProcessingEnabled: z.boolean().optional(),
        })
        .refine((v) => Object.keys(v).length > 0)
        .parse(await body(req));
      await c.users.updateOne({ _id: user._id }, { $set: b });
      return json({ ok: true });
    }
    if (route === 'logout-all' && method === 'POST') {
      await c.users.updateOne({ _id: user._id }, { $inc: { sessionVersion: 1 } });
      return json({ ok: true });
    }
    if (route === 'trips' && method === 'POST') {
      admin(user.role);
      const b = z
        .object({
          name: z.string().min(1).max(100),
          description: z.string().max(2000).default(''),
          startDate: z.string().max(10).optional(),
          endDate: z.string().max(10).optional(),
        })
        .parse(await body(req));
      const tripId = id(),
        folders = await tripFolders(tripId);
      await c.trips.insertOne({
        _id: tripId,
        ...b,
        folders,
        ownerId: user._id,
        archived: false,
        reservedBytes: 0,
        usedBytes: 0,
        quotaBytes: 500 * 1024 ** 3,
        createdAt: new Date(),
      });
      await c.members.insertOne({
        _id: id(),
        tripId,
        userId: user._id,
        role: 'Owner',
        aiConsent: true,
      });
      await audit(user._id, 'trip.create', tripId);
      return json({ _id: tripId }, 201);
    }
    if (path[0] === 'trips' && path[1]) {
      const tripId = uuid.parse(path[1]),
        m = await member(user._id, tripId),
        trip = await c.trips.findOne({ _id: tripId });
      if (!trip) throw new HttpError(404, 'Trip not found');
      if (path.length === 2 && method === 'GET')
        return json({ trip, membership: m, albums: await c.albums.find({ tripId }).toArray() });
      if (path.length === 2 && method === 'PATCH') {
        await member(user._id, tripId, ['Owner', 'Admin']);
        const b = z
          .object({
            name: z.string().min(1).max(100).optional(),
            description: z.string().max(2000).optional(),
            archived: z.boolean().optional(),
          })
          .parse(await body(req));
        await c.trips.updateOne({ _id: tripId }, { $set: b });
        return json({ ok: true });
      }
      if (path[2] === 'members' && method === 'GET') {
        const members = await c.members.find({ tripId }).toArray();
        const users = await c.users
          .find(
            { _id: { $in: members.map((m) => m.userId) } },
            { projection: { name: 1, email: 1, image: 1 } },
          )
          .toArray();
        return json({
          members: members.map((m) => ({ ...m, user: users.find((u) => u._id === m.userId) })),
        });
      }
      if (path[2] === 'members' && path[3] && ['PATCH', 'DELETE'].includes(method)) {
        await member(user._id, tripId, ['Owner', 'Admin']);
        const target = await c.members.findOne({ _id: uuid.parse(path[3]), tripId });
        if (!target || target.role === 'Owner')
          throw new HttpError(403, 'Owner membership cannot be changed');
        if (method === 'DELETE') await c.members.deleteOne({ _id: target._id, tripId });
        else {
          const { role } = z
            .object({ role: z.enum(['Admin', 'Contributor', 'Viewer']) })
            .parse(await body(req));
          await c.members.updateOne({ _id: target._id, tripId }, { $set: { role } });
        }
        await audit(user._id, 'membership.update', tripId);
        return json({ ok: true });
      }
      if (path[2] === 'consent' && method === 'POST') {
        const { consent } = z.object({ consent: z.boolean() }).parse(await body(req));
        await c.members.updateOne(
          { _id: m._id },
          { $set: { aiConsent: consent, aiConsentUpdatedAt: new Date() } },
        );
        await c.uploads.updateMany(
          { tripId, userId: user._id, state: 'active' },
          { $set: { aiConsent: consent } },
        );
        await c.media.updateMany(
          { tripId, uploaderId: user._id },
          { $set: { aiConsent: consent } },
        );
        if (!consent) {
          await c.jobs.updateMany(
            {
              tripId,
              state: { $in: ['pending', 'processing', 'failed'] },
              mediaId: {
                $in: (
                  await c.media
                    .find({ tripId, uploaderId: user._id }, { projection: { _id: 1 } })
                    .toArray()
                ).map((m) => m._id),
              },
            },
            { $set: { state: 'cancelled', updatedAt: new Date() } },
          );
        } else {
          const images = await c.media
            .find(
              { tripId, uploaderId: user._id, aiConsent: true, deletedAt: null, mime: /^image\// },
              { projection: { _id: 1 } },
            )
            .limit(1000)
            .toArray();
          if (images.length) {
            await c.jobs.bulkWrite(
              images.map((media) => ({
                updateOne: {
                  filter: { key: `${media._id}:${MODEL_VERSION}` },
                  update: {
                    $setOnInsert: {
                      _id: id(),
                      tripId,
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
            );
            await c.jobs.updateMany(
              { tripId, mediaId: { $in: images.map((m) => m._id) }, state: 'cancelled' },
              {
                $set: {
                  state: 'pending',
                  attempts: 0,
                  leaseUntil: new Date(0),
                  updatedAt: new Date(),
                },
              },
            );
          }
        }
        return json({ ok: true });
      }
      if (path[2] === 'biometrics' && method === 'DELETE') {
        await member(user._id, tripId, ['Owner', 'Admin']);
        const session = (await client()).startSession();
        try {
          await session.withTransaction(async () => {
            await c.trips.updateOne({ _id: tripId }, { $inc: { clusterVersion: 1 } }, { session });
            await c.faces.deleteMany({ tripId }, { session });
            await c.people.deleteMany({ tripId }, { session });
            await c.jobs.updateMany(
              { tripId },
              { $set: { state: 'cancelled', updatedAt: new Date() } },
              { session },
            );
            await c.members.updateMany(
              { tripId },
              { $set: { aiConsent: false, aiConsentUpdatedAt: new Date() } },
              { session },
            );
            await c.media.updateMany({ tripId }, { $set: { aiConsent: false } }, { session });
          });
        } finally {
          await session.endSession();
        }
        await audit(user._id, 'biometrics.delete', tripId);
        return json({ ok: true });
      }
      if (path[2] === 'invitations' && method === 'POST') {
        await member(user._id, tripId, ['Owner', 'Admin']);
        const b = z
          .object({
            email: z
              .email()
              .transform((s) => s.toLowerCase())
              .optional(),
            kind: z.enum(['email', 'link']).optional(),
            role: z.enum(['Contributor', 'Viewer']),
          })
          .parse(await body(req));
        const token = id() + id();
        const kind = b.kind || (b.email ? 'email' : 'link');
        if (kind === 'email' && !b.email)
          throw new HttpError(400, 'Email is required for an email-bound invitation');
        await c.invitations.insertOne({
          _id: id(),
          tripId,
          role: b.role,
          kind,
          ...(kind === 'email' ? { email: b.email } : {}),
          uses: 0,
          createdAt: new Date(),
          tokenHash: hash(token),
          expiresAt: new Date(Date.now() + 7 * 86400000),
        });
        return json({ url: `${process.env.APP_URL}/invite/${token}` });
      }
      if (path[2] === 'invitations' && method === 'GET') {
        await member(user._id, tripId, ['Owner', 'Admin']);
        return json({
          invitations: await c.invitations
            .find(
              { tripId, kind: 'link', expiresAt: { $gt: new Date() }, revokedAt: null },
              { projection: { tokenHash: 0 } },
            )
            .sort({ createdAt: -1 })
            .limit(50)
            .toArray(),
        });
      }
      if (path[2] === 'invitations' && path[3] && method === 'DELETE') {
        await member(user._id, tripId, ['Owner', 'Admin']);
        await c.invitations.updateOne(
          { _id: uuid.parse(path[3]), tripId },
          { $set: { revokedAt: new Date() } },
        );
        await audit(user._id, 'invitation.revoke', tripId);
        return json({ ok: true });
      }
      if (path[2] === 'albums' && method === 'POST') {
        await member(user._id, tripId, [...writeRoles]);
        const b = z.object({ name: z.string().min(1).max(100) }).parse(await body(req));
        const album = { _id: id(), tripId, ...b, createdAt: new Date() };
        await c.albums.insertOne(album);
        return json(album, 201);
      }
      if (path[2] === 'albums' && path[3] && method === 'PATCH') {
        await member(user._id, tripId, [...writeRoles]);
        const b = z.object({ name: z.string().min(1).max(100) }).parse(await body(req));
        await c.albums.updateOne({ _id: uuid.parse(path[3]), tripId }, { $set: b });
        return json({ ok: true });
      }
      if (path[2] === 'selfie-search' && method === 'POST') {
        const b = z
          .object({
            consent: z.literal(true),
            embedding: z.array(z.number().finite().min(-100).max(100)).length(1024),
          })
          .parse(await body(req));
        const people = await c.people.find({ tripId }).limit(1000).toArray();
        const settings = await c.settings.findOne({ _id: 'global' });
        return json({ personId: nearest(b.embedding, people, settings?.threshold || 0.65) });
      }
      if (path[2] === 'faces' && method === 'GET') {
        const personId = uuid.parse(url.searchParams.get('personId'));
        return json({
          faces: await c.faces
            .find({ tripId, personId }, { projection: { embedding: 0 } })
            .limit(200)
            .toArray(),
        });
      }
      if (path[2] === 'people' && path[3] && path[4] === 'correct' && method === 'POST') {
        await member(user._id, tripId, [...writeRoles]);
        const personId = uuid.parse(path[3]);
        const b = z
          .object({
            action: z.enum(['merge', 'split', 'remove']),
            targetId: uuid.optional(),
            faceIds: z.array(uuid).min(1).max(100).optional(),
          })
          .parse(await body(req));
        const session = (await client()).startSession();
        try {
          await session.withTransaction(async () => {
            await c.trips.updateOne({ _id: tripId }, { $inc: { clusterVersion: 1 } }, { session });
            const source = await c.people.findOne({ _id: personId, tripId }, { session });
            if (!source) throw new HttpError(404, 'Person not found');
            if (b.action === 'merge') {
              if (!b.targetId || b.targetId === personId)
                throw new HttpError(400, 'Choose a different person');
              const target = await c.people.findOne({ _id: b.targetId, tripId }, { session });
              if (!target) throw new HttpError(404, 'Target person not found');
              await c.faces.updateMany(
                { tripId, personId },
                { $set: { personId: target._id } },
                { session },
              );
              await c.people.updateOne(
                { _id: target._id, tripId },
                { $inc: { count: source.count }, $set: mergeFaceReferences(target, source) },
                { session },
              );
              await c.people.deleteOne({ _id: personId, tripId }, { session });
            } else {
              if (!b.faceIds?.length) throw new HttpError(400, 'Select face matches');
              const faces = await c.faces
                .find({ _id: { $in: b.faceIds }, tripId, personId }, { session })
                .toArray();
              if (faces.length !== b.faceIds.length)
                throw new HttpError(400, 'Invalid face selection');
              if (b.action === 'remove') {
                await c.faces.deleteMany(
                  { _id: { $in: b.faceIds }, tripId, personId },
                  { session },
                );
              } else {
                const copied = new Uint8Array(faces[0].embedding.value());
                const centroid = unitEmbedding(Array.from(new Float32Array(copied.buffer)));
                const newPerson = {
                  _id: id(),
                  tripId,
                  name: 'Unnamed person',
                  count: faces.length,
                  centroid,
                  centroidSamples: 1,
                  sampleMediaId: faces[0].mediaId,
                  createdAt: new Date(),
                };
                await c.people.insertOne(newPerson, { session });
                await c.faces.updateMany(
                  { _id: { $in: b.faceIds }, tripId, personId },
                  { $set: { personId: newPerson._id } },
                  { session },
                );
              }
              const remaining = await c.faces.countDocuments({ tripId, personId }, { session });
              if (!remaining) await c.people.deleteOne({ _id: personId, tripId }, { session });
              else {
                const first = await c.faces.findOne({ tripId, personId }, { session });
                const copied = new Uint8Array(first!.embedding.value());
                await c.people.updateOne(
                  { _id: personId, tripId },
                  {
                    $set: {
                      count: remaining,
                      sampleMediaId: first!.mediaId,
                      centroid: unitEmbedding(Array.from(new Float32Array(copied.buffer))),
                      centroidSamples: 1,
                    },
                  },
                  { session },
                );
              }
            }
          });
        } finally {
          await session.endSession();
        }
        await audit(user._id, `people.${b.action}`, tripId);
        return json({ ok: true });
      }
      if (path[2] === 'people' && path[3] === 'merge' && method === 'POST') {
        await member(user._id, tripId, [...writeRoles]);
        const input = z
          .object({ targetId: uuid, sourceIds: z.array(uuid).min(1).max(99) })
          .parse(await body(req));
        const result = await mergePeople(tripId, input.targetId, input.sourceIds);
        await audit(user._id, 'people.merge', tripId);
        return json(result);
      }
      if (path[2] === 'people' && method === 'GET') {
        const sign = previewSigner(user._id);
        const people = await peopleWithAvatars(tripId);
        return json({
          canEdit: ['Owner', 'Admin', 'Contributor'].includes(m.role),
          people: await Promise.all(
            people.map(async (person) => ({
              ...person,
              avatar: person.avatar
                ? {
                    ...person.avatar,
                    previewUrl: await sign({
                      _id: person.avatar.mediaId,
                      tripId,
                      thumbnailId: 'available',
                    }),
                  }
                : null,
            })),
          ),
        });
      }
      if (path[2] === 'people' && path[3] && method === 'PATCH') {
        await member(user._id, tripId, [...writeRoles]);
        const { name } = z.object({ name: z.string().min(1).max(80) }).parse(await body(req));
        await c.people.updateOne({ _id: uuid.parse(path[3]), tripId }, { $set: { name } });
        return json({ ok: true });
      }
    }
    if (path[0] === 'invitations' && path[1] && method === 'POST') {
      const response = json(await acceptInvitation(path[1], user));
      response.cookies.delete(INVITE_COOKIE);
      return response;
    }
    if (route === 'media' && method === 'GET') {
      const ids = (await memberships()).map((m) => m.tripId),
        tripId = url.searchParams.get('tripId');
      if (tripId) await member(user._id, tripId);
      const query: Record<string, unknown> = {
        tripId: tripId || { $in: ids },
        deletedAt: url.searchParams.get('trash') === 'true' ? { $ne: null } : null,
      };
      const dateField = url.searchParams.get('sort') === 'capture' ? 'capturedAt' : 'createdAt';
      const cursor = url.searchParams.get('cursor');
      if (cursor) {
        const [date, mid] = JSON.parse(Buffer.from(cursor, 'base64url').toString());
        const when = z.coerce.date().parse(date);
        uuid.parse(mid);
        query.$or = [{ [dateField]: { $lt: when } }, { [dateField]: when, _id: { $lt: mid } }];
      }
      const kind = url.searchParams.get('kind');
      if (kind === 'photo') query.mime = /^image\//;
      if (kind === 'video') query.mime = /^video\//;
      const search = url.searchParams.get('q');
      if (search) {
        const term = z.string().max(100).parse(search);
        query.name = { $regex: term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      }
      const albumId = url.searchParams.get('albumId');
      if (albumId) query.albumId = uuid.parse(albumId);
      const uploader = url.searchParams.get('uploader');
      if (uploader) query.uploaderId = uuid.parse(uploader);
      const personId = url.searchParams.get('personId');
      if (personId) {
        if (!tripId) throw new HttpError(400, 'Trip required');
        query._id = {
          $in: (
            await c.faces
              .find({ tripId, personId: uuid.parse(personId) }, { projection: { mediaId: 1 } })
              .limit(10000)
              .toArray()
          ).map((f) => f.mediaId),
        };
      }
      if (url.searchParams.get('favourites') === 'true')
        query._id = {
          $in: (await c.favourites.find({ userId: user._id }).limit(10000).toArray()).map(
            (f) => f.mediaId,
          ),
        };
      const items = await c.media
        .find(query)
        .sort({ [dateField]: -1, _id: -1 })
        .limit(60)
        .toArray();
      const favs = await c.favourites
        .find({ userId: user._id, mediaId: { $in: items.map((m) => m._id) } })
        .toArray();
      const last = items.at(-1);
      const sign = previewSigner(user._id);
      return json({
        items: await Promise.all(
          items.map(async (m) => ({
            ...m,
            favourite: favs.some((f) => f.mediaId === m._id),
            previewUrl:
              !m.deletedAt && m.mime.startsWith('video/') && !m.thumbnailId
                ? `/api/media/${m._id}/poster`
                : !m.deletedAt && (m.thumbnailId || m.mime.startsWith('image/'))
                  ? await sign(m)
                  : undefined,
          })),
        ),
        cursor:
          items.length === 60 && last
            ? Buffer.from(JSON.stringify([last[dateField] || last.createdAt, last._id])).toString(
                'base64url',
              )
            : null,
      });
    }
    if (path[0] === 'media' && path[1]) {
      const media = await c.media.findOne({ _id: uuid.parse(path[1]) });
      if (!media) throw new HttpError(404, 'Media not found');
      await member(user._id, media.tripId);
      if (path[2] === 'poster' && method === 'GET') {
        if (media.deletedAt || !media.mime.startsWith('video/'))
          throw new HttpError(404, 'Video not found');
        const poster = await videoPoster(media.driveId);
        return new Response(new Uint8Array(poster.bytes).buffer, {
          headers: {
            'Content-Type': poster.mime,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      if (path[2] === 'thumbnail' && method === 'POST') {
        if (media.uploaderId !== user._id || media.deletedAt)
          throw new HttpError(403, 'Access denied');
        if (
          req.headers.get('content-type') !== 'image/jpeg' ||
          Number(req.headers.get('content-length')) > 400000
        )
          throw new HttpError(413, 'Invalid thumbnail');
        const thumbnailBytes = await boundedBody(req, 400000);
        const buffer = thumbnailBytes.buffer as ArrayBuffer;
        if (
          buffer.byteLength > 400000 ||
          !validSignature(new Uint8Array(buffer).subarray(0, 32), 'image/jpeg')
        )
          throw new HttpError(400, 'Invalid thumbnail');
        const trip = await c.trips.findOne({ _id: media.tripId });
        if (!trip) throw new HttpError(404, 'Trip missing');
        const boundary = id();
        const metadata = JSON.stringify({
          name: `${media._id}.jpg`,
          parents: [trip.folders.Thumbnails],
        });
        const uploadBody = new Blob([
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: image/jpeg\r\n\r\n`,
          buffer,
          `\r\n--${boundary}--`,
        ]);
        const result = await fetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${await accessToken()}`,
              'content-type': `multipart/related; boundary=${boundary}`,
            },
            body: uploadBody,
          },
        );
        if (!result.ok) throw new HttpError(502, 'Thumbnail storage failed');
        const file = await result.json();
        const dimensions = z
          .object({
            width: z.number().int().positive().max(100000),
            height: z.number().int().positive().max(100000),
          })
          .safeParse({
            width: Number(req.headers.get('x-image-width')),
            height: Number(req.headers.get('x-image-height')),
          });
        await c.media.updateOne(
          { _id: media._id },
          { $set: { thumbnailId: file.id, ...(dimensions.success ? dimensions.data : {}) } },
        );
        return json({ ok: true });
      }
      if (path[2] === 'access' && method === 'GET') {
        if (media.deletedAt) throw new HttpError(404, 'Media deleted');
        const operation = url.searchParams.get('thumbnail') === 'true' ? 'thumbnail' : 'original';
        const token = await transferToken({
          sub: user._id,
          tripId: media.tripId,
          fileId: media._id,
          operation,
        });
        return json({ url: `${process.env.CLOUDFLARE_WORKER_URL}/media?token=${token}` });
      }
      if (method === 'PATCH') {
        const b = z
          .object({
            favourite: z.boolean().optional(),
            deleted: z.boolean().optional(),
            albumId: uuid.nullable().optional(),
          })
          .parse(await body(req));
        if (b.favourite !== undefined) {
          if (b.favourite)
            await c.favourites.updateOne(
              { userId: user._id, mediaId: media._id },
              { $setOnInsert: { _id: id() } },
              { upsert: true },
            );
          else await c.favourites.deleteOne({ userId: user._id, mediaId: media._id });
        }
        if (b.deleted !== undefined || b.albumId !== undefined) {
          await member(user._id, media.tripId, [...writeRoles]);
          if (media.uploaderId !== user._id)
            await member(user._id, media.tripId, ['Owner', 'Admin']);
          if (b.albumId && !(await c.albums.findOne({ _id: b.albumId, tripId: media.tripId })))
            throw new HttpError(400, 'Invalid album');
          await c.media.updateOne(
            { _id: media._id },
            {
              $set: {
                ...(b.deleted !== undefined ? { deletedAt: b.deleted ? new Date() : null } : {}),
                ...(b.albumId !== undefined ? { albumId: b.albumId || undefined } : {}),
              },
            },
          );
          await audit(user._id, b.deleted ? 'media.trash' : 'media.update', media.tripId);
        }
        return json({ ok: true });
      }
    }
    if (route === 'uploads' && method === 'GET')
      return json({
        uploads: await c.uploads
          .find({ userId: user._id, state: 'active' }, { projection: { sessionEncrypted: 0 } })
          .limit(100)
          .toArray(),
      });
    if (route === 'uploads' && method === 'POST') {
      const b = uploadSchema.parse(await body(req));
      const uploadMembership = await member(user._id, b.tripId, [...writeRoles]);
      b.aiConsent = uploadConsent(b.aiConsent, uploadMembership.aiConsent, b.aiConsentExplicit);
      const settings = await c.settings.findOne({ _id: 'global' });
      if (settings?.uploadsEnabled === false) throw new HttpError(403, 'Uploads disabled');
      if (!allowedFile(b.name, b.mime)) throw new HttpError(400, 'Unsupported file type');
      if (b.size > Number(process.env.MAX_UPLOAD_SIZE_GB || 20) * 1024 ** 3)
        throw new HttpError(413, 'File exceeds configured limit');
      if (await c.media.findOne({ tripId: b.tripId, sha256: b.sha256 }))
        throw new HttpError(409, 'Exact duplicate already exists', 'DUPLICATE_FILE');
      const trip = await c.trips.findOneAndUpdate(
        {
          _id: b.tripId,
          archived: false,
          $expr: { $lte: [{ $add: ['$usedBytes', '$reservedBytes', b.size] }, '$quotaBytes'] },
        },
        { $inc: { reservedBytes: b.size } },
        { returnDocument: 'after' },
      );
      if (!trip) throw new HttpError(409, 'Trip archived or quota exceeded');
      try {
        const storageQuota = await (await drive('about?fields=storageQuota')).json();
        if (
          storageQuota.storageQuota.limit &&
          Number(storageQuota.storageQuota.limit) - Number(storageQuota.storageQuota.usage) < b.size
        )
          throw new HttpError(409, 'Drive storage full');
        const driveId = await generatedId(),
          session = await beginUpload(
            { ...b, driveId },
            trip.folders[
              b.mime.startsWith('image/')
                ? 'Photos'
                : b.mime.startsWith('video/')
                  ? 'Videos'
                  : 'Other'
            ],
          );
        const upload = {
          _id: id(),
          ...b,
          userId: user._id,
          driveId,
          sessionEncrypted: encrypt(session),
          state: 'active' as const,
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + 6 * 86400000),
        };
        await c.uploads.insertOne(upload);
        return json({ _id: upload._id }, 201);
      } catch (e) {
        await c.trips.updateOne({ _id: b.tripId }, { $inc: { reservedBytes: -b.size } });
        throw e;
      }
    }
    if (path[0] === 'uploads' && path[1]) {
      const u = await c.uploads.findOne({ _id: uuid.parse(path[1]), userId: user._id });
      if (!u) throw new HttpError(404, 'Upload not found');
      await member(user._id, u.tripId, [...writeRoles]);
      if (path[2] === 'access' && method === 'POST') {
        if (u.state !== 'active' || u.expiresAt < new Date())
          throw new HttpError(410, 'Upload expired; cancel and restart');
        const token = await transferToken({
          sub: user._id,
          tripId: u.tripId,
          fileId: u.driveId,
          operation: 'upload',
          uploadId: u._id,
          size: u.size,
        });
        const status = await transferToken({
          sub: user._id,
          tripId: u.tripId,
          fileId: u.driveId,
          operation: 'status',
          uploadId: u._id,
          size: u.size,
        });
        return json({
          uploadUrl: `${process.env.CLOUDFLARE_WORKER_URL}/upload`,
          statusUrl: `${process.env.CLOUDFLARE_WORKER_URL}/status`,
          token,
          statusToken: status,
        });
      }
      if (method === 'DELETE') {
        const session = (await client()).startSession();
        try {
          await session.withTransaction(async () => {
            const changed = await c.uploads.updateOne(
              { _id: u._id, state: 'active' },
              { $set: { state: 'cancelled' } },
              { session },
            );
            if (changed.modifiedCount) {
              await c.trips.updateOne(
                { _id: u.tripId },
                { $inc: { reservedBytes: -u.size } },
                { session },
              );
            }
          });
        } finally {
          await session.endSession();
        }
        if (u.state === 'active')
          try {
            await fetch(safeSession(decrypt(u.sessionEncrypted)), { method: 'DELETE' });
          } catch {}
        return json({ ok: true });
      }
      if (path[2] === 'complete' && method === 'POST') {
        if (u.state === 'complete') return json({ _id: u._id });
        if (u.state !== 'active') throw new HttpError(409, 'Upload inactive');
        const file = await (
          await drive(
            `files/${encodeURIComponent(u.driveId)}?fields=id,size,md5Checksum,mimeType,trashed`,
          )
        ).json();
        if (file.trashed || Number(file.size) !== u.size || file.md5Checksum !== u.md5)
          throw new HttpError(409, 'Original size or checksum verification failed');
        const first = await drive(`files/${encodeURIComponent(u.driveId)}?alt=media`, {
          headers: { Range: 'bytes=0-31' },
        });
        if (first.status !== 206) {
          await first.body?.cancel();
          throw new HttpError(502, 'Storage did not honor validation range');
        }
        const bytes = new Uint8Array(await first.arrayBuffer());
        if (!validSignature(bytes, u.mime)) {
          await drive(`files/${encodeURIComponent(u.driveId)}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ trashed: true }),
          });
          throw new HttpError(400, 'File signature does not match type');
        }
        const session = (await client()).startSession();
        try {
          await session.withTransaction(async () => {
            const active = await c.uploads.findOneAndUpdate(
              { _id: u._id, state: 'active' },
              { $set: { state: 'complete' } },
              { session, returnDocument: 'before' },
            );
            if (!active) return;
            await c.media.insertOne(
              {
                _id: u._id,
                tripId: u.tripId,
                uploaderId: user._id,
                name: u.name,
                mime: u.mime,
                size: u.size,
                driveId: u.driveId,
                sha256: u.sha256,
                md5: u.md5,
                aiConsent: active.aiConsent,
                capturedAt: u.capturedAt || new Date(),
                width: u.width,
                height: u.height,
                latitude: u.latitude,
                longitude: u.longitude,
                createdAt: new Date(),
                deletedAt: null,
              },
              { session },
            );
            await c.trips.updateOne(
              { _id: u.tripId },
              { $inc: { reservedBytes: -u.size, usedBytes: u.size } },
              { session },
            );
            if (u.mime.startsWith('image/') && active.aiConsent)
              await c.jobs.updateOne(
                { key: `${u._id}:${MODEL_VERSION}` },
                {
                  $setOnInsert: {
                    _id: id(),
                    tripId: u.tripId,
                    mediaId: u._id,
                    modelVersion: MODEL_VERSION,
                    state: 'pending',
                    attempts: 0,
                    leaseUntil: new Date(0),
                    createdAt: new Date(),
                    updatedAt: new Date(),
                  },
                },
                { session, upsert: true },
              );
          });
        } finally {
          await session.endSession();
        }
        await audit(user._id, 'upload.complete', u.tripId);
        return json({ _id: u._id });
      }
    }
    if (route === 'processing/bootstrap' && method === 'POST') {
      if (process.env.AI_ENABLED !== 'true' || user.aiProcessingEnabled === false)
        throw new HttpError(403, 'Automatic processing disabled');
      if ((await c.settings.findOne({ _id: 'global' }))?.aiEnabled === false)
        throw new HttpError(403, 'Processing paused');
      return json(await enqueueConsentedPhotos(user._id));
    }
    if (route === 'jobs/claim' && method === 'POST') {
      if (process.env.AI_ENABLED !== 'true') throw new HttpError(403, 'AI disabled');
      if (user.aiProcessingEnabled === false)
        throw new HttpError(403, 'Automatic processing disabled');
      const { workerId } = z.object({ workerId: uuid }).parse(await body(req));
      const settings = await c.settings.findOne({ _id: 'global' });
      if (settings?.aiEnabled === false) throw new HttpError(403, 'Processing paused');
      return json(await acquireJob(user._id, workerId));
    }
    if (path[0] === 'jobs' && path[1] && method === 'POST') {
      const b = z
        .object({
          workerId: uuid,
          action: z.enum(['heartbeat', 'complete', 'fail', 'release', 'skip']),
          faces: z
            .array(
              z.object({
                embedding: z.array(z.number().finite().min(-100).max(100)).length(1024),
                box: z.array(z.number().finite().min(0).max(100000)).length(4),
                score: z.number().min(0).max(1),
              }),
            )
            .max(40)
            .optional(),
        })
        .parse(await body(req));
      const job = await c.jobs.findOne({
        _id: uuid.parse(path[1]),
        workerId: b.workerId,
        userId: user._id,
        state: 'processing',
        leaseUntil: { $gt: new Date() },
      });
      if (!job) throw new HttpError(409, 'Job lease lost');
      await member(user._id, job.tripId);
      if (b.action === 'release') {
        await c.jobs.updateOne(
          {
            _id: job._id,
            workerId: b.workerId,
            userId: user._id,
            state: 'processing',
            leaseUntil: { $gt: new Date() },
          },
          {
            $set: { state: 'pending', leaseUntil: new Date(0), updatedAt: new Date() },
            $unset: { workerId: '', userId: '' },
            $inc: { attempts: -1 },
          },
        );
        return json({ ok: true });
      }
      if (user.aiProcessingEnabled === false)
        throw new HttpError(403, 'Automatic processing disabled');
      if (!(await c.media.findOne({ _id: job.mediaId, aiConsent: true, deletedAt: null })))
        throw new HttpError(403, 'Source consent withdrawn');
      if (b.action === 'heartbeat') {
        await c.jobs.updateOne(
          { _id: job._id, workerId: b.workerId, state: 'processing' },
          { $set: { leaseUntil: new Date(Date.now() + 120000), updatedAt: new Date() } },
        );
        return json({ ok: true });
      }
      if (b.action === 'fail') {
        await c.jobs.updateOne(
          { _id: job._id, workerId: b.workerId, state: 'processing' },
          { $set: { state: 'failed', updatedAt: new Date() } },
        );
        return json({ ok: true });
      }
      if (b.action === 'skip') {
        await c.jobs.updateOne(
          { _id: job._id, workerId: b.workerId, state: 'processing' },
          { $set: { state: 'skipped', updatedAt: new Date() } },
        );
        return json({ ok: true });
      }
      const session = (await client()).startSession();
      try {
        await session.withTransaction(async () => {
          await c.trips.updateOne(
            { _id: job.tripId },
            { $inc: { clusterVersion: 1 } },
            { session },
          );
          const active = await c.jobs.findOne(
            {
              _id: job._id,
              workerId: b.workerId,
              state: 'processing',
              leaseUntil: { $gt: new Date() },
            },
            { session },
          );
          if (!active) throw new HttpError(409, 'Job lease lost');
          if (
            !(await c.media.findOne(
              { _id: job.mediaId, aiConsent: true, deletedAt: null },
              { session },
            ))
          )
            throw new HttpError(403, 'Consent withdrawn');
          const people = await c.people
            .find({ tripId: job.tripId }, { session })
            .limit(1000)
            .toArray();
          const settings = await c.settings.findOne({ _id: 'global' }, { session });
          for (const face of b.faces || []) {
            if (face.score < 0.6) continue;
            let personId = nearest(face.embedding, people, settings?.threshold || 0.65);
            if (!personId) {
              personId = id();
              const person = {
                _id: personId,
                tripId: job.tripId,
                name: 'Unnamed person',
                centroid: unitEmbedding(face.embedding),
                centroidSamples: 1,
                count: 1,
                sampleMediaId: job.mediaId,
                createdAt: new Date(),
              };
              people.push(person);
              await c.people.insertOne(person, { session });
            } else {
              const person = people.find((candidate) => candidate._id === personId)!;
              const reference = updateFaceReference(person, face.embedding);
              await c.people.updateOne(
                { _id: personId, tripId: job.tripId },
                { $inc: { count: 1 }, $set: reference },
                { session },
              );
              Object.assign(person, reference);
              person.count++;
            }
            await c.faces.insertOne(
              {
                _id: id(),
                tripId: job.tripId,
                mediaId: job.mediaId,
                personId,
                embedding: new Binary(Buffer.from(new Float32Array(face.embedding).buffer)),
                box: face.box,
                score: face.score,
              },
              { session },
            );
          }
          await c.jobs.updateOne(
            { _id: job._id },
            { $set: { state: 'completed', updatedAt: new Date() } },
            { session },
          );
        });
      } finally {
        await session.endSession();
      }
      return json({ ok: true });
    }
    if (route === 'admin' && method === 'GET') {
      admin(user.role);
      const trips = await c.trips.find({}).toArray();
      const states = await c.jobs
        .aggregate([{ $group: { _id: '$state', count: { $sum: 1 } } }])
        .toArray();
      return json({
        trips,
        users: await c.users
          .find({}, { projection: { email: 1, name: 1, image: 1, role: 1, disabled: 1 } })
          .limit(500)
          .toArray(),
        totalMedia: await c.media.countDocuments({}),
        photos: await c.media.countDocuments({ mime: /^image\// }),
        videos: await c.media.countDocuments({ mime: /^video\// }),
        faces: await c.faces.countDocuments({}),
        people: await c.people.countDocuments({}),
        jobs: states,
        activeDevices: await c.jobs.distinct('workerId', {
          state: 'processing',
          leaseUntil: { $gt: new Date() },
        }),
        settings: await c.settings.findOne({ _id: 'global' }),
        activity: await c.audit.find({}).sort({ createdAt: -1 }).limit(30).toArray(),
      });
    }
    if (route === 'admin/storage' && method === 'GET') {
      admin(user.role);
      return json(await (await drive('about?fields=storageQuota')).json());
    }
    if (route === 'admin/quota' && method === 'PATCH') {
      admin(user.role);
      const b = z
        .object({
          tripId: uuid,
          quotaBytes: z
            .number()
            .int()
            .positive()
            .max(5 * 1024 ** 4),
        })
        .parse(await body(req));
      const changed = await c.trips.updateOne(
        {
          _id: b.tripId,
          $expr: { $lte: [{ $add: ['$usedBytes', '$reservedBytes'] }, b.quotaBytes] },
        },
        { $set: { quotaBytes: b.quotaBytes } },
      );
      if (!changed.matchedCount)
        throw new HttpError(409, 'Quota cannot be below stored and reserved bytes');
      await audit(user._id, 'quota.update', b.tripId);
      return json({ ok: true });
    }
    if (route === 'admin/reconcile' && method === 'POST') {
      admin(user.role);
      const expired = await c.uploads
        .find({ state: 'active', expiresAt: { $lt: new Date() } })
        .limit(50)
        .toArray();
      let released = 0;
      for (const upload of expired) {
        const session = (await client()).startSession();
        try {
          await session.withTransaction(async () => {
            const record = await c.uploads.findOneAndUpdate(
              { _id: upload._id, state: 'active' },
              { $set: { state: 'cancelled' } },
              { session, returnDocument: 'before' },
            );
            if (record) {
              await c.trips.updateOne(
                { _id: record.tripId },
                { $inc: { reservedBytes: -record.size } },
                { session },
              );
              released++;
            }
          });
        } finally {
          await session.endSession();
        }
      }
      await audit(user._id, 'uploads.expired.release');
      return json({ released, more: expired.length === 50 });
    }
    if (route === 'admin/settings' && method === 'PATCH') {
      admin(user.role);
      const b = z
        .object({
          uploadsEnabled: z.boolean().optional(),
          aiEnabled: z.boolean().optional(),
          threshold: z.number().min(0.4).max(0.95).optional(),
        })
        .parse(await body(req));
      await c.settings.updateOne({ _id: 'global' }, { $set: b }, { upsert: true });
      await audit(user._id, 'settings.update');
      return json({ ok: true });
    }
    if (route === 'admin/retry' && method === 'POST') {
      admin(user.role);
      await c.jobs.updateMany(
        { state: 'failed', attempts: { $lt: 3 } },
        { $set: { state: 'pending', leaseUntil: new Date(0), updatedAt: new Date() } },
      );
      return json({ ok: true });
    }
    if (route === 'admin/user' && method === 'PATCH') {
      if (user.role !== 'Owner') throw new HttpError(403, 'Owner required');
      const b = z.object({ userId: uuid, disabled: z.boolean() }).parse(await body(req));
      if (b.userId === user._id) throw new HttpError(400, 'Cannot disable yourself');
      await c.users.updateOne(
        { _id: b.userId },
        { $set: { disabled: b.disabled }, $inc: { sessionVersion: 1 } },
      );
      return json({ ok: true });
    }
    throw new HttpError(404, 'Endpoint not found');
  } catch (e) {
    if (e instanceof RateLimitError) {
      console.warn('API rate limit exceeded', {
        scope: e.scope,
        path: new URL(req.url).pathname,
        retryAfter: e.retryAfter,
      });
      const response = json({ error: e.message, code: e.code, retryAfter: e.retryAfter }, 429);
      response.headers.set('Retry-After', String(e.retryAfter));
      return response;
    }
    if (e && typeof e === 'object' && 'code' in e && e.code === 11000)
      return json({ error: 'An exact duplicate or active upload already exists.' }, 409);
    if (e instanceof HttpError)
      return json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, e.status);
    if (e instanceof z.ZodError && new URL(req.url).pathname === '/api/uploads') {
      const fields = [...new Set(e.issues.map((issue) => String(issue.path[0] || 'request')))];
      return json(
        {
          error: `Invalid upload request: ${fields.join(', ')}. Reselect the file and try again.`,
          code: 'INVALID_UPLOAD_METADATA',
          fields,
        },
        400,
      );
    }
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return json({ error: 'Invalid request' }, 400);
    if (e instanceof Error && e.message === 'CONFIGURATION_REQUIRED')
      return json({ error: 'Server configuration required. See deployment instructions.' }, 503);
    console.error('API request failed', e instanceof Error ? e.name : 'UnknownError');
    return json({ error: 'Operation failed. Check server configuration and try again.' }, 500);
  }
}
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
