import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentSecurityPolicy, gatewayOrigin } from '../lib/security/csp';

test('CSP permits only the configured gateway for transfers, thumbnails and media', () => {
  const gateway = 'https://saicloud-transfer.saismiley8181.workers.dev';
  const policy = contentSecurityPolicy(gateway + '/');
  const directives = new Map(
    policy.split('; ').map((d) => {
      const [name, ...sources] = d.split(' ');
      return [name, sources];
    }),
  );
  for (const directive of ['connect-src', 'img-src', 'media-src'])
    assert(directives.get(directive)?.includes(gateway));
  assert.deepEqual(directives.get('connect-src'), ["'self'", gateway]);
  assert(directives.get('img-src')?.includes('https://*.googleusercontent.com'));
  assert(!directives.get('script-src')?.includes('https://*.googleusercontent.com'));
  assert(!policy.includes('https://upload.saikrishna.website'));
  assert(!policy.includes('*.workers.dev'));
  assert(!directives.get('script-src')?.includes(gateway));
  assert.equal(directives.get('object-src')?.[0], "'none'");
});
test('CSP preserves default gateway and supports exact local development origin', () => {
  assert(contentSecurityPolicy().includes("connect-src 'self' https://upload.saikrishna.website"));
  assert.equal(gatewayOrigin('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787');
});
test('CSP rejects unsafe gateway schemes and embedded credentials', () => {
  for (const url of [
    'http://external.example',
    'javascript:alert(1)',
    'data:text/plain,test',
    'https://user:password@example.com',
    'not-a-url',
  ])
    assert.throws(() => gatewayOrigin(url));
  const policy = contentSecurityPolicy('https://transfer.example/path;script-src%20*');
  assert(policy.includes("connect-src 'self' https://transfer.example"));
  assert(!policy.includes('script-src *'));
});
