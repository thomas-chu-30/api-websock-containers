FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM dependencies AS build
ARG ADAPTER
RUN case "$ADAPTER" in api|websocket) ;; *) echo 'ADAPTER must be api or websocket' >&2; exit 1 ;; esac
COPY tsconfig.json ./
COPY apps ./apps
COPY libs ./libs
# Compile only the chosen entry point, including its shared library imports.
RUN npm run "build:${ADAPTER}" && mv "dist/${ADAPTER}" /app/selected-dist

FROM node:24-alpine AS runtime
ARG ADAPTER
ARG GIT_VERSION=dev
ARG GIT_REVISION=unknown
RUN case "$ADAPTER" in api|websocket) ;; *) echo 'ADAPTER must be api or websocket' >&2; exit 1 ;; esac
LABEL org.opencontainers.image.version="$GIT_VERSION" \
      org.opencontainers.image.revision="$GIT_REVISION" \
      org.opencontainers.image.title="api-websock-containers/$ADAPTER"
ENV NODE_ENV=production ADAPTER=$ADAPTER
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build --chown=node:node /app/selected-dist ./dist
COPY --chown=node:node scripts/start-container.cjs ./scripts/start-container.cjs
USER node
# Both adapters have an HTTP health endpoint. Each service sets its own PORT.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "const port=process.env.PORT||(process.env.ADAPTER==='api'?3000:3001);fetch('http://127.0.0.1:'+port+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "scripts/start-container.cjs"]
