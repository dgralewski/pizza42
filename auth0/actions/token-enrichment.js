/**
 * Pizza 42 - Token enrichment (post-login, LAST in the flow)
 *
 * ID token      -> who the customer is (customer id, consent, marketing profile) for the UI.
 * Access token  -> only what the API needs to make authorization decisions.
 *
 * No orders, cards or addresses are kept in Auth0. The profile holds a single
 * foreign key (app_metadata.pizza42_customer_id) into Pizza 42's own database,
 * which is also the key the marketing platform (CDP) uses.
 *
 * Optional secrets: CDP_URL and CDP_API_KEY. Without them a built-in mock CDP is
 * used. The CDP must be reachable from Auth0's cloud (not localhost).
 */
const crypto = require('crypto');

const NS = 'https://pizza42.com/';
const CDP_TIMEOUT_MS = 1500; // marketing must never block a login
const CDP_CACHE_TTL_MS = 10 * 60 * 1000;
const PROFILE_FIELDS = ['segment', 'loyalty_tier', 'favorite_category', 'campaign'];

const MOCK_SEGMENTS = [
  { segment: 'weekend_family', loyalty_tier: 'gold', favorite_category: 'classics', campaign: 'FAMILY_FEAST_20' },
  { segment: 'late_night_student', loyalty_tier: 'bronze', favorite_category: 'spicy', campaign: 'MIDNIGHT_SLICE' },
  { segment: 'health_conscious', loyalty_tier: 'silver', favorite_category: 'veggie', campaign: 'GREEN_WEEK' },
  { segment: 'office_lunch', loyalty_tier: 'platinum', favorite_category: 'classics', campaign: 'TEAM_LUNCH_BOGO' },
];
const FALLBACK = { segment: 'general', loyalty_tier: 'standard', favorite_category: null, campaign: null };

const hash = (value) => crypto.createHash('sha256').update(value).digest();
const configured = (value) => typeof value === 'string' && value !== '' && !value.startsWith('##');

// Derived from the user id, so two concurrent first logins agree on one value.
// Once stored, the app_metadata value is always the one that is used.
function newCustomerId(userId) {
  return `p42_${hash(`pizza42-customer:${userId}`).toString('hex').slice(0, 24)}`;
}

// 'granted' | 'declined' | 'not_asked'. This transaction's answer wins, because
// user_metadata written by the consent Action is only saved at the end of the flow.
function consentStatus(event) {
  const now = event.transaction?.metadata?.marketing_consent;
  if (now === 'granted' || now === 'declined') return now;
  const stored = event.user.user_metadata?.marketing_consent;
  if (!stored || typeof stored.granted !== 'boolean') return 'not_asked';
  return stored.granted ? 'granted' : 'declined';
}

// Keeps only known, short string fields: the CDP can't bloat or inject into tokens.
function sanitize(profile) {
  const clean = {};
  for (const field of PROFILE_FIELDS) {
    const value = profile?.[field];
    clean[field] = typeof value === 'string' && value.length <= 40 ? value : null;
  }
  return clean;
}

async function getMarketingProfile(event, api, customerId) {
  const { CDP_URL: url, CDP_API_KEY: key } = event.secrets ?? {};
  if (!configured(url)) {
    return { ...MOCK_SEGMENTS[hash(event.user.user_id)[0] % MOCK_SEGMENTS.length], source: 'mock' };
  }

  const cacheKey = `cdp:${customerId}`;
  const cached = api.cache.get(cacheKey);
  if (cached) {
    try {
      return { ...JSON.parse(cached.value), source: 'cdp_cache' };
    } catch {
      api.cache.delete(cacheKey);
    }
  }

  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/profiles/${encodeURIComponent(customerId)}`, {
      headers: configured(key) ? { authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(CDP_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`CDP answered HTTP ${res.status}`);
    const profile = sanitize(await res.json());
    api.cache.set(cacheKey, JSON.stringify(profile), { ttl: CDP_CACHE_TTL_MS });
    return { ...profile, source: 'cdp' };
  } catch (err) {
    console.log(`CDP lookup failed, using fallback profile: ${err.message}`);
    return { ...FALLBACK, source: 'fallback' };
  }
}

exports.onExecutePostLogin = async (event, api) => {
  const { user } = event;
  const methods = event.authentication?.methods ?? [];

  // --- Customer id: create once, then reuse ---
  let customerId = user.app_metadata?.pizza42_customer_id;
  if (!customerId) {
    customerId = newCustomerId(user.user_id);
    api.user.setAppMetadata('pizza42_customer_id', customerId);
  }

  // --- Marketing: only with consent ---
  const consent = consentStatus(event);
  const marketing = consent === 'granted' ? await getMarketingProfile(event, api, customerId) : null;

  // --- ID token ---
  api.idToken.setCustomClaim(`${NS}customer_id`, customerId);
  api.idToken.setCustomClaim(`${NS}marketing_consent`, consent);
  if (marketing) api.idToken.setCustomClaim(`${NS}marketing`, marketing);
  api.idToken.setCustomClaim(`${NS}auth_methods`, [...new Set(methods.map((m) => m.name))]);

  // --- Access token ---
  api.accessToken.setCustomClaim(`${NS}customer_id`, customerId);
  api.accessToken.setCustomClaim(`${NS}email_verified`, user.email_verified === true);

  // Runs only once the step-up factor is completed. Tokens obtained by refresh
  // or silent auth do not get the claim, so elevation is short-lived.
  const steppedUp =
    event.transaction?.metadata?.step_up_requested === true &&
    methods.some((m) => m.name === 'mfa');
  if (steppedUp) {
    api.accessToken.setCustomClaim(`${NS}mfa_at`, Math.floor(Date.now() / 1000));
  }
};
