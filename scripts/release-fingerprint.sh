#!/usr/bin/env bash
set -euo pipefail

git ls-tree -r "${1:-HEAD}" -- \
  .dockerignore .github/actions .github/workflows/ci.yml .github/workflows/cd-staging.yml \
  .github/workflows/release-production.yml Dockerfile docker-compose.staging.yml \
  docker-compose.prod.yml deployment/deepmeeting eslint.config.mjs next.config.ts \
  package.json package-lock.json postcss.config.mjs prisma.config.ts prisma public scripts src tsconfig.json |
  openssl dgst -sha256 -r | cut -d ' ' -f 1
