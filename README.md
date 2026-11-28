# Pizza 42 - Auth0 Tech Challenge

React SPA + Node.js (Express) API, secured with Auth0.

```
client/   React 19 + Vite + @auth0/auth0-react
server/   Express 5 + express-oauth2-jwt-bearer
auth0/    Actions and tenant configuration as code (auth0-deploy-cli)
docs/     Architecture and authentication flow diagrams
```

**Architecture and flows:** [docs/architecture.md](docs/architecture.md) has a component diagram and
sequence diagrams for sign-up and login, API calls, the email verification gate, step-up MFA, token
refresh and logout.

## Requirements map

| # | Requirement | How it is met | Where |
|---|---|---|---|
| 1 | Baseline authentication | Universal Login, Authorization Code + PKCE, rotating refresh tokens. Google + database connection | [main.jsx](client/src/main.jsx), [tenant.yaml](auth0/tenant.yaml) |
| 2 | Passkeys | Enabled on the database connection, identifier-first, progressive enrollment | [tenant.yaml](auth0/tenant.yaml) |
| 3 | Data enrichment | At login, an Auth0 Form asks for marketing consent once; with consent, a post-login Action adds the customer's marketing profile (from a CDP, or mocked) to the **ID token**; the menu is personalized from it. See [Marketing enrichment](#marketing-enrichment) | [marketing-consent.js](auth0/actions/marketing-consent.js), [token-enrichment.js](auth0/actions/token-enrichment.js) |
| 4 | Email verification gate | Login and browsing are open. The **API** refuses orders unless the token says the email is verified | [policies.js](server/src/policies.js) |
| 5 | API security | Signature, issuer, audience and expiry checks, plus `write:orders` | [app.js](server/src/app.js) |
| 6 | Step-up | Paying with the saved card or changing the address requires MFA in the last 5 minutes | [step-up-mfa.js](auth0/actions/step-up-mfa.js), [useSecureApi.js](client/src/useSecureApi.js) |
| 7 | Architectural integrity | Auth0 stores only `app_metadata.pizza42_customer_id`. Orders live in the app's store, keyed by it. The claim is shown in "Your account" | [token-enrichment.js](auth0/actions/token-enrichment.js), [store.js](server/src/store.js) |

## Step-up flow

