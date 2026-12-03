import assert from 'node:assert/strict';
const base = process.env.SMOKE_URL || 'http://127.0.0.1:3008';
for (const path of ['/', '/login', '/dashboard']) {
  const response = await fetch(base + path);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert(response.headers.get('content-security-policy'));
  console.log(`${path}: 200, security headers present`);
}
const unknown = await fetch(base + '/no-such-page');
assert((await unknown.text()).includes('This page isn'));
console.log('Unknown page: not-found UI (App Router streaming may use HTTP 200)');
for (const path of ['/api/me', '/api/media', '/api/admin', '/api/uploads']) {
  const r = await fetch(base + path);
  assert([401, 503].includes(r.status), `${path} unexpectedly returned ${r.status}`);
  const data = await r.json();
  assert(data.error);
  console.log(`${path}: ${r.status}, access denied`);
}
const denied = await fetch(base + '/api/gateway', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ token: 'tampered' }),
});
assert.equal(denied.status, 403);
console.log('Internal gateway without secret: 403');
const health = await (await fetch(base + '/api/health')).json();
assert.equal(health.application, 'SaiCloud AI');
console.log(`Health endpoint: application identified, configured=${health.configured}`);
