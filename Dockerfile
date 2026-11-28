# syntax=docker/dockerfile:1

# Pizza 42: one image serving the React SPA and the Express API from the same origin.
#
#   docker build -t pizza42 \
#     --build-arg VITE_AUTH0_DOMAIN=your-tenant.us.auth0.com \
#     --build-arg VITE_AUTH0_CLIENT_ID=<Pizza 42 SPA client id> .
#   docker run --rm -p 5173:3000 --env-file server/.env -e PORT=3000 pizza42
#
# -e PORT=3000 overrides a PORT line in server/.env (used by `npm run dev`).
#
# The VITE_* values are compiled into the browser bundle, so they are build arguments.
# They are public identifiers, never secrets. Server settings are runtime variables.
#
# Amazon ECS Express Mode (Fargate): build with --platform linux/amd64 (Express Mode's
# default CPU architecture) and set the service's container port to 3000 and its health
# check path to /api/health. See "Deploy to Amazon ECS Express Mode" in the README.

# Pinned for reproducible builds; bump deliberately.
ARG NODE_IMAGE=node:22.23.5-alpine

# ---------- 1. Build the SPA ----------
FROM ${NODE_IMAGE} AS build
WORKDIR /app

# Install dependencies first, so this layer is cached until a lockfile changes.
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci --no-audit --no-fund

COPY client client
ARG VITE_AUTH0_DOMAIN
ARG VITE_AUTH0_CLIENT_ID
ARG VITE_AUTH0_AUDIENCE=https://api.pizza42.com
ARG VITE_AUTH0_CACHE_LOCATION=memory
RUN test -n "$VITE_AUTH0_DOMAIN" && test -n "$VITE_AUTH0_CLIENT_ID" \
      || (echo "Pass --build-arg VITE_AUTH0_DOMAIN=... and VITE_AUTH0_CLIENT_ID=..." >&2 && exit 1)
RUN npm run build -w client

# ---------- 2. Runtime: API + static files, production dependencies only ----------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    STATIC_DIR=/app/client/dist
WORKDIR /app

# Apply Alpine security fixes released after the base image was built (e.g. openssl, zlib).
RUN apk upgrade --no-cache

COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci --omit=dev -w server --no-audit --no-fund && npm cache clean --force

COPY server/src server/src
COPY --from=build /app/client/dist client/dist

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" || exit 1
CMD ["node", "server/src/index.js"]
