import { z } from 'zod';
export const uploadSchema = z.object({
  tripId: z.string().uuid(),
  name: z
    .string()
    .min(1)
    .max(240)
    .transform((s) => s.replace(/[\x00-\x1f/\\<>:"|?*]/g, '_')),
  mime: z.string().max(100),
  size: z
    .number()
    .int()
    .positive()
    .max(20 * 1024 ** 3),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  md5: z.string().regex(/^[a-f0-9]{32}$/),
  aiConsent: z.boolean().default(true),
  aiConsentExplicit: z.boolean().default(false),
  capturedAt: z.coerce.date().optional(),
  width: z.number().int().positive().max(100000).optional(),
  height: z.number().int().positive().max(100000).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});
const types: Record<string, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  'image/heic': ['heic', 'heif'],
  'image/heif': ['heif', 'heic'],
  'video/mp4': ['mp4', 'm4v'],
  'video/quicktime': ['mov'],
  'video/webm': ['webm'],
  'application/octet-stream': ['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'orf', 'rw2'],
};
export function allowedFile(name: string, mime: string) {
  return !!types[mime]?.includes(name.split('.').pop()?.toLowerCase() || '');
}
export function validSignature(bytes: Uint8Array, mime: string) {
  const s = String.fromCharCode(...bytes);
  if (mime === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === 'image/png') return bytes[0] === 137 && s.slice(1, 4) === 'PNG';
  if (mime === 'image/gif') return s.startsWith('GIF8');
  if (mime === 'image/webp') return s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP';
  if (['video/mp4', 'video/quicktime', 'image/heic', 'image/heif'].includes(mime))
    return s.slice(4, 8) === 'ftyp';
  if (mime === 'video/webm')
    return bytes[0] === 26 && bytes[1] === 69 && bytes[2] === 223 && bytes[3] === 163;
  if (mime === 'application/octet-stream')
    return (
      s.startsWith('II') ||
      s.startsWith('MM') ||
      s.slice(4, 8) === 'ftyp' ||
      s.startsWith('FUJIFILM')
    );
  return false;
}
export function confirmedOffset(range: string | null) {
  if (!range) return 0;
  const m = /^bytes=0-(\d+)$/.exec(range);
  if (!m) throw Error('Invalid provider range');
  return Number(m[1]) + 1;
}
