# streaks-service image. Small, runs as a non-root user, production dependencies only.
FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app

# Copy the dependency files first: Docker caches this layer, so `npm ci` only re-runs when they change.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY scripts ./scripts
COPY migrations ./migrations

USER node
EXPOSE 3002

# /health needs no token and does not touch the database.
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3002/health || exit 1

CMD ["node", "src/server.js"]
