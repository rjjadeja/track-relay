# syntax=docker/dockerfile:1

# Build with the directory of this file as context: docker build -t track-relay-api .
FROM node:26-alpine AS base
WORKDIR /app/backend
# The migration engine needs OpenSSL.
RUN apk add --no-cache openssl

FROM base AS build
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/ ./
RUN npm run build

FROM base AS dependencies
ENV NODE_ENV=production
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY backend/prisma.config.ts ./
COPY backend/prisma ./prisma
# Loads the migration engine now, because the running container cannot write to its files.
RUN npx prisma version

FROM base
ENV NODE_ENV=production
COPY --from=dependencies /app/backend ./
COPY --from=build /app/backend/dist ./dist
# The API serves its own contract from this path.
COPY docs/api/openapi.yaml /app/docs/api/openapi.yaml
USER node
EXPOSE 8082
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-8082}/health" || exit 1
CMD ["sh", "-c", "node node_modules/prisma/build/index.js migrate deploy && exec node dist/main.js"]
