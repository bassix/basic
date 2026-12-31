# basic · prebuilt CI job image (#1067): everything the PR pipeline otherwise installs at the start of every job.
# One image for the jobs that need PHP, Node, Yarn, Composer, git, jq, the shell self-test tools, gitleaks and the
# documentation tools. It is built by bin/ci-image.sh from this file plus the .gitea/scripts/setup-*.sh scripts it runs, so
# the image holds exactly what those scripts install in a stock container (one source of truth for every version and
# checksum), and its tag is the hash of those inputs. The same scripts skip all work when the tools are already present,
# so a job also runs on the stock images (repository variable CI_JOB_IMAGE unset, docs/ci.md).
# Linux/amd64 (both runner hosts); arm64 builds work for local proofs.
# Playwright: the Chromium system libraries are in the image (apt-get install-deps), the browsers are not. Chromium
# is about 150 MB and only the E2E jobs (release PRs, nightly) use it; they keep it in the actions/cache entry
# keyed by the Playwright version, which a pull of a bigger image would not beat.
FROM php:8.5-cli@sha256:9236fd373d3bcda0659cf94838a744bd79791419292958963f8c6b34a0071554

ARG YARN_VERSION=4.18.0
ARG PLAYWRIGHT_VERSION=1.63.0
ARG MARKDOWNLINT_CLI2_VERSION=0.24.0
ARG INPUTS_HASH=unknown

ENV DEBIAN_FRONTEND=noninteractive \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    COMPOSER_ALLOW_SUPERUSER=1

LABEL org.opencontainers.image.title="basic-ci" \
      org.opencontainers.image.description="Prebuilt job image of the basic CI pipeline (docker/ci, issue 1067)" \
      org.opencontainers.image.source="https://github.com/bassix/basic" \
      basic.ci-image.inputs-hash="${INPUTS_HASH}"

COPY setup-*.sh /opt/basic-ci/

# PHP 8.5 extensions, git, c-client and Composer (setup-php.sh, setup-composer.sh); Node 24 with Corepack (setup-node.sh)
RUN set -eux; \
    /opt/basic-ci/setup-php.sh; \
    /opt/basic-ci/setup-node.sh

# Yarn from Corepack (the shim is enabled, the release is cached so that no job downloads it), markdownlint-cli2 as a global
# package (setup-docs.sh then only adds Lychee), jq 1.7.1 and gitleaks; make, python3, openssl and tzdata for the shell
# self-tests (the job `scripts`); the Chromium system libraries of Playwright for the E2E jobs.
RUN set -eux; \
    corepack enable; \
    corepack prepare "yarn@${YARN_VERSION}" --activate; \
    npm install --global --no-audit --no-fund "markdownlint-cli2@${MARKDOWNLINT_CLI2_VERSION}"; \
    /opt/basic-ci/setup-jq.sh; \
    /opt/basic-ci/setup-gitleaks.sh; \
    /opt/basic-ci/setup-docs.sh; \
    apt-get -o Acquire::Retries=6 update -qq; \
    apt-get -o Acquire::Retries=6 install -y -qq --no-install-recommends make python3 openssl tzdata xz-utils; \
    npx --yes "playwright@${PLAYWRIGHT_VERSION}" install-deps chromium; \
    apt-get clean; \
    rm -rf /var/lib/apt/lists/* /usr/src/php /root/.npm /root/.cache/ms-playwright /tmp/*

# smoke test of the build itself
RUN set -eux; \
    php -v; node --version; corepack yarn --version; composer --version; git --version; jq --version; gitleaks version; \
    lychee --version; markdownlint-cli2 --help | head -n 1; make --version | head -n 1; python3 --version
