const test = require('node:test');
const assert = require('node:assert/strict');
const stepUp = require('../actions/step-up-mfa.js');
const enrich = require('../actions/token-enrichment.js');
const consent = require('../actions/marketing-consent.js');

const MFA_ACR = 'http://schemas.openid.net/pape/policies/2007/06/multi-factor';
const NS = 'https://pizza42.com/';

function mockApi() {
  const out = { id: {}, access: {}, appMetadata: {}, userMetadata: {}, challenge: null, enroll: null, txn: {}, prompt: null, cache: new Map() };
  return {
    out,
    api: {
      prompt: { render: (id) => (out.prompt = id) },
      cache: {
        get: (k) => (out.cache.has(k) ? { value: out.cache.get(k) } : undefined),
        set: (k, v) => (out.cache.set(k, v), { type: 'success' }),
        delete: (k) => (out.cache.delete(k), { type: 'success' }),
      },
      idToken: { setCustomClaim: (k, v) => (out.id[k] = v) },
      accessToken: { setCustomClaim: (k, v) => (out.access[k] = v) },
      user: {
        setAppMetadata: (k, v) => (out.appMetadata[k] = v),
        setUserMetadata: (k, v) => (out.userMetadata[k] = v),
      },
      transaction: { setMetadata: (k, v) => (out.txn[k] = v) },
      authentication: {
        challengeWithAny: (f) => (out.challenge = f),
        enrollWithAny: (f) => (out.enroll = f),
      },
    },
  };
}

const GRANTED = { marketing_consent: { granted: true } };

const makeEvent = (over = {}) => ({
  secrets: over.secrets ?? {},
  prompt: over.prompt,
  user: { user_id: 'auth0|1', email_verified: false, app_metadata: {}, user_metadata: {}, ...over.user },
  transaction: { protocol: 'oidc-basic-profile', acr_values: [], metadata: {}, ...over.transaction },
  authentication: over.authentication ?? { methods: [{ name: 'pwd' }] },
});

const run = async (action, over, { mock = mockApi(), handler = 'onExecutePostLogin' } = {}) => {
  await action[handler](makeEvent(over), mock.api);
  return mock.out;
};

test('normal login is not challenged', async () => {
  const out = await run(stepUp, { user: { enrolledFactors: [{ type: 'otp' }] } });
  assert.equal(out.challenge, null);
  assert.equal(out.enroll, null);
});

test('step-up challenges only accepted, enrolled factors', async () => {
  const out = await run(stepUp, {
    user: { enrolledFactors: [{ type: 'email' }, { type: 'otp' }] },
    transaction: { acr_values: [MFA_ACR] },
  });
  assert.deepEqual(out.challenge, [{ type: 'otp' }]);
  assert.equal(out.txn.step_up_requested, true);
});

test('step-up enrolls a user with no accepted factor', async () => {
  const out = await run(stepUp, { transaction: { acr_values: [MFA_ACR] } });
  assert.equal(out.challenge, null);
  assert.ok(out.enroll.length > 0);
});

test('refresh token exchange never triggers step-up', async () => {
  const out = await run(stepUp, {
    transaction: { acr_values: [MFA_ACR], protocol: 'oauth2-refresh-token' },
  });
  assert.equal(out.enroll, null);
  assert.deepEqual(out.txn, {});
});

test('customer id is created once and is stable', async () => {
  const a = await run(enrich);
  const b = await run(enrich);
  assert.match(a.appMetadata.pizza42_customer_id, /^p42_[0-9a-f]{24}$/);
  assert.equal(a.appMetadata.pizza42_customer_id, b.appMetadata.pizza42_customer_id);
  assert.equal(a.id[`${NS}customer_id`], a.access[`${NS}customer_id`]);
});

test('an existing customer id is reused, not rewritten', async () => {
  const out = await run(enrich, { user: { app_metadata: { pizza42_customer_id: 'p42_old' } } });
  assert.deepEqual(out.appMetadata, {});
  assert.equal(out.access[`${NS}customer_id`], 'p42_old');
});

test('marketing data is in the ID token only, and only with consent', async () => {
  const out = await run(enrich, { user: { user_metadata: GRANTED } });
  assert.equal(out.id[`${NS}marketing_consent`], 'granted');
  assert.equal(out.id[`${NS}marketing`].source, 'mock');
  assert.ok(out.id[`${NS}marketing`].segment);
  assert.equal(out.access[`${NS}marketing`], undefined);
});

test('no marketing profile without consent', async () => {
  for (const [user_metadata, status] of [
    [{}, 'not_asked'],
    [{ marketing_consent: { granted: false } }, 'declined'],
    [{ marketing_consent: 'yes' }, 'not_asked'],
  ]) {
    const out = await run(enrich, { user: { user_metadata }, secrets: { CDP_URL: 'https://cdp.test' } });
    assert.equal(out.id[`${NS}marketing_consent`], status);
    assert.equal(out.id[`${NS}marketing`], undefined);
  }
});

