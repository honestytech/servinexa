FROM node:22-alpine AS builder
WORKDIR /app/admin-web
COPY admin-web/package.json admin-web/package-lock.json ./
RUN npm ci
RUN ln -s /app/admin-web/node_modules /app/node_modules
COPY admin-web ./
COPY web/lib/api.ts web/lib/sso.ts web/lib/onboarding.ts /app/web/lib/
COPY web/app/globals.css /app/web/app/globals.css
COPY web/components/ui.tsx /app/web/components/ui.tsx
ARG API_INTERNAL_URL
ENV API_INTERNAL_URL=$API_INTERNAL_URL NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3002 HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /app/admin-web/.next/standalone ./
COPY --from=builder --chown=node:node /app/admin-web/.next/static ./admin-web/.next/static
USER node
EXPOSE 3002
CMD ["node", "admin-web/server.js"]
