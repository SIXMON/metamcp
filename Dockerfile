# Use the official uv image as base
FROM ghcr.io/astral-sh/uv:debian AS base

# Install Node.js and pnpm directly
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    gnupg \
    # Not piped into bash: a failed download would go unnoticed and the older
    # Node.js of Debian would be installed instead
    && curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource.sh \
    && bash /tmp/nodesource.sh \
    && rm /tmp/nodesource.sh \
    && apt-get install -y --no-install-recommends nodejs \
    && npm install -g pnpm@10.29.3 \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# Install dependencies only when needed
FROM base AS deps
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# Copy root package files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY turbo.json ./

# Copy package.json files from all workspaces
COPY apps/frontend/package.json ./apps/frontend/
COPY apps/backend/package.json ./apps/backend/
COPY packages/eslint-config/package.json ./packages/eslint-config/
COPY packages/trpc/package.json ./packages/trpc/
COPY packages/typescript-config/package.json ./packages/typescript-config/
COPY packages/zod-types/package.json ./packages/zod-types/

# Install dependencies
RUN pnpm install --frozen-lockfile

# Builder stage
FROM base AS builder
WORKDIR /app

# Copy node_modules from deps stage
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/frontend/node_modules ./apps/frontend/node_modules
COPY --from=deps /app/apps/backend/node_modules ./apps/backend/node_modules
COPY --from=deps /app/packages ./packages

# Copy source code
COPY . .

# Build all packages and apps
RUN pnpm build && rm -rf apps/frontend/.next/cache

# Library preloaded into MetaMCP's own processes (see the file); the base image
# ships gcc
FROM base AS hide-process
COPY docker/hide-process.c /tmp/
RUN gcc -Os -Wall -Werror -shared -fPIC -o /tmp/hide-process.so /tmp/hide-process.c

# Production runner stage
FROM base AS runner
WORKDIR /app

# OCI image labels
LABEL org.opencontainers.image.source="https://github.com/SIXMON/metamcp"
LABEL org.opencontainers.image.description="MetaMCP - aggregates MCP servers into a unified MetaMCP"
LABEL org.opencontainers.image.licenses="MIT"
LABEL org.opencontainers.image.title="MetaMCP"
LABEL org.opencontainers.image.vendor="metatool-ai"

# Install curl for health checks
RUN apt-get update && apt-get install -y --no-install-recommends curl postgresql-client && apt-get clean && rm -rf /var/lib/apt/lists/*

# Create non-root user with proper home directory
RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 --home /home/nextjs nextjs && \
    mkdir -p /home/nextjs/.cache/node/corepack /home/nextjs/.cache/uv /home/nextjs/.npm && \
    chown -R nextjs:nodejs /home/nextjs

COPY --from=hide-process --chmod=755 /tmp/hide-process.so /usr/local/lib/metamcp/

# Users for STDIO servers, one each. They only serve when the container is
# started as root on a kernel without Landlock (see docker-entrypoint.sh).
RUN for uid in $(seq 20000 20999); do \
        echo "mcp-$uid:x:$uid:$uid::/var/lib/metamcp/servers/$uid:/usr/sbin/nologin" >&3; \
        echo "mcp-$uid:x:$uid:" >&4; \
    done 3>>/etc/passwd 4>>/etc/group && \
    install -d -m 0711 -o nextjs -g nodejs /var/lib/metamcp/servers

# The health check starts with the container's whole environment. Its curl gets
# a capability it never uses, since Linux keeps processes out of the ones that
# have more privileges; where capabilities are not granted, a program that can
# be executed but not read is protected too.
RUN apt-get update && apt-get install -y --no-install-recommends libcap2-bin && \
    install -m 0711 /usr/bin/curl /usr/local/lib/metamcp/curl && \
    setcap cap_net_raw+p /usr/local/lib/metamcp/curl && \
    apt-get purge -y libcap2-bin && apt-get clean && rm -rf /var/lib/apt/lists/*

# /app stays owned by root: STDIO MCP servers run as nextjs too, and must not
# be able to change MetaMCP's own code.

# Production dependencies, installed from the lockfile (reproducible, pinned
# versions and integrity hashes). drizzle-kit, which runs the migrations, is a
# backend dependency pinned by the lockfile. They come before the application,
# which changes more often, so that an upgrade only downloads the latter.
ENV NODE_ENV=production
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/frontend/package.json ./apps/frontend/
COPY apps/backend/package.json ./apps/backend/
COPY packages/eslint-config/package.json ./packages/eslint-config/
COPY packages/trpc/package.json ./packages/trpc/
COPY packages/typescript-config/package.json ./packages/typescript-config/
COPY packages/zod-types/package.json ./packages/zod-types/
RUN pnpm install --prod --frozen-lockfile

# Built packages and applications
COPY --from=builder /app/packages/trpc/dist ./packages/trpc/dist
COPY --from=builder /app/packages/zod-types/dist ./packages/zod-types/dist
COPY --from=builder /app/apps/backend/dist ./apps/backend/dist
COPY --from=builder /app/apps/backend/drizzle ./apps/backend/drizzle
COPY --from=builder /app/apps/backend/drizzle.config.ts ./apps/backend/
COPY --from=builder /app/apps/frontend/.next ./apps/frontend/.next
# Read by `next start` (proxyTimeout): without it, requests proxied to the
# backend are cut after 30 seconds
COPY --from=builder /app/apps/frontend/next.config.js ./apps/frontend/
COPY --from=builder /app/apps/frontend/forwarded-for.cjs ./apps/frontend/
# The only part of /app that is written at run time
RUN install -d -o nextjs -g nodejs ./apps/frontend/.next/cache

COPY --chmod=755 docker-entrypoint.sh ./

# Shown in the interface and to MCP clients
ARG METAMCP_VERSION=
ENV METAMCP_VERSION=$METAMCP_VERSION

# nextjs:nodejs, as numbers: Kubernetes can then tell that it is not root
USER 1001:1001

# Expose frontend port (Next.js)
EXPOSE 12008

# Health check
HEALTHCHECK --interval=30s --timeout=30s --start-period=5s --retries=3 \
    CMD ["/usr/local/lib/metamcp/curl", "-fsS", "http://localhost:12008/health"]

# Start both backend and frontend
CMD ["./docker-entrypoint.sh"]