test("this login's consent answer wins over stored metadata", async () => {
  const out = await run(enrich, { transaction: { metadata: { marketing_consent: 'granted' } } });
  assert.equal(out.id[`${NS}marketing_consent`], 'granted');
  assert.ok(out.id[`${NS}marketing`]);
});

// --- CDP lookup ---
async function withFetch(impl, fn) {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => (calls.push({ url, init }), impl(url, init));
  try {
    return await fn(calls);
  } finally {
    global.fetch = original;
  }
}
const cdp = { user: { user_metadata: GRANTED, app_metadata: { pizza42_customer_id: 'p42_x' } }, secrets: { CDP_URL: 'https://cdp.test/', CDP_API_KEY: 'k' } };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('CDP profile is fetched, filtered, and cached', async () => {
  await withFetch(
    () => json({ segment: 'vip', loyalty_tier: 'gold', favorite_category: 'x'.repeat(41), ssn: '123', campaign: 7 }),
    async (calls) => {
      const mock = mockApi();
      const first = await run(enrich, cdp, { mock });
      assert.equal(calls[0].url, 'https://cdp.test/profiles/p42_x');
      assert.equal(calls[0].init.headers.authorization, 'Bearer k');
      assert.deepEqual(first.id[`${NS}marketing`], {
        segment: 'vip', loyalty_tier: 'gold', favorite_category: null, campaign: null, source: 'cdp',
      });
      const second = await run(enrich, cdp, { mock });
      assert.equal(calls.length, 1);
      assert.equal(second.id[`${NS}marketing`].source, 'cdp_cache');
    },
  );
});

test('CDP failure or timeout falls back without blocking login', async () => {
  for (const impl of [
    () => json({}, 503),
    () => Promise.reject(new Error('network down')),
    (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))),
  ]) {
    await withFetch(impl, async () => {
      const started = Date.now();
      const out = await run(enrich, cdp);
      assert.equal(out.id[`${NS}marketing`].source, 'fallback');
      assert.equal(out.id[`${NS}customer_id`], 'p42_x');
      assert.ok(Date.now() - started < 3000);
    });
  }
});

test('unfilled secret placeholders count as not configured', async () => {
  await withFetch(() => assert.fail('must not call the CDP'), async () => {
    const out = await run(enrich, { ...cdp, secrets: { CDP_URL: '##CDP_URL##' } });
    assert.equal(out.id[`${NS}marketing`].source, 'mock');
  });
});

// --- Consent prompt ---
const FORM = { CONSENT_FORM_ID: 'ap_123' };

test('consent form is shown on the first interactive login', async () => {
  assert.equal((await run(consent, { secrets: FORM })).prompt, 'ap_123');
});

test('consent form is not shown when not needed or not possible', async () => {
  for (const over of [
    { secrets: {} },
    { secrets: { CONSENT_FORM_ID: '##CONSENT_FORM_ID##' } },
    { secrets: FORM, user: { user_metadata: { marketing_consent: { granted: false } } } },
    { secrets: FORM, transaction: { protocol: 'oauth2-refresh-token' } },
    { secrets: FORM, transaction: { prompt: ['none'] } },
    { secrets: FORM, transaction: { acr_values: [MFA_ACR] } },
  ]) {
    assert.equal((await run(consent, over)).prompt, null, JSON.stringify(over));
  }
});

test('consent answer is stored and passed to the next Action', async () => {
  for (const [value, granted] of [[true, true], ['true', true], [false, false], [undefined, false]]) {
    const out = await run(consent, { prompt: { id: 'ap_123', fields: { marketing_consent: value } } }, { handler: 'onContinuePostLogin' });
    assert.equal(out.userMetadata.marketing_consent.granted, granted);
    assert.equal(out.userMetadata.marketing_consent.source, 'login_form');
    assert.equal(out.txn.marketing_consent, granted ? 'granted' : 'declined');
  }
});

test('email_verified reaches the access token', async () => {
  assert.equal((await run(enrich)).access[`${NS}email_verified`], false);
  const ok = await run(enrich, { user: { email_verified: true } });
  assert.equal(ok.access[`${NS}email_verified`], true);
});

test('mfa_at needs both a step-up in this transaction and a completed factor', async () => {
  const mfa = { methods: [{ name: 'pwd' }, { name: 'mfa' }] };
  const flag = { metadata: { step_up_requested: true } };
  assert.equal((await run(enrich, { authentication: mfa })).access[`${NS}mfa_at`], undefined);
  assert.equal((await run(enrich, { transaction: flag })).access[`${NS}mfa_at`], undefined);
  const out = await run(enrich, { authentication: mfa, transaction: flag });
  assert.ok(Math.abs(out.access[`${NS}mfa_at`] - Date.now() / 1000) < 5);
});
