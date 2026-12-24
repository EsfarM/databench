# Stage 1: Build frontend (Vite + React + TypeScript)
FROM node:22-alpine AS client-builder
WORKDIR /app/client
COPY client/package.json ./
RUN npm install
COPY client/ ./
COPY server/src/modules/sql-lab/planAnalyzer.ts /app/server/src/modules/sql-lab/planAnalyzer.ts
RUN npm run build

# Stage 2: Build backend (Express + TypeScript)
FROM node:22-alpine AS server-builder
WORKDIR /app/server
COPY server/package.json ./
RUN npm install
COPY server/ ./
RUN npm run build

# Stage 3: Production runtime
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

COPY server/package.json ./server/package.json
RUN cd server && npm install --omit=dev

COPY --from=server-builder /app/server/dist ./server/dist
COPY --from=client-builder /app/client/dist ./client/dist

EXPOSE 8080

USER node
CMD ["node", "server/dist/index.js"]
