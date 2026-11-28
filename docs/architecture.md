# Pizza 42 – Architecture and authentication flows

How the browser app, the Orders API and Auth0 interact. Each diagram matches the code in this
repository: [`client/`](../client), [`server/`](../server) and [`auth0/`](../auth0).

- [1. Components](#1-components)
- [2. Sign-up and login](#2-sign-up-and-login)
- [3. Calling the API](#3-calling-the-api)
- [4. Email verification gate](#4-email-verification-gate)
- [5. Step-up MFA for sensitive actions](#5-step-up-mfa-for-sensitive-actions)
- [6. Page reload and token refresh](#6-page-reload-and-token-refresh)
- [7. Logout](#7-logout)
- [8. Where each requirement shows up](#8-where-each-requirement-shows-up)

---

## 1. Components

```mermaid
flowchart LR
  subgraph Browser
    SPA["Pizza 42 SPA<br/>React + auth0-react<br/>tokens in memory"]
  end

  subgraph Host["Pizza 42 host (local, Docker or ECS Express Mode)"]
    API["Orders API<br/>Express + express-oauth2-jwt-bearer"]
    STORE[("Orders and profiles<br/>keyed by pizza42_customer_id")]
    API --> STORE
  end

  subgraph Auth0["Auth0 tenant"]
    UL["Universal Login<br/>passkeys, password, Google"]
    ACT["Post-login Actions<br/>1 Step-up MFA<br/>2 Marketing Consent<br/>3 Token Enrichment"]
    FORM["Consent form"]
    MFA["MFA<br/>OTP, security key"]
    MGMT["Management API"]
    UL --> ACT
    ACT --> FORM
    ACT --> MFA
  end

  CDP[("Marketing platform<br/>CDP, optional")]
  SM[("AWS Secrets Manager<br/>on ECS only")]

  SPA -- "Authorization Code + PKCE,<br/>refresh tokens" --> UL
  SPA -- "Bearer access token" --> API
  API -- "JWKS, to verify tokens" --> Auth0
  API -- "client credentials,<br/>resend verification email" --> MGMT
  ACT -- "marketing profile,<br/>only with consent" --> CDP
  SM -. "secret injected at task start" .-> API
```

| Component | Role |
|---|---|
| **SPA** | Public client: no secret. Gets tokens from Auth0, keeps them in memory, calls the API with the access token. Uses the ID token only to display who the user is |
| **Orders API** | Resource server for the audience `https://api.pizza42.com`. Verifies every access token and enforces scopes, email verification and step-up. On Docker/ECS it also serves the built SPA from the same origin |
| **Universal Login** | Auth0-hosted login: passkeys and passwords (`pizza42-customers` database) or Google |
| **Post-login Actions** | Run on every login, token refresh and silent authentication, in a fixed order. They can pause the login (MFA, consent form) and add custom claims |
| **Management API** | Used by the API only to resend verification emails (Machine to Machine credentials) |
| **CDP** | Optional marketing platform. Without it, the Enrichment Action uses a built-in mock |

---

## 2. Sign-up and login

Authorization Code flow with PKCE. The first login also asks for marketing consent; later logins don't.

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer
  participant SPA as SPA (browser)
  participant UL as Auth0 Universal Login
  participant ACT as Post-login Actions
  participant CDP as CDP (optional)
  participant API as Orders API

  U->>SPA: Click "Sign up" or "Log in"
  SPA->>SPA: Create PKCE code_verifier and code_challenge, state, nonce
  SPA->>UL: Redirect to /authorize<br/>response_type=code, code_challenge,<br/>audience=https://api.pizza42.com,<br/>scope=openid profile email offline_access read:orders ...<br/>(screen_hint=signup for sign-up)
  UL->>U: Identifier-first page
  U->>UL: Email, then passkey or password (or Google)
  Note over UL: Sign-up sends the verification email.<br/>On localhost only, first-time users also see<br/>the "Authorize App" consent screen.

  UL->>ACT: Run Actions in order
  Note over ACT: 1. Step-up MFA: no acr_values, so nothing to do
  alt First interactive login (no marketing_consent yet)
    ACT->>U: 2. Marketing Consent shows the consent form
    U->>ACT: Yes or no
    ACT->>ACT: Save user_metadata.marketing_consent,<br/>pass the answer to the next Action
  else Already answered
    Note over ACT: 2. Marketing Consent: skip
  end
  ACT->>ACT: 3. Token Enrichment: create pizza42_customer_id once (app_metadata)
  opt Consent granted and CDP_URL configured
    ACT->>CDP: GET /profiles/{customer_id} (1.5 s timeout, 10 min cache)
    CDP-->>ACT: segment, loyalty tier, favorite category, campaign
  end
  ACT->>ACT: Add claims: ID token (customer_id, consent, marketing, auth_methods),<br/>access token (customer_id, email_verified)

  UL->>SPA: Redirect back with authorization code + state
  SPA->>UL: POST /oauth/token (code + code_verifier)
  UL-->>SPA: ID token, access token (15 min), rotating refresh token
  SPA->>SPA: Keep tokens in memory, show the user and personalized menu

  SPA->>API: GET /api/profile and GET /api/orders<br/>Authorization: Bearer access token
  API-->>SPA: Profile and order history for this customer_id
```

Key points:
- **No client secret in the browser.** PKCE ties the code to this browser session.
- **The consent question and marketing profile** are part of the login itself, not a separate app call.
- **The menu** (`GET /api/menu`) is public and loads before login.

---

## 3. Calling the API

Every protected call goes through the same checks. Placing an order is the strictest one.

```mermaid
sequenceDiagram
  autonumber
  participant SPA as SPA (browser)
  participant API as Orders API
  participant JWT as express-oauth2-jwt-bearer
  participant A0 as Auth0 (JWKS)

  SPA->>API: POST /api/orders<br/>Authorization: Bearer access token<br/>{items, paymentMethod}
  API->>JWT: Validate token
  opt Signing keys not cached yet
    JWT->>A0: GET /.well-known/openid-configuration, then JWKS
    A0-->>JWT: Public signing keys
  end
  JWT->>JWT: Check RS256 signature, iss = tenant,<br/>aud = https://api.pizza42.com, exp

  alt Missing, forged, expired or wrong-audience token
    API-->>SPA: 401 invalid_token
  else Valid token without write:orders
    API-->>SPA: 403 insufficient_scope
  else Token has no pizza42 customer_id
    API-->>SPA: 403 missing_customer_id
  else email_verified is not true
    API-->>SPA: 403 email_not_verified (see section 4)
  else Invalid order (unknown pizza, bad quantity)
    API-->>SPA: 400 invalid_request
  else Payment with saved card and no recent MFA
    API-->>SPA: 401 insufficient_user_authentication (see section 5)
  else All checks pass
    API->>API: Price the order on the server, store it under customer_id
    API-->>SPA: 201 Created (order)
  end
```

| Route | Scope | Extra checks |
|---|---|---|
| `GET /api/menu`, `GET /api/health` | none (public) | |
| `GET /api/orders` | `read:orders` | |
| `POST /api/orders` | `write:orders` | Verified email; MFA in the last 5 minutes when paying with the saved card |
| `GET /api/profile` | `read:profile` | |
| `PUT /api/profile/address` | `write:profile` | MFA in the last 5 minutes |
| `POST /api/verification-email` | any valid token | 3 requests per 10 minutes per user |

The API never takes a customer or user ID from the request. It always uses the token's
`customer_id` (data) or `sub` (resend email), so one customer can't reach another's data.

---

## 4. Email verification gate

Customers can log in and browse without a verified email, but the API refuses orders until the
email is verified. The status reaches the API as the `email_verified` claim in the access token.

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer
  participant SPA as SPA (browser)
  participant API as Orders API
  participant A0 as Auth0
  participant ACT as Post-login Actions
  participant MGMT as Auth0 Management API

  SPA->>API: POST /api/orders (email_verified = false)
  API-->>SPA: 403 email_not_verified
  SPA->>U: Banner: "Verify your email to place orders"

  opt Customer clicks "Resend email"
    SPA->>API: POST /api/verification-email (Bearer token)
    API->>A0: POST /oauth/token (client_credentials,<br/>audience = Management API), cached until expiry
    A0-->>API: Management API token
    API->>MGMT: POST /api/v2/jobs/verification-email<br/>{user_id: token's sub}
    MGMT-->>API: Job created
    API-->>SPA: 202 Accepted
    MGMT-->>U: Verification email
  end

  U->>A0: Click the link in the email
  A0->>A0: Set email_verified = true on the profile

  U->>SPA: Click "I've verified it"
  SPA->>A0: POST /oauth/token (grant_type=refresh_token), bypassing the token cache
  A0->>ACT: Actions run again (refresh: no form, no MFA)
  ACT-->>A0: email_verified = true in the new access token
  A0-->>SPA: New access token + new refresh token (rotation)
  SPA->>API: POST /api/orders (email_verified = true)
  API-->>SPA: 201 Created
```

The gate is enforced by the API, not the UI: the "Place order" button stays enabled on purpose, so a
reviewer can see the API refuse the request.

---

## 5. Step-up MFA for sensitive actions

Paying with the saved card or changing the delivery address requires MFA completed in the last
5 minutes. The API asks for it with an RFC 9470 challenge; the SPA reacts in a popup, so the
customer keeps their cart and page.

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer
  participant SPA as SPA (browser)
  participant API as Orders API
  participant POP as Popup (Auth0)
  participant ACT as Post-login Actions

  U->>SPA: Place order with the saved card
  SPA->>API: POST /api/orders (paymentMethod = saved_card)
  API-->>SPA: 401 insufficient_user_authentication<br/>WWW-Authenticate: Bearer acr_values="...multi-factor", max_age="300"
  SPA->>U: "Confirm it's you" dialog (the order is parked)
  U->>SPA: Click "Verify" (a click is needed, or the browser blocks the popup)

  SPA->>POP: Open popup: /authorize with acr_values=...multi-factor,<br/>login_hint, response_mode=web_message
  Note over POP: Existing Auth0 session: no password or passkey prompt
  POP->>ACT: Run Actions
  alt Customer has OTP or a security key
    ACT->>U: 1. Step-up MFA: challenge (challengeWithAny)
  else No factor yet
    ACT->>U: 1. Step-up MFA: enroll one (enrollWithAny)
  end
  U->>ACT: Completes the factor
  Note over ACT: 2. Marketing Consent: skipped during step-up
  ACT->>ACT: 3. Token Enrichment: MFA completed in this login,<br/>so add mfa_at = now to the access token
  POP-->>SPA: postMessage: authorization code (popup closes)
  SPA->>POP: POST /oauth/token (code + PKCE verifier)
  POP-->>SPA: New access token with mfa_at

  SPA->>SPA: Check the token's sub matches the current user<br/>(never replay a parked action as someone else)
  SPA->>API: Retry POST /api/orders with the new token
  API->>API: mfa_at present, an integer, not in the future,<br/>not older than STEP_UP_MAX_AGE (300 s)
  API-->>SPA: 201 Created
```

**How long the elevation lasts:** the elevated access token is cached and reused for other sensitive
actions until `mfa_at` is 5 minutes old. Tokens obtained by refresh or silent authentication never get
`mfa_at` (section 6), so a reload or a token refresh means a new MFA prompt.

---

## 6. Page reload and token refresh

Tokens are kept in memory, so a page reload starts with none. The SDK gets new ones silently through
the Auth0 session. While the page stays open, it renews the access token with the refresh token.

```mermaid
sequenceDiagram
  autonumber
  participant SPA as SPA (browser)
  participant IF as Hidden iframe (Auth0)
  participant A0 as Auth0 /oauth/token
  participant ACT as Post-login Actions

  Note over SPA: Page load: no tokens in memory
  SPA->>IF: /authorize with prompt=none, response_mode=web_message
  alt Auth0 session cookie present
    IF->>ACT: Run Actions (silent auth)
    Note over ACT: Step-up and consent can't interact,<br/>so they skip. Enrichment adds claims, never mfa_at.
    IF-->>SPA: postMessage: authorization code
    SPA->>A0: POST /oauth/token (code + PKCE verifier)
    A0-->>SPA: ID token, access token, refresh token
  else No session (or third-party cookies blocked)
    IF-->>SPA: login_required
    SPA->>SPA: Show the signed-out view
  end

  Note over SPA: Later: access token expires (15 min)
  SPA->>A0: POST /oauth/token (grant_type=refresh_token)
  A0->>ACT: Run Actions (refresh: no form, no MFA, no mfa_at)
  A0-->>SPA: New access token + new refresh token (old one invalidated)
```

If a browser blocks third-party cookies, the silent iframe can't see the Auth0 session and reloads
log the user out. The README covers the `localstorage` workaround for demos; a custom domain is the
production fix.

---

## 7. Logout

```mermaid
sequenceDiagram
  autonumber
  actor U as Customer
  participant SPA as SPA (browser)
  participant A0 as Auth0

  U->>SPA: Click "Log out"
  SPA->>SPA: Clear tokens from memory
  SPA->>A0: Redirect to /v2/logout?client_id=...&returnTo=app URL
  A0->>A0: End the Auth0 session (clears the session cookie)
  A0-->>SPA: Redirect to returnTo (must be an Allowed Logout URL)
  SPA->>U: Signed-out view (menu still browsable)
```

Already-issued refresh tokens aren't revoked by logout; they expire on their own (15 days idle,
30 days maximum).

---

## 8. Where each requirement shows up

| # | Requirement | Diagram |
|---|---|---|
| 1 | Sign-up and login, social and database | 2 |
| 2 | Passkeys | 2 (Universal Login step) |
| 3 | Data enrichment with Actions | 2 (Marketing Consent and Token Enrichment) |
| 4 | Email verification before ordering | 3, 4 |
| 5 | Access token and `write:orders` scope | 3 |
| 6 | Step-up authentication | 5 |
| 7 | Customer ID in `app_metadata`, shown via tokens | 2 (Token Enrichment), 3 (orders keyed by `customer_id`) |
