# Dormant Gate-only image: bin/ci-image.sh stages this recipe alone, without application data.
ARG BASE_IMAGE
FROM ${BASE_IMAGE}

ARG PLAYWRIGHT_VERSION
ARG INPUTS_HASH
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/basic-gate/browsers
LABEL basic.gate-image.inputs-hash="${INPUTS_HASH}"

RUN set -eux; \
    npm --prefix /opt/basic-gate install --no-package-lock --no-audit --no-fund "playwright@${PLAYWRIGHT_VERSION}"; \
    node /opt/basic-gate/node_modules/playwright/cli.js install --with-deps chromium; \
    chmod -R a+rX /opt/basic-gate; \
    apt-get clean; \
    rm -rf /var/lib/apt/lists/* /root/.npm /tmp/*
