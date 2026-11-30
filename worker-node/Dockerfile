FROM node:22-slim

WORKDIR /app

COPY worker-node/package.json ./worker-node/package.json
COPY worker-node/tsconfig.json ./worker-node/tsconfig.json
COPY worker-node/src ./worker-node/src
COPY lib/languages.ts ./lib/languages.ts
COPY lib/translation-provider.ts ./lib/translation-provider.ts

WORKDIR /app/worker-node
RUN npm install --omit=dev && npm install tsx

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["npx", "tsx", "src/server.ts"]
