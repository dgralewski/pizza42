import { ApiError } from './errors.js';

/**
 * Re-sends the Auth0 verification email through the Management API.
 * Returns null when no M2M credentials are configured (the feature is optional).
 */
export function createVerificationMailer({ domain, clientId, clientSecret }) {
  if (!clientId || !clientSecret) return null;
  let cached = { token: null, expiresAt: 0 };

  async function post(path, body, headers = {}) {
    const res = await fetch(`https://${domain}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`Auth0 ${path} failed: ${res.status} ${await res.text()}`);
      throw new ApiError(424, 'verification_email_failed', 'Could not send the verification email');
    }
    return res.json();
  }

  async function managementToken() {
    if (Date.now() >= cached.expiresAt) {
      const { access_token, expires_in } = await post('/oauth/token', {
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
        audience: `https://${domain}/api/v2/`,
      });
      cached = { token: access_token, expiresAt: Date.now() + (expires_in - 60) * 1000 };
    }
    return cached.token;
  }

  return async (userId) => {
    const token = await managementToken();
    await post('/api/v2/jobs/verification-email', { user_id: userId }, { authorization: `Bearer ${token}` });
  };
}
