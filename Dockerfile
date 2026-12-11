# Backend Container (Render / Railway / VPS — Split Deployment mặc định)
FROM node:22-alpine AS backend-prod

WORKDIR /app

# Cài đặt dependencies Backend (chỉ production)
COPY backend/package*.json ./backend/
RUN npm --prefix backend ci --omit=dev && npm cache clean --force

# Copy mã nguồn Backend, Database schema/seed & thư mục ảnh sản phẩm
COPY backend/src ./backend/src
COPY database ./database
COPY frontend/public/images ./frontend/public/images

# Chạy bằng user non-root để tăng bảo mật container
RUN chown -R node:node /app
USER node

WORKDIR /app/backend
ENV NODE_ENV=production
ENV PORT=5000
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]
