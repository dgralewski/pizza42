export class ApiError extends Error {
  constructor(status, code, message, acrValues) {
    super(message);
    this.status = status;
    this.code = code;
    this.acrValues = acrValues; // set on an RFC 9470 step-up challenge
  }
}

export async function request(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const acr = res.headers.get('WWW-Authenticate')?.match(/acr_values="([^"]+)"/)?.[1];
    throw new ApiError(
      res.status,
      data.error ?? 'error',
      data.message ?? `The API is not responding (HTTP ${res.status})`,
      acr,
    );
  }
  return data;
}

// Display only. The API is what verifies tokens.
export function decodeJwt(token) {
  try {
    const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

export const money = (cents) => `$${(cents / 100).toFixed(2)}`;
