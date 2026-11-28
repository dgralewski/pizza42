// Namespaced custom claims set by auth0/actions/token-enrichment.js
const NS = 'https://pizza42.com/';

export const CLAIMS = {
  customerId: `${NS}customer_id`,
  emailVerified: `${NS}email_verified`,
  mfaAt: `${NS}mfa_at`,
};

export const MFA_ACR = 'http://schemas.openid.net/pape/policies/2007/06/multi-factor';
