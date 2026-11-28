/**
 * Pizza 42 - Step-up MFA (post-login, must be FIRST in the flow)
 *
 * A normal login is never interrupted: MFA is only requested when the app asks
 * for it with `acr_values`, which it does after the API answers a high-value
 * request with an RFC 9470 "insufficient_user_authentication" challenge.
 *
 * challengeWithAny / enrollWithAny pause the pipeline, so the next Action runs
 * only once the user has actually completed the factor.
 *
 * Requires: Security > Multi-factor Auth > "Customize MFA Factors using Actions".
 */
const MFA_ACR = 'http://schemas.openid.net/pape/policies/2007/06/multi-factor';

// Factors accepted for step-up. Each must also be enabled on the tenant.
const FACTORS = ['otp', 'webauthn-roaming'];

// Non-interactive exchanges can never satisfy a challenge.
const NON_INTERACTIVE = ['oauth2-refresh-token', 'oauth2-token-exchange'];

exports.onExecutePostLogin = async (event, api) => {
  const { acr_values: acrValues = [], protocol } = event.transaction ?? {};

  if (!acrValues.includes(MFA_ACR) || NON_INTERACTIVE.includes(protocol)) return;

  const enrolled = (event.user.enrolledFactors ?? [])
    .map(({ type }) => type)
    .filter((type) => FACTORS.includes(type));

  // Tells the token Action that THIS transaction was stepped up, so a factor
  // completed earlier in the SSO session is never mistaken for a fresh one.
  api.transaction.setMetadata('step_up_requested', true);

  if (enrolled.length > 0) {
    api.authentication.challengeWithAny(enrolled.map((type) => ({ type })));
  } else {
    api.authentication.enrollWithAny(FACTORS.map((type) => ({ type })));
  }
};
