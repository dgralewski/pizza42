import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { createApp } from '../src/app.js';
import { CLAIMS, MFA_ACR } from '../src/claims.js';

const ISSUER = 'https://tenant.test/';
const AUDIENCE = 'https://api.pizza42.com';
const ALL_SCOPES = 'openid read:orders write:orders read:profile write:profile';
const now = () => Math.floor(Date.now() / 1000);

let keys, rogueKeys, jwks, api, base, sentTo;
const listen = (handler) =>
  new Promise((resolve) => {
    const s = createServer(handler).listen(0, () => resolve(s));
  });

before(async () => {
  keys = await generateKeyPair('RS256');
  rogueKeys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  jwks = await listen((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  api = await listen(
    createApp({
      auth: {
        issuer: ISSUER,
        jwksUri: `http://localhost:${jwks.address().port}/`,
        audience: AUDIENCE,
        tokenSigningAlg: 'RS256',
      },
      clientOrigin: 'http://localhost:5173',
      stepUpMaxAge: 300,
      sendVerificationEmail: async (id) => sentTo.push(id),
    }),
  );
  base = `http://localhost:${api.address().port}/api`;
});
after(() => {
  for (const s of [jwks, api]) {
    s.close();
    s.closeAllConnections();
  }
});
beforeEach(() => (sentTo = []));

async function token(overrides = {}, { key = keys.privateKey, aud = AUDIENCE, iss = ISSUER, exp = '5m' } = {}) {
  const payload = {
    scope: ALL_SCOPES,
    [CLAIMS.customerId]: 'p42_alice',
    [CLAIMS.emailVerified]: true,
    ...overrides,
  };
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject('auth0|alice')
    .setIssuer(iss)
    .setAudience(aud)
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(key);
}

async function call(method, path, jwt, body) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(jwt && { authorization: `Bearer ${jwt}` }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
}

const cash = { paymentMethod: 'cash', items: [{ id: 'margherita', quantity: 2 }] };
const card = { ...cash, paymentMethod: 'saved_card' };

test('menu is public', async () => {
  const res = await call('GET', '/menu');
  assert.equal(res.status, 200);
  assert.ok(res.body.length > 0);
});

test('order without a token is rejected', async () => {
  assert.equal((await call('POST', '/orders', null, cash)).status, 401);
});

test('forged, wrong-audience, wrong-issuer and expired tokens are rejected', async () => {
  const bad = [
    await token({}, { key: rogueKeys.privateKey }),
    await token({}, { aud: 'some-client-id' }),
    await token({}, { iss: 'https://evil.test/' }),
    await token({}, { exp: now() - 60 }),
  ];
  for (const jwt of bad) assert.equal((await call('POST', '/orders', jwt, cash)).status, 401);
});

test('order without write:orders is rejected', async () => {
  const res = await call('POST', '/orders', await token({ scope: 'openid read:orders' }), cash);
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'insufficient_scope');
});

test('unverified email can read but not order', async () => {
  for (const value of [false, undefined, 'true']) {
    const jwt = await token({ [CLAIMS.emailVerified]: value });
    assert.equal((await call('GET', '/profile', jwt)).status, 200);
    const res = await call('POST', '/orders', jwt, cash);
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'email_not_verified');
  }
});

test('token without a customer id is rejected', async () => {
  const res = await call('POST', '/orders', await token({ [CLAIMS.customerId]: undefined }), cash);
  assert.equal(res.body.error, 'missing_customer_id');
});

test('cash order succeeds and is priced by the server', async () => {
  const body = { ...cash, totalCents: 1, items: [{ id: 'margherita', quantity: 2, unitPriceCents: 1 }] };
  const res = await call('POST', '/orders', await token({ [CLAIMS.customerId]: 'p42_cash' }), body);
  assert.equal(res.status, 201);
  assert.equal(res.body.totalCents, 2200);
});

test('customers only see their own orders', async () => {
  const a = await token({ [CLAIMS.customerId]: 'p42_a' });
  const b = await token({ [CLAIMS.customerId]: 'p42_b' });
  await call('POST', '/orders', a, cash);
  assert.equal((await call('GET', '/orders', a)).body.length, 1);
  assert.equal((await call('GET', '/orders', b)).body.length, 0);
});

test('invalid orders are rejected', async () => {
  const jwt = await token();
  for (const body of [
    {},
    { ...cash, paymentMethod: 'bitcoin' },
    { ...cash, items: [] },
    { ...cash, items: [null] },
    { ...cash, items: [{ id: 'nope', quantity: 1 }] },
    { ...cash, items: [{ id: 'margherita', quantity: -1 }] },
    { ...cash, items: [{ id: 'margherita', quantity: 1 }, { id: 'margherita', quantity: 1 }] },
  ]) {
    assert.equal((await call('POST', '/orders', jwt, body)).status, 400);
  }
});

