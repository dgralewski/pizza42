import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { auth, requiredScopes } from 'express-oauth2-jwt-bearer';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { ApiError, errorHandler } from './errors.js';
import { assertRecentMfa, requireCustomer, requireVerifiedEmail } from './policies.js';
import { MENU, createStore } from './store.js';
import { parseAddress, parseOrder } from './validation.js';

export function createApp({
  auth: authOptions,
  clientOrigin,
  stepUpMaxAge = 300,
  sendVerificationEmail = null,
  store = createStore(),
  staticDir = null, // built SPA to serve from the same origin (Docker image)
  auth0Origin = null, // e.g. https://tenant.us.auth0.com, allowed by the CSP
}) {
  const app = express();
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Token calls and the silent-auth iframe go to Auth0; avatars come from Google/Gravatar.
          connectSrc: ["'self'", ...(auth0Origin ? [auth0Origin] : [])],
          frameSrc: auth0Origin ? [auth0Origin] : ["'none'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          // auth0-spa-js runs refresh-token calls in a Web Worker created from a blob: URL.
          workerSrc: ["'self'", 'blob:'],
          // HTTPS is enforced by whatever terminates TLS in front of the container; upgrading
          // here would break plain http://localhost in some browsers.
          upgradeInsecureRequests: null,
        },
      },
      // The step-up popup reports back through window.opener; "same-origin" would cut it off.
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    }),
  );
  if (clientOrigin) app.use(cors({ origin: clientOrigin, exposedHeaders: ['WWW-Authenticate'] }));
  app.use(express.json({ limit: '10kb' }));

  // --- Public ---
  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/menu', (req, res) => res.json(MENU));

  // --- Everything below needs a valid access token (signature, iss, aud, exp) ---
  app.use('/api', auth(authOptions));

  app.get('/api/orders', requiredScopes('read:orders'), requireCustomer, (req, res) => {
    res.json(store.listOrders(req.customerId));
  });

  app.post(
    '/api/orders',
    requiredScopes('write:orders'),
    requireCustomer,
    requireVerifiedEmail,
    (req, res) => {
      const order = parseOrder(req.body);
      // Paying cash is low risk; charging a stored card is not.
      if (order.paymentMethod === 'saved_card') assertRecentMfa(req, stepUpMaxAge);
      res.status(201).json(store.addOrder(req.customerId, order));
    },
  );

  app.get('/api/profile', requiredScopes('read:profile'), requireCustomer, (req, res) => {
    res.json(store.getProfile(req.customerId));
  });

  app.put('/api/profile/address', requiredScopes('write:profile'), requireCustomer, (req, res) => {
    const address = parseAddress(req.body);
    assertRecentMfa(req, stepUpMaxAge);
    res.json(store.setAddress(req.customerId, address));
  });

  app.post(
    '/api/verification-email',
    rateLimit({
      windowMs: 10 * 60_000,
      limit: 3,
      keyGenerator: (req) => req.auth.payload.sub,
      handler: (req, res, next) =>
        next(new ApiError(429, 'rate_limited', 'Too many requests, try again later')),
    }),
    async (req, res) => {
      if (!sendVerificationEmail) {
        throw new ApiError(
          501,
          'not_configured',
          'Resending is not set up on the server (AUTH0_MGMT_CLIENT_ID / AUTH0_MGMT_CLIENT_SECRET)',
        );
      }
      // Always the caller's own account; never an id supplied by the client.
      await sendVerificationEmail(req.auth.payload.sub);
      res.status(202).json({ sent: true });
    },
  );

  app.use('/api', (req, res, next) => next(new ApiError(404, 'not_found', 'Not found')));

  if (staticDir) {
    // Public files (images, JS, CSS) may be embedded by other sites, e.g. the logo on
    // Auth0's login page. Helmet's default CORP "same-origin" would block that, so these
    // get "cross-origin". The API and index.html keep "same-origin".
    const staticHeaders = (res, filePath) => {
      if (path.basename(filePath) === 'index.html') {
        res.set('Cache-Control', 'no-cache');
        return;
      }
      res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    };
    // Vite's hashed files never change under the same name: cache them for a year.
    app.use(
      '/assets',
      express.static(path.join(staticDir, 'assets'), {
        index: false,
        maxAge: '1y',
        immutable: true,
        setHeaders: staticHeaders,
      }),
    );
    // Stable URLs from client/public (e.g. /pizza42-logo.png) can change: short cache.
    app.use(express.static(staticDir, { index: false, maxAge: '1h', setHeaders: staticHeaders }));
    app.get('/{*path}', (req, res) => {
      res.set('Cache-Control', 'no-cache').sendFile(path.join(staticDir, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
