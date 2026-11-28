import { CLAIMS, MFA_ACR } from './claims.js';
import { ApiError } from './errors.js';

/** Maps the caller to a Pizza 42 customer using the id carried in the token. */
export function requireCustomer(req, res, next) {
  req.customerId = req.auth.payload[CLAIMS.customerId];
  if (!req.customerId) {
    throw new ApiError(403, 'missing_customer_id', 'The token has no Pizza 42 customer id');
  }
  next();
}

/** Email verification gate: login and browsing are fine, ordering is not. */
export function requireVerifiedEmail(req, res, next) {
  if (req.auth.payload[CLAIMS.emailVerified] !== true) {
    throw new ApiError(403, 'email_not_verified', 'Verify your email address before placing an order');
  }
  next();
}

/**
 * Step-up gate. Follows RFC 9470 (OAuth 2.0 Step Up Authentication Challenge):
 * the API states what it needs and the client sends those acr_values to Auth0.
 */
export function assertRecentMfa(req, maxAge) {
  const now = Math.floor(Date.now() / 1000);
  const mfaAt = req.auth.payload[CLAIMS.mfaAt];
  // Small tolerance for clock skew; a missing or far-future value is rejected.
  const fresh = Number.isInteger(mfaAt) && mfaAt <= now + 30 && now - mfaAt <= maxAge;
  if (fresh) return;

  const message = 'This action requires an additional authentication factor';
  throw new ApiError(401, 'insufficient_user_authentication', message, {
    'WWW-Authenticate':
      `Bearer error="insufficient_user_authentication", error_description="${message}", ` +
      `acr_values="${MFA_ACR}", max_age="${maxAge}"`,
  });
}
