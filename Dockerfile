# SIXT City: production build served by `vite preview` (static game + the API middlewares:
# SIXT MCP proxy, telemetry, OpenAI realtime sessions). Build context = repository root,
# because the car models (models/) and MCP snapshots (mcp-docs/) live next to sixt-city/.
FROM node:22-slim AS build
WORKDIR /app
COPY sixt-city/package.json sixt-city/package-lock.json ./sixt-city/
RUN cd sixt-city && npm ci --no-audit --no-fund
COPY models ./models
COPY mcp-docs/responses ./mcp-docs/responses
COPY sixt-city ./sixt-city
RUN cd sixt-city && npm run build && node tools/precompress.mjs

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/sixt-city
EXPOSE 8080
CMD ["sh", "-c", "exec node node_modules/vite/bin/vite.js preview --host 0.0.0.0 --port ${PORT:-8080} --strictPort"]
