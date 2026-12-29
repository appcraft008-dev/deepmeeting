# DeepMeeting Dockerfile (web + worker use the same image)

FROM node:22-bookworm-slim AS deps
WORKDIR /app

# System deps for Prisma + audio tooling
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ffmpeg \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS build
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ffmpeg \
  && rm -rf /var/lib/apt/lists/*

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Prisma client generation is needed for type-safe imports under src/generated/prisma
RUN npx prisma generate
RUN DATABASE_URL=file:/app/data/build.db npm run build -- --webpack

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV CHROME_BIN=/usr/bin/chromium

RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl \
    ffmpeg chromium fonts-noto-cjk fonts-liberation \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production

# Keep node_modules (includes tsx used by worker)
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
# Needed for tsx path alias resolution ("@/*") when running the worker
COPY --from=build /app/tsconfig.json ./tsconfig.json
# Prisma v7 uses prisma.config.ts for migrate commands
COPY --from=build /app/prisma.config.ts ./prisma.config.ts
COPY --from=build /app/public ./public
COPY --from=build /app/.next ./.next
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/src ./src
COPY --from=build /app/scripts/speaker-turns.py ./scripts/speaker-turns.py
COPY --from=build /app/scripts/staging-preview-smoke.mjs ./scripts/staging-preview-smoke.mjs
COPY --from=build /app/scripts/meeting-recovery-fixture.mjs ./scripts/meeting-recovery-fixture.mjs

# runtime data dir will be bind-mounted by docker-compose
EXPOSE 4000

CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "4000"]
