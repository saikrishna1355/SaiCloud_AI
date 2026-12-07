import { drive, accessToken } from './drive';
import { HttpError } from '@/lib/security/errors';
import { boundedBody } from '@/lib/security/body';
import { validSignature } from '@/lib/uploads/validation';

export function safePosterUrl(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !url.hostname.endsWith('.googleusercontent.com')
  )
    throw new HttpError(502, 'Invalid video poster source');
  return url.href;
}
export async function videoPoster(driveId: string) {
  const metadata = await (
    await drive(`files/${encodeURIComponent(driveId)}?fields=thumbnailLink`)
  ).json();
  if (!metadata.thumbnailLink)
    throw new HttpError(404, 'Video poster is still being prepared or unavailable.');
  const response = await fetch(safePosterUrl(metadata.thumbnailLink), {
    headers: { Authorization: `Bearer ${await accessToken()}` },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new HttpError(502, 'Video poster unavailable');
  }
  const mime = response.headers.get('content-type')?.split(';')[0] || '';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
    await response.body?.cancel();
    throw new HttpError(502, 'Invalid video poster');
  }
  const bytes = await boundedBody(response, 1024 * 1024);
  if (!validSignature(bytes.subarray(0, 32), mime))
    throw new HttpError(502, 'Invalid video poster');
  return { bytes, mime };
}
