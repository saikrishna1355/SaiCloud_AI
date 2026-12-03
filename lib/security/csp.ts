const defaultGateway = 'https://upload.saikrishna.website';

export function gatewayOrigin(value = defaultGateway) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('CLOUDFLARE_WORKER_URL must be an absolute HTTPS URL.');
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
  ) {
    throw new Error(
      'CLOUDFLARE_WORKER_URL must use HTTPS without embedded credentials (HTTP is allowed only for local development).',
    );
  }
  return url.origin;
}

export function contentSecurityPolicy(workerUrl?: string) {
  const gateway = gatewayOrigin(workerUrl);
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data: ${gateway} https://*.googleusercontent.com`,
    `media-src 'self' blob: ${gateway}`,
    `connect-src 'self' ${gateway}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self' https://accounts.google.com",
  ].join('; ');
}
