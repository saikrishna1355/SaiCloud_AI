export type Role = 'Owner' | 'Admin' | 'Contributor' | 'Viewer';
export interface User {
  _id: string;
  email: string;
  name: string;
  image?: string;
  role: Role;
  disabled?: boolean;
  sessionVersion: number;
  createdAt: Date;
  aiProcessingEnabled?: boolean;
}
export interface Trip {
  _id: string;
  name: string;
  description: string;
  startDate?: string;
  endDate?: string;
  archived: boolean;
  ownerId: string;
  folders: Record<string, string>;
  createdAt: Date;
  reservedBytes: number;
  usedBytes: number;
  quotaBytes: number;
  lockUntil?: Date;
  clusterVersion?: number;
}
export interface Member {
  _id: string;
  tripId: string;
  userId: string;
  role: Role;
  aiConsent: boolean;
  aiConsentUpdatedAt?: Date;
}
export interface Invitation {
  _id: string;
  tokenHash: string;
  tripId: string;
  email?: string;
  kind?: 'email' | 'link';
  role: 'Contributor' | 'Viewer';
  expiresAt: Date;
  acceptedAt?: Date;
  acceptedBy?: string;
  revokedAt?: Date | null;
  uses?: number;
  createdAt?: Date;
}
export interface Media {
  _id: string;
  tripId: string;
  uploaderId: string;
  name: string;
  mime: string;
  size: number;
  driveId: string;
  sha256: string;
  md5?: string;
  createdAt: Date;
  capturedAt?: Date;
  width?: number;
  height?: number;
  deletedAt?: Date | null;
  albumId?: string;
  aiConsent: boolean;
  thumbnailId?: string;
  latitude?: number;
  longitude?: number;
}
export interface Upload {
  capturedAt?: Date;
  width?: number;
  height?: number;
  latitude?: number;
  longitude?: number;
  _id: string;
  tripId: string;
  userId: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  md5: string;
  sessionEncrypted: string;
  driveId: string;
  state: 'active' | 'complete' | 'cancelled';
  expiresAt: Date;
  createdAt: Date;
  aiConsent: boolean;
}
export interface Job {
  _id: string;
  tripId: string;
  mediaId: string;
  modelVersion: string;
  key: string;
  state: 'pending' | 'processing' | 'completed' | 'failed' | 'skipped' | 'cancelled';
  attempts: number;
  workerId?: string;
  userId?: string;
  leaseUntil: Date;
  createdAt: Date;
  updatedAt: Date;
}
export interface Person {
  _id: string;
  tripId: string;
  name: string;
  createdAt: Date;
  centroid: number[];
  centroidSamples?: number;
  count: number;
  sampleMediaId: string;
}
export interface Face {
  _id: string;
  tripId: string;
  mediaId: string;
  personId: string;
  embedding: import('mongodb').Binary;
  box: number[];
  score: number;
}
export interface Album {
  _id: string;
  tripId: string;
  name: string;
  createdAt: Date;
}
export interface Favourite {
  _id: string;
  userId: string;
  mediaId: string;
}
export interface Audit {
  _id: string;
  userId: string;
  action: string;
  tripId?: string;
  createdAt: Date;
}
export interface Settings {
  _id: string;
  uploadsEnabled: boolean;
  aiEnabled: boolean;
  threshold: number;
}
export interface SessionRecord {
  _id: string;
  userId: string;
  version: number;
  expiresAt: Date;
}
