# Static-export image.
#
# `next build` runs with `output: "export"` (see next.config.ts), so the build
# produces a fully static site in /app/out and the runtime image needs nothing
# but a small static file server.

FROM node:20.12-alpine AS builder

# Pinned: the lockfile is resolved by this pnpm version, and pnpm >= 10 also
# reads the dependency build-script policy from pnpm-workspace.yaml.
#
# 不要换回 corepack：node:20.12-alpine 自带 corepack 0.25.2，
# `corepack prepare pnpm@12.14.0 --activate` 会打印 "Preparing ... for immediate
# activation..." 然后**什么也没装**，下一步 `pnpm install` 直接挂在
# Cannot find module '/root/.cache/node/corepack/v1/pnpm/12.14.0/bin/pnpm.cjs'。
# npm 全局安装是确定的，实测 pnpm 12.14.0 在 Node 20.12 上能跑。
RUN npm install --global pnpm@12.14.0

WORKDIR /app

# HUSKY=0: the build context excludes .git, so the `prepare` hook has nothing
# to install into.
ENV HUSKY=0
ENV NEXT_TELEMETRY_DISABLED=1

# NEXT_PUBLIC_* values are inlined into the static bundle at build time — they
# cannot be supplied at container start. Pass them as build args instead.
ARG NEXT_PUBLIC_BASE_URL=http://localhost:3000
ARG NEXT_PUBLIC_API_KEY=
ARG NEXT_PUBLIC_API_URL=
ARG NEXT_PUBLIC_CHARACTER_CARD_API_URL=
ARG NEXT_PUBLIC_CHARACTER_CARD_RAW_BASE_URL=
ARG NEXT_PUBLIC_UPDATE_CHECK_REPO=
ENV NEXT_PUBLIC_BASE_URL=${NEXT_PUBLIC_BASE_URL} \
    NEXT_PUBLIC_API_KEY=${NEXT_PUBLIC_API_KEY} \
    NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL} \
    NEXT_PUBLIC_CHARACTER_CARD_API_URL=${NEXT_PUBLIC_CHARACTER_CARD_API_URL} \
    NEXT_PUBLIC_CHARACTER_CARD_RAW_BASE_URL=${NEXT_PUBLIC_CHARACTER_CARD_RAW_BASE_URL} \
    NEXT_PUBLIC_UPDATE_CHECK_REPO=${NEXT_PUBLIC_UPDATE_CHECK_REPO}

# Dependency layer first, for image caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build


FROM node:20.12-alpine AS runner

RUN npm install --global serve@14.2.8

WORKDIR /app

COPY --from=builder /app/out ./out

EXPOSE 3000

# Deliberately no `-s`: single-page mode answers every path with index.html,
# which breaks the per-route prerendered pages of the static export
# (`/character` must serve character.html, not the landing page). `serve` maps
# extensionless paths to the matching .html file on its own.
CMD ["serve", "out", "-l", "3000", "--no-clipboard"]
