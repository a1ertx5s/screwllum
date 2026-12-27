# Build the backend and the real-API frontend in one stage, then ship only the
# runtime files and production dependencies.
FROM node:22-bookworm-slim AS builder

WORKDIR /app
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

RUN corepack enable && corepack prepare pnpm@10.32.1 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
COPY screwllum-ui ./screwllum-ui
COPY docs/plans/frontend/api ./docs/plans/frontend/api

RUN pnpm install --frozen-lockfile \
 && pnpm --dir screwllum-ui install --frozen-lockfile \
 && pnpm build \
 && pnpm --dir screwllum-ui build:live

FROM node:22-bookworm-slim AS runtime

LABEL org.opencontainers.image.title="Screwllum" \
      org.opencontainers.image.description="Local-first authorized security testing agent with a Web workspace" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="0.1.1" \
      org.opencontainers.image.source="https://github.com/a1ertx5s/screwllum"

ENV NODE_ENV=production
ENV SCREWLLUM_HOME=/data
ENV SCREWLLUM_STATIC_DIR=/app/screwllum-ui/dist
ENV HOME=/home/node
WORKDIR /app

# Common utilities for Pi's Bash tool. This is not a full security toolbox;
# extend the image if a workflow needs additional tools.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      bash \
      ca-certificates \
      curl \
      dnsutils \
      file \
      git \
      iproute2 \
      jq \
      netcat-openbsd \
      openssl \
      procps \
      python3 \
      ripgrep \
      xxd \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data \
 && chown node:node /data

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/apps/server ./apps/server
COPY --from=builder --chown=node:node /app/packages ./packages
COPY --from=builder --chown=node:node /app/docs/plans/frontend/api ./docs/plans/frontend/api
COPY --from=builder --chown=node:node /app/screwllum-ui/dist ./screwllum-ui/dist

USER node
EXPOSE 3840
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3840/api/setup/status').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/server/dist/src/index.js", "--host", "0.0.0.0", "--port", "3840", "--allow-non-loopback"]
