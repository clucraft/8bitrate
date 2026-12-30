FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# The dependencies that stay are plain JavaScript, so one build serves every architecture.
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-alpine
RUN apk add --no-cache su-exec tzdata
WORKDIR /app
ENV NODE_ENV=production CONFIG_DIR=/config TAUTULLI_DIR=/tautulli PORT=8182 PUID=99 PGID=100 NODE_OPTIONS=--disable-warning=ExperimentalWarning
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/shared ./shared
COPY --from=build /app/server ./server
COPY --from=build /app/demo ./demo
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
EXPOSE 8182
VOLUME /config
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" >/dev/null || exit 1
ENTRYPOINT ["/entrypoint.sh"]
