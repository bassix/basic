# SSR build, development toolchain and non-root runtime of the frontend image.
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS build
WORKDIR /app/frontend
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=1 NG_CLI_ANALYTICS=false
COPY frontend/package.json frontend/yarn.lock frontend/.yarnrc.yml ./
# vips-tools renders the mail logo PNG from an SVG-only brand (frontend/tools/brand/build.mjs).
RUN corepack enable && apk add --no-cache bash vips-tools && yarn install --immutable
COPY bin/lib/cpu-count.sh /app/bin/lib/cpu-count.sh
COPY frontend/ ./
COPY docs/handbook/ /app/docs/handbook/
# The token pipeline of the frontend reads ../design/tokens.json.
COPY design/ /app/design/
RUN yarn build:public
# The runtime stage copies exactly dist/public and the nginx image its browser/ subdirectory: a failing check stops the image.
RUN node tools/delivery-check.mjs dist/public

FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS dev
WORKDIR /app
# The control-room server reads the git history, runs bin/ai-log-stats.sh (bash, jq) and writes its snapshots to /data (a volume owned by node).
RUN corepack enable && apk add --no-cache bash git jq vips-tools && mkdir -p /app/dist/public/browser /app/node_modules /var/cache/yarn /data && chown node:node /app /app/node_modules /var/cache/yarn /data
# Yarn needs space for archive conversion and an executable location for temporary command wrappers.
ENV COREPACK_HOME=/var/cache/yarn/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0 YARN_GLOBAL_FOLDER=/var/cache/yarn TMPDIR=/var/cache/yarn
COPY --chmod=0755 docker/node/start-dev.sh /usr/local/bin/start-dev
COPY docker/node/start-dev-supervisor.mjs /usr/local/bin/start-dev-supervisor.mjs
COPY --chmod=0755 docker/node/healthcheck-dev.sh /usr/local/bin/healthcheck-dev
# The frontend bind mount is /app, so its ../bin/lib helper resolves below /bin.
COPY bin/lib/cpu-count.sh /bin/lib/cpu-count.sh
USER node
EXPOSE 4000 4200 4201
# Until start:docker exists, serve the public app on the nginx upstream port.
CMD ["start-dev"]

FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS runtime
ENV NODE_ENV=production SSR_PORT=4000 PORT=4000 NG_ALLOWED_HOSTS=127.0.0.1,localhost
WORKDIR /app
COPY --from=build /app/frontend/dist/public /app/dist/public
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 CMD wget -q -O /dev/null "http://127.0.0.1:${SSR_PORT}/healthz" || exit 1
CMD ["node", "dist/public/server/server.mjs"]
