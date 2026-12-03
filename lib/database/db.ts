import { MongoClient } from 'mongodb';
import type {
  User,
  Trip,
  Member,
  Invitation,
  Media,
  Upload,
  Job,
  Person,
  Face,
  Album,
  Favourite,
  Audit,
  Settings,
  SessionRecord,
} from '@/models/types';
let connection: Promise<MongoClient> | undefined;
export async function client() {
  await database();
  return connection!;
}
export async function database() {
  if (!process.env.MONGODB_URI) throw new Error('CONFIGURATION_REQUIRED');
  connection ??= new MongoClient(process.env.MONGODB_URI, {
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 5000,
  })
    .connect()
    .catch((error) => {
      connection = undefined;
      throw error;
    });
  return (await connection).db(process.env.MONGODB_DB || 'saicloud');
}
export async function collections() {
  const d = await database();
  return {
    users: d.collection<User>('users'),
    trips: d.collection<Trip>('trips'),
    members: d.collection<Member>('trip_members'),
    invitations: d.collection<Invitation>('invitations'),
    media: d.collection<Media>('media'),
    uploads: d.collection<Upload>('upload_sessions'),
    jobs: d.collection<Job>('processing_jobs'),
    people: d.collection<Person>('people'),
    faces: d.collection<Face>('faces'),
    albums: d.collection<Album>('albums'),
    favourites: d.collection<Favourite>('favourites'),
    audit: d.collection<Audit>('audit_logs'),
    settings: d.collection<Settings>('application_settings'),
    sessions: d.collection<SessionRecord>('sessions'),
  };
}
export async function indexes() {
  const c = await collections();
  await Promise.all([
    c.users.createIndex({ email: 1 }, { unique: true }),
    c.members.createIndex({ tripId: 1, userId: 1 }, { unique: true }),
    c.members.createIndex({ userId: 1 }),
    c.invitations.createIndex({ tokenHash: 1 }, { unique: true }),
    c.invitations.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.media.createIndex({ driveId: 1 }, { unique: true }),
    c.media.createIndex({ tripId: 1, sha256: 1 }, { unique: true }),
    c.media.createIndex({ tripId: 1, createdAt: -1, _id: -1 }),
    c.media.createIndex({ tripId: 1, capturedAt: -1 }),
    c.media.createIndex({ uploaderId: 1 }),
    c.uploads.createIndex({ userId: 1, state: 1 }),
    c.uploads.createIndex({ tripId: 1, sha256: 1, state: 1 }),
    c.uploads.createIndex(
      { tripId: 1, sha256: 1 },
      {
        unique: true,
        partialFilterExpression: { state: 'active' },
        name: 'unique_active_checksum',
      },
    ),
    c.media.createIndex({ tripId: 1, albumId: 1, createdAt: -1 }),
    c.jobs.createIndex({ key: 1 }, { unique: true }),
    c.jobs.createIndex({ tripId: 1, state: 1, leaseUntil: 1 }),
    c.faces.createIndex({ tripId: 1, personId: 1 }),
    c.faces.createIndex({ mediaId: 1 }),
    c.people.createIndex({ tripId: 1 }),
    c.albums.createIndex({ tripId: 1 }),
    c.favourites.createIndex({ userId: 1, mediaId: 1 }, { unique: true }),
    c.audit.createIndex({ createdAt: 1 }, { expireAfterSeconds: 2592000 }),
    c.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}
