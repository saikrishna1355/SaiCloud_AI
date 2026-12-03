import { decrypt } from '@/lib/security/crypto';
let cached: { token: string; until: number } | undefined;
export async function accessToken() {
  if (cached && cached.until > Date.now()) return cached.token;
  if (!process.env.GOOGLE_DRIVE_REFRESH_TOKEN) throw Error('CONFIGURATION_REQUIRED');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: decrypt(process.env.GOOGLE_DRIVE_REFRESH_TOKEN),
      client_id: process.env.GOOGLE_DRIVE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_DRIVE_CLIENT_SECRET || '',
    }),
    cache: 'no-store',
  });
  if (!r.ok) throw Error('Storage authorization failed');
  const b = await r.json();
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
    if (![429, 500, 502, 503, 504].includes(r.status) || attempt === 3)
      throw Error(`Storage request failed (${r.status})`);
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
  if (!root) throw Error('CONFIGURATION_REQUIRED');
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
