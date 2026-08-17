FROM node:24-alpine AS dependencies

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV TZ=UTC
ENV PORT=1234

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 collaboration

COPY --from=dependencies --chown=collaboration:nodejs /app/node_modules ./node_modules
COPY --chown=collaboration:nodejs package.json ./
COPY --chown=collaboration:nodejs src ./src

USER collaboration
EXPOSE 1234

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD nc -z 127.0.0.1 1234 || exit 1

CMD ["node", "--max-old-space-size=512", "src/server.js"]