test('saved card without MFA returns an RFC 9470 challenge', async () => {
  const res = await call('POST', '/orders', await token(), card);
  assert.equal(res.status, 401);
  assert.equal(res.body.error, 'insufficient_user_authentication');
  const challenge = res.headers.get('www-authenticate');
  assert.ok(challenge.includes(`acr_values="${MFA_ACR}"`));
  assert.ok(challenge.includes('max_age="300"'));
});

test('stale, future or malformed MFA does not satisfy step-up', async () => {
  for (const mfaAt of [now() - 301, now() + 3600, String(now()), true, null]) {
    const res = await call('POST', '/orders', await token({ [CLAIMS.mfaAt]: mfaAt }), card);
    assert.equal(res.status, 401, `mfa_at=${mfaAt}`);
  }
});

test('saved card with recent MFA succeeds', async () => {
  const res = await call('POST', '/orders', await token({ [CLAIMS.mfaAt]: now() - 10 }), card);
  assert.equal(res.status, 201);
});

test('changing the address needs recent MFA', async () => {
  const body = { address: '1 New Street' };
  assert.equal((await call('PUT', '/profile/address', await token(), body)).status, 401);
  const res = await call('PUT', '/profile/address', await token({ [CLAIMS.mfaAt]: now() }), body);
  assert.equal(res.status, 200);
  assert.equal(res.body.address, body.address);
});

test('verification email goes to the caller and is rate limited', async () => {
  const jwt = await token({ [CLAIMS.emailVerified]: false });
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    statuses.push((await call('POST', '/verification-email', jwt, { user_id: 'auth0|bob' })).status);
  }
  assert.deepEqual(statuses, [202, 202, 202, 429]);
  assert.deepEqual(new Set(sentTo), new Set(['auth0|alice']));
});

test('malformed JSON is a 400, unknown route a 404', async () => {
  const jwt = await token();
  const res = await fetch(`${base}/orders`, {
    method: 'POST',
    headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
    body: '{',
  });
  assert.equal(res.status, 400);
  assert.equal((await call('GET', '/nope', jwt)).status, 404);
});

test('resend without Management API credentials is a clear 501', async () => {
  const app = createApp({
    auth: { issuer: ISSUER, jwksUri: `http://localhost:${jwks.address().port}/`, audience: AUDIENCE },
  });
  const server = await listen(app);
  try {
    const res = await fetch(`http://localhost:${server.address().port}/api/verification-email`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await token()}` },
    });
    const body = await res.json();
    assert.equal(res.status, 501);
    assert.equal(body.error, 'not_configured');
    assert.match(body.message, /AUTH0_MGMT_CLIENT_ID/);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('serves the SPA with a popup-safe COOP and an Auth0-aware CSP', async () => {
  const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(`${tmpdir()}/spa-`);
  writeFileSync(`${dir}/index.html`, '<div id="root"></div>');
  mkdirSync(`${dir}/assets`);
  writeFileSync(`${dir}/assets/app-abc123.js`, 'console.log(1)');
  writeFileSync(`${dir}/pizza42-logo.png`, 'png');
  const app = createApp({
    auth: { issuer: ISSUER, jwksUri: `http://localhost:${jwks.address().port}/`, audience: AUDIENCE },
    staticDir: dir,
    auth0Origin: 'https://tenant.test',
  });
  const server = await listen(app);
  const url = (p) => `http://localhost:${server.address().port}${p}`;
  try {
    const page = await fetch(url('/orders/deep-link'));
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="root"/);
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    const csp = page.headers.get('content-security-policy');
    assert.match(csp, /connect-src 'self' https:\/\/tenant\.test/);
    assert.match(csp, /frame-src https:\/\/tenant\.test/);
    assert.match(csp, /worker-src 'self' blob:/);
    assert.doesNotMatch(csp, /upgrade-insecure-requests/);

    const asset = await fetch(url('/assets/app-abc123.js'));
    assert.match(asset.headers.get('cache-control'), /immutable/);

    // CORP: public files may be embedded elsewhere (e.g. the logo on Auth0's login page)...
    assert.equal(page.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(asset.headers.get('cross-origin-resource-policy'), 'cross-origin');
    const logo = await fetch(url('/pizza42-logo.png'));
    assert.equal(logo.status, 200);
    assert.equal(logo.headers.get('cross-origin-resource-policy'), 'cross-origin');
    // ...a stable URL must not be cached as immutable...
    assert.doesNotMatch(logo.headers.get('cache-control'), /immutable/);
    // ...and index.html, even requested directly, stays same-origin and uncached.
    const index = await fetch(url('/index.html'));
    assert.equal(index.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(index.headers.get('cache-control'), 'no-cache');

    const api = await fetch(url('/api/nope'));
    assert.equal(api.status, 401); // API paths never fall through to index.html
    assert.equal(api.headers.get('cross-origin-resource-policy'), 'same-origin');
    const menu = await fetch(url('/api/menu'));
    assert.equal(menu.status, 200);
    assert.equal(menu.headers.get('cross-origin-resource-policy'), 'same-origin');
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
