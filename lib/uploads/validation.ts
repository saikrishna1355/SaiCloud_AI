import { z } from 'zod';
function optionalNumber(value: unknown, min: number, max: number, integer = false) {
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : NaN;
  return Number.isFinite(number) &&
    number >= min &&
    number <= max &&
    (!integer || Number.isInteger(number))
    ? number
    : undefined;
}
const dimension = z.preprocess(
  (value) => optionalNumber(value, 1, 100000, true),
  z.number().int().positive().max(100000).optional(),
);
const capturedAt = z.preprocess((value) => {
  if (value === null || value === undefined || value === '') return undefined;
  const date =
    value instanceof Date
      ? value
      : typeof value === 'string' || typeof value === 'number'
        ? new Date(value)
        : undefined;
  return date && Number.isFinite(date.getTime()) ? date : undefined;
}, z.date().optional());
export const uploadSchema = z
  .object({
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
    capturedAt,
    width: dimension,
    height: dimension,
    latitude: z.preprocess(
      (value) => optionalNumber(value, -90, 90),
      z.number().min(-90).max(90).optional(),
    ),
    longitude: z.preprocess(
      (value) => optionalNumber(value, -180, 180),
      z.number().min(-180).max(180).optional(),
    ),
  })
  .transform((value) => {
    for (const key of ['capturedAt', 'width', 'height', 'latitude', 'longitude'] as const)
      if (value[key] === undefined) delete value[key];
    return value;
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
