# Multi-stage Dockerfile for a single-container deployment on Render (SERVE_FRONTEND=true)
FROM node:22-alpine AS frontend-builder

WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci

COPY frontend/ ./
ARG VITE_API_URL=/api
ENV VITE_API_URL=${VITE_API_URL}
RUN npm run build

FROM node:22-alpine AS production

WORKDIR /app

# Install Backend production dependencies only
COPY backend/package*.json ./backend/
RUN npm --prefix backend ci --omit=dev && npm cache clean --force

# Copy Backend source, Database schema/seed/master data, static images & built Frontend
COPY backend/src ./backend/src
COPY database ./database
COPY frontend/public/images ./frontend/public/images
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

# Run as non-root user for container security
RUN chown -R node:node /app
USER node

ENV NODE_ENV=production
ENV PORT=5000
ENV SERVE_FRONTEND=true
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "backend/src/server.js"]
