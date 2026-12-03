import { SignJWT, jwtVerify } from 'jose';
export type TransferClaims = {
  sub: string;
  tripId: string;
  fileId: string;
  operation: 'upload' | 'status' | 'original' | 'thumbnail';
  uploadId?: string;
  size?: number;
};
export async function transferToken(
  claims: TransferClaims,
  secret = process.env.TRANSFER_TOKEN_SECRET,
) {
  if (!secret || secret.length < 32) throw Error('CONFIGURATION_REQUIRED');
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('saicloud')
    .setAudience('transfer')
    .setIssuedAt()
    .setExpirationTime('5m')
    .setJti(crypto.randomUUID())
    .sign(new TextEncoder().encode(secret));
}
export async function verifyTransfer(token: string, secret: string) {
  const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
    algorithms: ['HS256'],
    issuer: 'saicloud',
    audience: 'transfer',
    maxTokenAge: '5m',
  });
  if (
    !payload.sub ||
    !payload.tripId ||
    !payload.fileId ||
    !['upload', 'status', 'original', 'thumbnail'].includes(String(payload.operation))
  )
    throw Error('Invalid transfer');
  return payload as unknown as TransferClaims;
}
