import 'dotenv/config';
import { createServer } from 'node:http';
import { randomBytes, createCipheriv, timingSafeEqual } from 'node:crypto';
const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID,
  clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET,
  key = Buffer.from(process.env.CREDENTIAL_ENCRYPTION_KEY || '', 'base64');
if (!clientId || !clientSecret || key.length !== 32)
  throw Error(
    'Set GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET and a base64 32-byte CREDENTIAL_ENCRYPTION_KEY in .env',
  );
const redirect = 'http://127.0.0.1:8788/callback',
  state = randomBytes(32).toString('hex');
const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
for (const [k, v] of Object.entries({
  client_id: clientId,
  redirect_uri: redirect,
  response_type: 'code',
  scope: 'https://www.googleapis.com/auth/drive.file',
  access_type: 'offline',
  prompt: 'consent',
  state,
}))
  authorization.searchParams.set(k, v);
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, redirect),
      given = Buffer.from(url.searchParams.get('state') || ''),
      expected = Buffer.from(state);
    if (
      url.pathname !== '/callback' ||
      given.length !== expected.length ||
      !timingSafeEqual(given, expected) ||
      !url.searchParams.get('code')
    ) {
      res.writeHead(400).end('Invalid authorization response');
      return;
    }
    const result = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirect,
        grant_type: 'authorization_code',
        code: url.searchParams.get('code'),
      }),
    });
    if (!result.ok) throw Error('Token exchange failed');
    const tokens = await result.json();
    if (!tokens.refresh_token)
      throw Error('No refresh token returned; revoke this app grant and retry with consent');
    async function folder(name, parent) {
      const r = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name,
          mimeType: 'application/vnd.google-apps.folder',
          ...(parent ? { parents: [parent] } : {}),
        }),
      });
      if (!r.ok) throw Error('Folder creation failed');
      return (await r.json()).id;
    }
    const root = await folder('SaiCloud'),
      trips = await folder('Trips', root);
    await folder('Backups', root);
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, iv),
      ciphertext = Buffer.concat([cipher.update(tokens.refresh_token), cipher.final()]);
    const encrypted = Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString('base64url');
    console.log(
      '\nPaste these encrypted configuration values into .env and Vercel environment settings:\n',
    );
    console.log(`GOOGLE_DRIVE_REFRESH_TOKEN=${encrypted}\nGOOGLE_DRIVE_ROOT_FOLDER_ID=${trips}`);
    res
      .writeHead(200, { 'content-type': 'text/plain' })
      .end('Drive connected. Return to the terminal for encrypted configuration.');
    server.close();
  } catch {
    res.writeHead(500).end('Authorization failed. Check your OAuth configuration.');
    server.close();
  }
});
server.listen(8788, '127.0.0.1', () =>
  console.log(
    `Sign in as the STORAGE OWNER at:\n${authorization}\n\nThis creates a new SaiCloud folder; run once per storage connection.`,
  ),
);
setTimeout(() => server.close(), 300000).unref();
