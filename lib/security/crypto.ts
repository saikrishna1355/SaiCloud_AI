import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
  timingSafeEqual,
} from 'node:crypto';
export const id = () => crypto.randomUUID();
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
function key() {
  const k = Buffer.from(process.env.CREDENTIAL_ENCRYPTION_KEY || '', 'base64');
  if (k.length !== 32) throw Error('CONFIGURATION_REQUIRED');
  return k;
}
export function encrypt(value: string) {
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', key(), iv);
  const ciphertext = Buffer.concat([c.update(value), c.final()]);
  return Buffer.concat([iv, ciphertext, c.getAuthTag()]).toString('base64url');
}
export function decrypt(value: string) {
  const b = Buffer.from(value, 'base64url');
  const d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString();
}
export function equal(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
