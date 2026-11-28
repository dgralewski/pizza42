import { createApp } from './app.js';
import { createVerificationMailer } from './verification-email.js';

const {
  AUTH0_DOMAIN,
  AUTH0_AUDIENCE,
  AUTH0_MGMT_CLIENT_ID,
  AUTH0_MGMT_CLIENT_SECRET,
  PORT = 3001,
  CLIENT_ORIGIN, // only needed when the SPA is served from another origin
  STATIC_DIR, // set in the Docker image: serve the built SPA from this server
  STEP_UP_MAX_AGE = 300,
} = process.env;

if (!AUTH0_DOMAIN || !AUTH0_AUDIENCE) {
  console.error('Missing AUTH0_DOMAIN / AUTH0_AUDIENCE. Copy server/.env.example to server/.env');
  process.exit(1);
}

const app = createApp({
  auth: {
    issuerBaseURL: `https://${AUTH0_DOMAIN}`,
    audience: AUTH0_AUDIENCE,
    tokenSigningAlg: 'RS256',
  },
  clientOrigin: CLIENT_ORIGIN,
  staticDir: STATIC_DIR,
  auth0Origin: `https://${AUTH0_DOMAIN}`,
  stepUpMaxAge: Number(STEP_UP_MAX_AGE),
  sendVerificationEmail: createVerificationMailer({
    domain: AUTH0_DOMAIN,
    clientId: AUTH0_MGMT_CLIENT_ID,
    clientSecret: AUTH0_MGMT_CLIENT_SECRET,
  }),
});

const server = app.listen(PORT, (err) => {
  if (err) throw err;
  console.log(`Pizza 42 API listening on http://localhost:${PORT}`);
});

// Behind an AWS load balancer (60 s idle timeout), Node must keep idle connections open
// longer than the balancer does, or it closes sockets the balancer still reuses (502s).
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

// ECS (and `docker stop`) sends SIGTERM. As PID 1, Node ignores it unless handled, so the
// task would be killed after the stop timeout. Finish in-flight requests, then exit.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    console.log(`${signal} received, shutting down`);
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