A summary; the detailed version with challenge, enrollment and the retry is in
[docs/architecture.md](docs/architecture.md#5-step-up-mfa-for-sensitive-actions).

```mermaid
sequenceDiagram
  participant U as Customer
  participant S as React SPA
  participant A as Orders API
  participant I as Auth0
  U->>S: Pay with saved card
  S->>A: POST /api/orders
  A-->>S: 401 insufficient_user_authentication (acr_values)
  S->>U: Confirm it's you
  U->>S: Verify
  S->>I: /authorize with acr_values (popup)
  I->>I: Step-up Action: challenge or enroll
  U->>I: Completes factor
  I->>I: Enrichment Action: adds mfa_at
  I-->>S: New access token
  S->>A: Retry POST /api/orders
  A-->>S: 201 Created
```

The challenge format is RFC 9470. The API decides what is sensitive; the SPA only reacts.

## Marketing enrichment

> The marketing team requires the identity solution to seamlessly enrich customer data during the
> authentication flow. This data must be reliably passed downstream to drive targeted marketing
> campaigns and deepen customer loyalty.

```mermaid
flowchart LR
  C[Customer] -->|logs in| UL[Auth0 Universal Login]
  UL --> A1[1. Step-up MFA]
  A1 --> A2[2. Marketing Consent]
  A2 -->|first login only| F[[Consent form]]
  F -->|answer saved in user_metadata| A2
  A2 --> A3[3. Token Enrichment]
  A3 -->|only with consent| CDP[(Marketing platform / CDP)]
  CDP -->|segment, tier, campaign| A3
  A3 -->|ID token claims| APP[Pizza 42 app]
  APP --> P[Personalized menu and offer]
```

**1. Ask once, during login.** The first time a customer logs in, the *Marketing Consent* Action shows
an Auth0 Form: "May we use your profile to personalize your menu and send you offers?". The answer is
saved in `user_metadata.marketing_consent` (with time, source and version) and is never asked again. It is
skipped for silent logins, refresh tokens and step-up, where nobody can answer.

**2. Enrich only with consent.** *Token Enrichment* fetches the profile from the marketing platform by
`pizza42_customer_id`, the key Pizza 42 shares with the platform. A login never waits on marketing:

| Concern | Handling |
|---|---|
| Platform slow or down | 1.5 s time limit, then a default profile (`source: fallback`); login continues |
| Load on the platform | Answer cached in Auth0's Action cache for 10 minutes |
| Unexpected data | Only `segment`, `loyalty_tier`, `favorite_category`, `campaign` are kept, as short strings |
| Credentials | `CDP_URL` and `CDP_API_KEY` are Action secrets, never in code |
| No platform configured | Built-in mock profile (`source: mock`), which this demo uses |

**3. Pass it to the app.** The ID token carries `marketing_consent` (`granted`, `declined` or `not_asked`)
and, only when granted, the `marketing` profile. The app sorts the menu by favorite category and shows
the campaign code. Nothing marketing-related goes into the access token or Auth0's user profile, and
the marketing platform stays the source of truth.

**In production**, data would flow on beyond the app as well:

- **Real CDP:** set `CDP_URL` / `CDP_API_KEY` on the Token Enrichment Action. It must be reachable from
  Auth0's cloud over HTTPS, so not `localhost`.
- **Marketing tools:** Auth0 Event Streams (user created, updated, deleted, including consent changes)
  and Log Streams (logins) deliver to the CDP, CRM or email tool with retries, keyed by
  `pizza42_customer_id`. Not built here.
- **One profile per person:** link accounts that share a verified email.

## Design decisions

- **The API enforces every rule.** Nothing depends on the UI hiding a button.
- **Two tokens, two purposes.** Marketing data is in the ID token only. The access token carries what the API needs: customer id, email status and `mfa_at`.
- **Elevation is short-lived.** `mfa_at` is set only in the transaction where the factor was completed. Refreshed or silently obtained tokens lose it.
- **The customer id is the join key.** The API never keys data by email or Auth0 user id.
- **Verification is re-read on demand.** "I've verified it" fetches new tokens, which re-runs the Action against the current profile.
- **Tokens are kept in memory**, with a silent-auth fallback on reload.
- **Consent before marketing.** No consent, no profile lookup and no marketing claims.
- **Marketing never blocks a login.** The CDP call has a time limit, a cache and a fallback.

## Setup

Requires Node 22.9+ and an Auth0 trial tenant.

### 1. Configure Auth0

**Option A - as code.** Use a fresh tenant: this replaces post-login bindings and the Google connection's settings.

1. Create a Machine to Machine application authorized for the **Auth0 Management API** with the
   `read`, `create` and `update` scopes for: `clients`, `connections`, `connections_options`,
   `resource_servers`, `actions`, `triggers`, `guardian_factors`, `mfa_policies`, `prompts`,
   `tenant_settings`, `forms`, `flows`, plus `read:client_keys` and `read:scim_config`. Not every combination exists; select those that do.
2. `cp auth0/config.example.json auth0/config.json` and fill it in.
3. `npm run auth0:deploy`
4. Connect the consent form: copy its ID from **Actions > Forms > Pizza 42 Marketing Consent** (starts
   with `ap_`), set it as `CONSENT_FORM_ID` under `AUTH0_KEYWORD_REPLACE_MAPPINGS` in `auth0/config.json`,
   and run `npm run auth0:deploy` again. Auth0 only assigns the ID when the form is created; until it is
   set, the consent step is skipped and customers show as "Not asked yet".
5. Delete that M2M application when you are done.

**Option B - Dashboard.**

Create each item in the [Auth0 configuration reference](#auth0-configuration-reference) with the values listed there:

1. **Applications > APIs**: the Orders API. Leave RBAC off.
2. **Applications > Applications**: the SPA, as a Single Page Application.
3. **Authentication > Authentication Profile**: Identifier First.
4. **Authentication > Database**: create `pizza42-customers`, turn on Passkeys and enable it for the SPA.
5. **Authentication > Social**: enable Google for the SPA.
6. **Security > Multi-factor Auth**: the factors, the policy and **Customize MFA Factors using Actions**.
7. **Actions > Forms**: create **Pizza 42 Marketing Consent** as in [marketing-consent.json](auth0/forms/marketing-consent.json):
   a rich-text intro, a Boolean field with ID `marketing_consent`, a Continue button, ending "resume flow".
8. **Actions > Library**: create the three files from `auth0/actions` as Login / Post Login Actions (Node 22).
   Add the secret `CONSENT_FORM_ID` (the form's ID) to *Marketing Consent*. Deploy them and add them to the
   Login flow in this order: **Step-up MFA, Marketing Consent, Token Enrichment**.

**Required after either option:** in **Applications > Pizza 42 SPA > Connections**, switch **off**
`Username-Password-Authentication`. Leave only `pizza42-customers` and `google-oauth2` on. If two
databases are enabled, Universal Login uses the tenant's default one, which has no passkeys, and you
only get a password field. The deploy cannot do this for you: auth0-deploy-cli sets a connection's
full list of apps, which would also cut off your other apps.

### 2. Configure and run the apps

```sh
npm install
cp client/.env.example client/.env   # domain + client ID of "Pizza 42 SPA"
cp server/.env.example server/.env   # domain
npm run dev                          # http://localhost:5173 (use localhost, not 127.0.0.1)
```

| File | Variable | Value |
|---|---|---|
| `client/.env` | `VITE_AUTH0_DOMAIN` | Your tenant domain, e.g. `dev-xxxx.us.auth0.com` |
| | `VITE_AUTH0_CLIENT_ID` | Client ID of **Pizza 42 SPA**, not of an M2M app |
| | `VITE_AUTH0_AUDIENCE` | `https://api.pizza42.com` |
| | `VITE_AUTH0_CACHE_LOCATION` | Optional: `localstorage` if reloads log you out |
| `server/.env` | `AUTH0_DOMAIN`, `AUTH0_AUDIENCE` | Same as the client |
| | `STEP_UP_MAX_AGE` | Optional: seconds one MFA covers sensitive actions (default `300`) |
| | `AUTH0_MGMT_CLIENT_ID`, `AUTH0_MGMT_CLIENT_SECRET` | Optional: enables **Resend email** (below) |

`VITE_*` values end up in the browser bundle, so never put a secret in `client/.env`.

**Resend email (optional).** Create a separate Machine to Machine application authorized for the Auth0
Management API with **only** `update:users`, and put its credentials in `server/.env`. Without them the
button answers `501 not_configured`. Don't reuse the deploy application, which can change most of the tenant.

### Run with Docker (alternative to step 2)

One image serves the built SPA and the API from the same origin, so no proxy or CORS is needed.

```sh
docker build -t pizza42 \
  --build-arg VITE_AUTH0_DOMAIN=your-tenant.us.auth0.com \
  --build-arg VITE_AUTH0_CLIENT_ID=<client ID of "Pizza 42 SPA"> .

docker run --rm -p 5173:3000 --env-file server/.env -e PORT=3000 pizza42   # http://localhost:5173
```

`-e PORT=3000` overrides the `PORT` line that `server/.env` may contain for `npm run dev`.

- **Port 5173 on the host** keeps the callback URLs already registered in Auth0 working. To serve the
  app on another URL, add it to the SPA's Callback, Logout and Web Origin URLs.
- **Build arguments** (`VITE_*`) are compiled into the browser bundle: rebuild to change them. They are
  public identifiers; never pass a secret as a build argument.
- **Runtime variables** come from `server/.env` (or `-e`): `AUTH0_DOMAIN` and `AUTH0_AUDIENCE` are
  required; `STEP_UP_MAX_AGE` and `AUTH0_MGMT_*` are optional. `CLIENT_ORIGIN` isn't needed in the image.
- The container runs as a non-root user, with production dependencies only, and has a health check on
  `/api/health`. Put HTTPS in front of it (load balancer or reverse proxy) outside local testing.
- Orders are in memory, so they reset when the container restarts.

When the server serves the SPA, it also sends a Content Security Policy that allows only your Auth0
domain, plus `Cross-Origin-Opener-Policy: same-origin-allow-popups` so the step-up popup can report back.

### Deploy to Amazon ECS Express Mode

The same image runs on ECS Express Mode (Fargate behind an HTTPS load balancer). Express Mode's
defaults don't match this app in a few places, so set these explicitly:

| Setting | Value | Why |
|---|---|---|
| Image | Built with `--platform linux/amd64`, pushed to ECR (or another registry the execution role can read) | Express Mode's default CPU architecture is x86_64 |
| Container port | `3000` | Express Mode defaults to 80 |
| Health check path | `/api/health` | The default path (`/ping` or `/`, depending on the doc) would only hit the SPA's `index.html` |
| Environment | `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`; optional `STEP_UP_MAX_AGE`, `AUTH0_MGMT_CLIENT_ID` | Don't set `PORT` or `CLIENT_ORIGIN` |
| Secrets | `AUTH0_MGMT_CLIENT_SECRET` from Secrets Manager (`valueFrom`), only if Resend email is used | The task execution role then also needs `secretsmanager:GetSecretValue` on that secret |
| Min / max tasks | `1` / `1` | Orders and rate limits are in memory, per task; Express Mode can otherwise scale to many tasks |
| CPU / memory | Defaults are enough | The app is small |

```sh
docker build --platform linux/amd64 -t pizza42 \
  --build-arg VITE_AUTH0_DOMAIN=your-tenant.us.auth0.com \
  --build-arg VITE_AUTH0_CLIENT_ID=<client ID of "Pizza 42 SPA"> .
```

After the service is created, add the HTTPS URL that ECS shows for it to
**Pizza 42 SPA**'s Allowed Callback, Logout and Web Origin URLs in Auth0, and to `callbacks`,
`allowed_logout_urls` and `web_origins` in [tenant.yaml](auth0/tenant.yaml). No rebuild is needed: the app
uses its own origin as the redirect URL.

**Logo on Auth0's login page (optional):** the image serves the logo at a stable URL,
`https://<your-service-url>/pizza42-logo.png`. Set it in Auth0 under **Branding > Universal Login > Logo
URL**. Public files (`/pizza42-logo.png`, `/assets/*`) send `Cross-Origin-Resource-Policy: cross-origin`
so other sites such as the Auth0 login page can display them; the API and `index.html` keep `same-origin`.

What the image already handles for running behind the load balancer:

- **TLS** ends at the load balancer; the container serves plain HTTP on port 3000 and sends HSTS.
- **Keep-alive** is 65 s, longer than the load balancer's 60 s idle timeout, avoiding intermittent 502s.
- **Graceful stop:** on SIGTERM (deployments, scale-in) it finishes in-flight requests and exits.
- **Logs** go to stdout, which Express Mode sends to CloudWatch Logs.

### 3. Test

`npm test` runs the API against locally signed tokens (forged, expired, wrong audience, missing scope, unverified email, stale MFA) and unit-tests both Actions. No tenant is needed.

## Auth0 configuration reference

Everything below is set by [tenant.yaml](auth0/tenant.yaml), except the two manual items marked ✋.

### Applications and API

| Item | Setting | Value | Why |
|---|---|---|---|
| **Pizza 42 SPA** (application) | Type / auth | Single Page Application, no client secret | Browser code can't keep a secret |
| | Grant types | Authorization Code (with PKCE), Refresh Token | No implicit flow |
| | Callback, Logout, Web Origin URLs | `http://localhost:5173` | Web Origins is needed for silent auth and the step-up popup |
| | Refresh tokens | Rotating; 30-day max, 15-day idle | Long sessions without long-lived access tokens |
| | Signing | RS256, OIDC conformant, first-party | |
| | ✋ Connections | Only `pizza42-customers` and `google-oauth2` | See "Required after either option" above |
| **Pizza 42 Orders API** | Identifier (audience) | `https://api.pizza42.com` | |
| | Signing / token lifetime | RS256, 900 s (15 min) | Short-lived; stale claims refresh quickly |
| | Scopes | `read:orders`, `write:orders`, `read:profile`, `write:profile` | `write:orders` is the one the brief asks for |
| | Allow Offline Access | On | Needed for refresh tokens |
| | Skip consent for first-party apps | On | Has no effect on `localhost` (see Troubleshooting) |
| | Access policy | Users: allow all. Machine to machine: deny all | Only customers acting for themselves get tokens |
| | RBAC | Off | All customers have the same rights |

### Connections and login

| Item | Setting | Value |
|---|---|---|
| **pizza42-customers** (database) | Passwords | On, policy "good", brute-force protection, open sign-up, no username |
| | Passkeys | On; offered as button and autofill (`challenge_ui: both`) |
| | Passkey enrollment | Offered at sign-up; offered again at later logins to password users (progressive) and on new devices (local) |
| **google-oauth2** | Keys | Auth0 developer keys (dev only); attributes `email`, `profile` |
| | Enabled apps | Only the SPA (the deploy disables it for other apps) |
| **Universal Login** | Experience / flow | New Universal Login, Identifier First (both needed for passkeys) |
| ✋ **Username-Password-Authentication** | Enabled apps | Must not include the SPA |

### MFA and Actions

| Item | Value |
|---|---|
| MFA factors | One-time password (authenticator app) and WebAuthn security keys. Others stay as they were |
| MFA policy | **Never**: logins aren't challenged; only the step-up Action asks |
| Customize MFA Factors using Actions | On (required by `challengeWithAny` / `enrollWithAny`) |
| Login flow | 1. **Pizza 42 Step-up MFA**, 2. **Pizza 42 Marketing Consent**, 3. **Pizza 42 Token Enrichment** (order matters). Replaces any existing post-login Actions |
| Action secrets | Marketing Consent: `CONSENT_FORM_ID` (set by the second deploy). Token Enrichment: optional `CDP_URL`, `CDP_API_KEY`, managed in the Dashboard and kept by redeploys |
| Form | **Pizza 42 Marketing Consent**: one Boolean field, `marketing_consent`; resumes the login when submitted |
| Runtime | Node 22, post-login trigger v3 |

**Step-up MFA:** runs only when the app sends `acr_values` for MFA. It challenges an enrolled factor, or
offers enrollment (once per user), and never runs on refresh-token exchanges.

**Marketing Consent:** on the first interactive login, shows the form and stores the answer in
`user_metadata.marketing_consent`. Never runs for silent logins, refresh tokens or step-up.

**Token Enrichment:** on first login, stores `app_metadata.pizza42_customer_id` (derived from the user
id, so it never changes). With consent, it looks up the marketing profile (see
[Marketing enrichment](#marketing-enrichment)). On every login it sets these claims, all prefixed `https://pizza42.com/`:

| Claim | ID token | Access token | Used for |
|---|:-:|:-:|---|
| `customer_id` | ✓ | ✓ | "Your account" display; the API's key for orders |
| `marketing_consent` (`granted`, `declined`, `not_asked`) | ✓ | | Deciding whether to personalize |
| `marketing` (segment, loyalty tier, favorite category, campaign, source); only with consent | ✓ | | Personalizing the menu |
| `auth_methods` | ✓ | | Showing how the user signed in |
| `email_verified` | | ✓ | Email gate for orders |
| `mfa_at` | | ✓ | Step-up; only in the token issued right after MFA |

### Not configured, and why

| Item | Status |
|---|---|
| Email provider | Auth0's built-in provider, for testing only. Production: add one under **Branding > Email Provider** (also needed to customize templates) |
| Verification email | Sent by Auth0 on sign-up; needs **Branding > Email Templates > Verification Email** enabled |
| Custom domain | None. Set one before production; passkeys are bound to the login domain |
| Google keys | Developer keys. Use your own Google OAuth client in production |
| Attack protection, branding, RBAC roles | Tenant defaults |

### Applications you create by hand

| Application | Type | Management API scopes | Lifetime |
|---|---|---|---|
| Deploy (`auth0/config.json`) | Machine to Machine | See Option A | Delete after setup |
| Resend email (`server/.env`) | Machine to Machine | `update:users` only | Optional; keep while the feature is used |

## Troubleshooting

| You see | Cause / fix |
|---|---|
| "Auth0 is not configured" | A value is missing in `client/.env` |
| `Missing AUTH0_DOMAIN / AUTH0_AUDIENCE` | A value is missing in `server/.env` |
| Callback URL mismatch | Opened a URL other than `http://localhost:5173`, or wrong client ID |
| Only a password field, no passkey | `Username-Password-Authentication` is enabled for the SPA, the user signed up with Google, or the browser is a private window |
| "Authorize App" consent screen | Expected on `localhost`, once per user: Auth0 can't verify a localhost callback, so it can't skip consent. Accept it. It doesn't appear on a real HTTPS domain |
| "Service not found: https://api.pizza42.com" | The API wasn't created; rerun `npm run auth0:deploy` |
| "missing claim" under Your account | The Actions aren't in the Login flow |
| No consent question; account shows "Not asked yet" | `CONSENT_FORM_ID` not set: do step 4 of Option A |
| No segment or offer | Expected unless consent is "Yes". To ask again, delete `marketing_consent` from the user's metadata |
| Profile source "Default (platform unavailable)" | The CDP timed out or failed; see the Action's logs |
| Deploy: `403 insufficient_scope` for forms | Add the `forms` and `flows` scopes to the deploy application |
| Order refused with "Verify your email" | Expected until the email is verified; then click **I've verified it** |
| No verification email | Check spam, the Verification Email template, and **Monitoring > Logs** |
| Resend email answers `501 not_configured` | `AUTH0_MGMT_*` is not set in `server/.env` |
| Step-up popup blocked or times out | Allow popups for localhost; enrollment must finish within 5 minutes |
| Asked for MFA again | More than `STEP_UP_MAX_AGE` seconds passed, or the page was reloaded. By design |
| Reload logs you out | Third-party cookies blocked; set `VITE_AUTH0_CACHE_LOCATION=localstorage` |
| Deploy: `403 insufficient_scope` | Add the named scope to the deploy application |

## Demo script

1. Browse the menu signed out.
2. **Sign up** with email and create a passkey, then answer the consent question with **yes**. The menu
   reorders for your segment and shows a code; "Your account" shows the customer ID, consent and segment.
   A second user who answers **no** gets the default menu and no segment.
3. Order with cash: the API answers `403 email_not_verified`.
4. Verify the email, click **I've verified it**, order again: success.
5. Pay with the **saved card**: step-up prompt, enroll an authenticator app, order confirmed.
6. Edit the address within 5 minutes: no second prompt. Later, or after a reload: challenged again.
7. Open **Token & API inspector** to compare both tokens and the API responses.
8. Log out, then log in with the passkey, or with Google.

## Known limits

- The store is in memory, and the address and card are sample data.
- Customers can't change their marketing answer in the app yet. Production needs that (via the Management
  API or a preferences form) for consent withdrawal.
- Signing up with email and later using Google with the same email creates two customers. Production would add account linking, restricted to verified emails.
- A user with no factor enrolls during their first step-up, so that first enrollment is only as strong as the current session. Production should re-authenticate first, or enroll at onboarding.
- Any customer may request any of the API's scopes, as all customers have the same rights. Add RBAC once staff roles exist.
- Use your own Google OAuth keys, email provider and a custom domain in production. Passkeys are bound to the login domain, so set the custom domain before users enroll.
- If reloads log you out because the browser blocks third-party cookies, set `VITE_AUTH0_CACHE_LOCATION=localstorage` for the demo.
