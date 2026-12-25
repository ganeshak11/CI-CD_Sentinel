# Stage 1: Install dependencies
FROM node:22-alpine AS deps
WORKDIR /app

# npm install, not npm ci: package-lock.json is gitignored
COPY package*.json ./
RUN npm install

# Stage 2: Build the application
FROM node:22-alpine AS builder
WORKDIR /app

# Copy dependencies and source code
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Disable Next.js telemetry during build
ENV NEXT_TELEMETRY_DISABLED=1

# Where /api is forwarded to. next.config.mjs is read at build time, so runtime env is too late
ARG BACKEND_URL=http://backend:3001
ENV BACKEND_URL=$BACKEND_URL

# The repo has no public/ yet; create it so the COPY below always works
RUN mkdir -p public && npm run build

# Stage 3: Production environment
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Copy necessary files for production
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.mjs ./next.config.mjs

USER node

EXPOSE 3000

CMD ["npm", "run", "start"]
