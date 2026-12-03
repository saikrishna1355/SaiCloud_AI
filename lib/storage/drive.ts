import { decrypt } from '@/lib/security/crypto';
import { HttpError } from '@/lib/security/errors';
let cached: { token: string; until: number } | undefined;
export function ownerRefreshToken() {
  const encrypted = process.env.GOOGLE_DRIVE_REFRESH_TOKEN;
  if (!encrypted)
    throw new HttpError(503, 'Drive is not connected. Configure GOOGLE_DRIVE_REFRESH_TOKEN.');
  if (encrypted.startsWith('1//'))
    throw new HttpError(
      503,
      'GOOGLE_DRIVE_REFRESH_TOKEN must be encrypted with CREDENTIAL_ENCRYPTION_KEY before saving it in Vercel.',
    );
  try {
    return decrypt(encrypted);
  } catch {
    throw new HttpError(
      503,
      'Drive credentials cannot be decrypted. Use the encrypted refresh token and its matching base64 32-byte CREDENTIAL_ENCRYPTION_KEY, then redeploy.',
    );
  }
}
async function storageFailure(response: Response): Promise<never> {
  let reason = '';
  try {
    const body = await response.json();
    reason = body?.error?.errors?.[0]?.reason || '';
  } catch {}
  if (response.status === 404)
    throw new HttpError(
      503,
      'The configured Drive folder or file is unavailable to the storage OAuth client. Check GOOGLE_DRIVE_ROOT_FOLDER_ID and authorise it with the same Drive client.',
    );
  if (response.status === 401)
    throw new HttpError(
      503,
      'Google Drive authorization expired. Reconnect the storage owner account.',
    );
  if (response.status === 403) {
    if (reason === 'accessNotConfigured')
      throw new HttpError(503, 'Enable the Google Drive API in the storage OAuth client project.');
    if (reason === 'storageQuotaExceeded')
      throw new HttpError(409, 'The storage owner Google Drive is full.');
    throw new HttpError(
      503,
      'Google Drive denied access. Check the storage OAuth scope and folder permissions.',
    );
  }
  if (response.status === 429)
    throw new HttpError(503, 'Google Drive is rate limiting requests. Wait and try again.');
  throw new HttpError(502, 'Google Drive could not complete the storage request. Try again.');
}
export async function accessToken() {
  if (cached && cached.until > Date.now()) return cached.token;
  if (!process.env.GOOGLE_DRIVE_CLIENT_ID || !process.env.GOOGLE_DRIVE_CLIENT_SECRET)
    throw new HttpError(503, 'Configure the separate storage-owner Google Drive OAuth client.');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: ownerRefreshToken(),
      client_id: process.env.GOOGLE_DRIVE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_DRIVE_CLIENT_SECRET || '',
    }),
    cache: 'no-store',
  });
  if (!r.ok)
    throw new HttpError(
      503,
      'Google rejected the storage credentials. Check that the refresh token belongs to GOOGLE_DRIVE_CLIENT_ID, or reconnect the storage owner account.',
    );
  const b = await r.json();
  if (typeof b.access_token !== 'string' || !Number.isFinite(b.expires_in) || b.expires_in <= 120)
    throw new HttpError(502, 'Google returned an invalid storage authorization response.');
  cached = { token: b.access_token, until: Date.now() + (b.expires_in - 120) * 1000 };
  return cached.token;
}
export async function drive(path: string, init: RequestInit = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`https://www.googleapis.com/drive/v3/${path}`, {
      ...init,
      headers: {
        ...Object.fromEntries(new Headers(init.headers)),
        Authorization: `Bearer ${await accessToken()}`,
      },
      cache: 'no-store',
    });
    if (r.ok) return r;
    if (![429, 500, 502, 503, 504].includes(r.status) || attempt === 3) return storageFailure(r);
    await new Promise((r) => setTimeout(r, 250 * 2 ** attempt + Math.random() * 100));
  }
  throw Error('Storage unavailable');
}
export async function folder(name: string, parent: string) {
  const r = await drive('files?fields=id', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parent],
    }),
  });
  return (await r.json()).id as string;
}
export async function tripFolders(tripId: string) {
  const root = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
  if (!root)
    throw new HttpError(
      503,
      'Configure GOOGLE_DRIVE_ROOT_FOLDER_ID using the private Trips folder created by the storage setup utility.',
    );
  const metadata = await (
    await drive(
      `files/${encodeURIComponent(root)}?fields=mimeType,trashed,capabilities(canAddChildren)`,
    )
  ).json();
  if (
    metadata.mimeType !== 'application/vnd.google-apps.folder' ||
    metadata.trashed ||
    metadata.capabilities?.canAddChildren !== true
  )
    throw new HttpError(
      503,
      'The configured Drive root must be a writable, untrashed folder owned or authorised by the storage OAuth client.',
    );
  const trip = await folder(tripId, root),
    originals = await folder('Originals', trip);
  const names = ['Photos', 'Videos', 'Other', 'Thumbnails', 'Previews'];
  const ids = await Promise.all(
    names.map((n) => folder(n, ['Photos', 'Videos', 'Other'].includes(n) ? originals : trip)),
  );
  return Object.fromEntries(names.map((n, i) => [n, ids[i]]));
}
export function safeSession(value: string) {
  const u = new URL(value);
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    u.hostname !== 'www.googleapis.com' ||
    u.pathname !== '/upload/drive/v3/files' ||
    !u.searchParams.get('upload_id')
  )
    throw Error('Invalid storage session');
  return u.toString();
}
export async function beginUpload(
  file: { name: string; mime: string; size: number; driveId: string },
  parent: string,
) {
  const r = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size,md5Checksum,mimeType',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await accessToken()}`,
        'content-type': 'application/json',
        'X-Upload-Content-Type': file.mime,
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify({ id: file.driveId, name: file.name, parents: [parent] }),
    },
  );
  if (!r.ok || !r.headers.get('location')) throw Error('Could not create upload session');
  return safeSession(r.headers.get('location')!);
}
export async function generatedId() {
  return (await (await drive('files/generateIds?count=1&space=drive&type=files')).json())
    .ids[0] as string;
}
