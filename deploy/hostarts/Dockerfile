# Multi-stage production Dockerfile for PâtisGest on Hostarts (Algiers)
FROM node:22-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
FROM base AS deps
COPY patisgest-app/package.json patisgest-app/package-lock.json ./
RUN npm ci
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY patisgest-app ./
RUN node scripts/fetch-tessdata.mjs && node scripts/fetch-tessdata.mjs --check
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG PATISGEST_MODE_GRATUIT=1
ARG NEXT_PUBLIC_EDITEUR_RAISON_SOCIALE=""
ARG NEXT_PUBLIC_EDITEUR_STATUT=""
ARG NEXT_PUBLIC_EDITEUR_RC=""
ARG NEXT_PUBLIC_EDITEUR_NIF=""
ARG NEXT_PUBLIC_EDITEUR_NIS=""
ARG NEXT_PUBLIC_EDITEUR_AI=""
ARG NEXT_PUBLIC_EDITEUR_ADRESSE=""
ARG NEXT_PUBLIC_EDITEUR_EMAIL=""
ARG NEXT_PUBLIC_EDITEUR_TEL=""
ARG NEXT_PUBLIC_HEBERGEUR_NOM="Hostarts — Datacenter Alger, Algérie"
ARG NEXT_PUBLIC_ANPDP_REF=""
ENV NODE_ENV=production
RUN npm run build
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV TZ=Africa/Algiers
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/tesseract.js ./node_modules/tesseract.js
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/tesseract.js-core ./node_modules/tesseract.js-core
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server.js"]
