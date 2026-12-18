FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci
FROM dependencies AS build
COPY tsconfig.json ./
COPY apps ./apps
COPY libs ./libs
RUN npm run build
FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
USER node
FROM runtime AS api
ENV PORT=3000
COPY --from=build --chown=node:node /app/dist/api ./dist/api
EXPOSE 3000
CMD ["node", "dist/api/apps/api/src/main.js"]
FROM runtime AS websocket
ENV PORT=3001
COPY --from=build --chown=node:node /app/dist/websocket ./dist/websocket
EXPOSE 3001
CMD ["node", "dist/websocket/apps/websocket/src/main.js"]
