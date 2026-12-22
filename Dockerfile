FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
RUN npm ci --include=dev
COPY . .
RUN npm run dataset && npm run build
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["sh","-c","npm run seed && exec node --import tsx apps/api/src/server.ts"]
