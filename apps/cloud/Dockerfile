# Perus Cloud web application. Build from the repository root:
#   docker build -f apps/cloud/Dockerfile -t perus-cloud .
FROM node:24-bookworm-slim AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY apps/cloud/package.json apps/cloud/
COPY apps/pos/package.json apps/pos/
COPY packages/shared/package.json packages/shared/
RUN npm ci --no-audit --no-fund

FROM deps AS dev
COPY . .
WORKDIR /app/apps/cloud
CMD ["node", "../../node_modules/next/dist/bin/next", "dev", "-p", "3000", "-H", "0.0.0.0"]

FROM deps AS build
COPY . .
# Fetches the Inter typeface once; the browser of a customer never talks to Google.
RUN NEXT_STANDALONE=1 npm run build -w @perus/cloud

FROM node:24-bookworm-slim AS production
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/apps/cloud/.next/standalone ./
COPY --from=build /app/apps/cloud/.next/static ./apps/cloud/.next/static
COPY --from=build /app/apps/cloud/public ./apps/cloud/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/cloud/server.js"]
