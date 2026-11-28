const env = import.meta.env;

export const config = {
  domain: env.VITE_AUTH0_DOMAIN,
  clientId: env.VITE_AUTH0_CLIENT_ID,
  audience: env.VITE_AUTH0_AUDIENCE,
  cacheLocation: env.VITE_AUTH0_CACHE_LOCATION || 'memory',
  scope: 'openid profile email read:orders write:orders read:profile write:profile',
};

export const isConfigured = Boolean(config.domain && config.clientId && config.audience);

// Namespaced custom claims set by auth0/actions/token-enrichment.js
const NS = 'https://pizza42.com/';
export const CLAIMS = {
  customerId: `${NS}customer_id`,
  marketing: `${NS}marketing`,
  marketingConsent: `${NS}marketing_consent`,
  authMethods: `${NS}auth_methods`,
  emailVerified: `${NS}email_verified`,
};
