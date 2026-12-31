# PHP FPM image stages with native GD AVIF and PECL IMAP (step 13).
FROM php:8.5-fpm-alpine@sha256:51414d5291758fe27f58a64c7e8a078465d32cc7dcef7bda803f5b36019802e0 AS base

ARG IMAP_VERSION=1.0.3

RUN set -eux; \
    apk add --no-cache --virtual .build-deps $PHPIZE_DEPS \
        freetype-dev icu-dev imap-dev krb5-dev openssl-dev libavif-dev libjpeg-turbo-dev libpng-dev libpq-dev libwebp-dev libzip-dev; \
    docker-php-ext-configure gd --with-freetype --with-jpeg --with-webp --with-avif; \
    docker-php-ext-install -j"$(nproc)" bcmath exif gd intl pcntl pdo_mysql pdo_pgsql zip; \
    printf '\n' | pecl install "imap-${IMAP_VERSION}"; \
    docker-php-ext-enable imap; \
    rm -rf /tmp/pear; \
    runDeps="$(scanelf --needed --nobanner --format '%n#p' --recursive /usr/local/lib/php/extensions \
        | tr ',' '\n' | sort -u \
        | awk 'system("[ -e /usr/local/lib/" $1 " ]") == 0 { next } { print "so:" $1 }')"; \
    apk add --no-cache --virtual .basic-run-deps $runDeps \
        fcgi icu-data-full; \
    apk del --no-network .build-deps; \
    php -m

# PO dependency decision #739: explicit demo imports back up their own database and media.
RUN apk add --no-cache mariadb-client=11.8.10-r0 postgresql17-client=17.12-r0 bash=5.3.9-r1 jq=1.8.2-r0

COPY --chmod=0755 bin/backup.sh bin/_base.sh bin/_project.sh /var/www/html/bin/
COPY bin/lib/env-value.sh bin/lib/fs-probe.sh bin/lib/media-lock.sh bin/lib/mail-lock.sh /var/www/html/bin/lib/
COPY docker/php/content-model.sh /var/www/html/docker/php/content-model.sh

# Override the base image's access format (%R is the FastCGI remote address).
RUN set -eux; \
    printf '%s\n' '; basic: health check of docker-compose.php.yml' '[www]' 'ping.path = /ping' 'access.format = "%m %s"' \
        > /usr/local/etc/php-fpm.d/zz-basic.conf; \
    mkdir -p /var/www/html/backend/public /var/www/html/backend/var/cache /var/www/html/backend/var/data /var/tmp/php-uploads \
        /var/www/html/backend/var/log /var/www/html/backend/var/sessions /var/www/html/backend/var/share \
        /var/www/html/backend/var/media /var/www/html/backend/var/media/private /var/www/html/backend/var/media/public /var/www/html/backend/var/media/protected /var/www/html/backend/var/mail; \
    chown www-data:www-data /var/www/html/backend/var/cache /var/www/html/backend/var/data /var/tmp/php-uploads \
        /var/www/html/backend/var/log /var/www/html/backend/var/sessions /var/www/html/backend/var/share \
        /var/www/html/backend/var/media /var/www/html/backend/var/media/private /var/www/html/backend/var/media/public /var/www/html/backend/var/media/protected /var/www/html/backend/var/mail; \
    chmod 0700 /var/tmp/php-uploads /var/www/html/backend/var/mail

COPY docker/php/conf.d/app.ini $PHP_INI_DIR/conf.d/app.ini
COPY --chmod=0755 docker/php/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
COPY --chmod=0755 docker/php/media-entrypoint.sh /usr/local/bin/media-entrypoint.sh

WORKDIR /var/www/html/backend
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["php-fpm"]

FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS frontend-build
WORKDIR /app/frontend
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=1 NG_CLI_ANALYTICS=false
COPY frontend/package.json frontend/yarn.lock frontend/.yarnrc.yml ./
RUN corepack enable && apk add --no-cache bash && yarn install --immutable
COPY bin/lib/cpu-count.sh /app/bin/lib/cpu-count.sh
COPY frontend/ ./
COPY docs/handbook/ /app/docs/handbook/
# The token pipeline of the frontend reads ../design/tokens.json.
COPY design/ /app/design/
# The static admin for nginx (backend/public/admin/, docker/nginx/admin-static.inc); build:admin fails on a fake API in
# the bundle (R-32-23) or an index.html that breaks the admin CSP (R-95-33). The placeholder serves a public-only workspace.
RUN if node -e 'process.exit(typeof require("./package.json").scripts?.["build:admin"] === "string" ? 0 : 1)'; then \
        yarn build:admin; \
    else \
        mkdir -p dist/admin/browser; \
    fi

FROM base AS backend-build
COPY --from=composer:2@sha256:b6dcd72ca98fa19d0e5b8476de179859704891fad06dd9e0b96833d4c430a5fc /usr/bin/composer /usr/bin/composer
ENV COMPOSER_ALLOW_SUPERUSER=1 COMPOSER_NO_INTERACTION=1
WORKDIR /var/www/html/backend
COPY backend/composer.json backend/composer.lock ./
RUN composer install --no-dev --no-scripts --no-autoloader --prefer-dist --no-progress
COPY backend/ ./
# The production kernel validates project privacy fragments while installing assets.
COPY content/ /var/www/html/content/
# FrameworkBundle provides assets:install even without symfony/asset; boot with synthetic build values only.
RUN set -eux; \
    composer dump-autoload --no-dev --optimize --no-scripts; \
    APP_ENV=prod APP_DEBUG=0 APP_SECRET=build-only-not-a-secret \
        DEFAULT_URI=https://build.invalid CORS_ALLOW_ORIGIN='^https://build\.invalid$' DB=mariadb \
        DATABASE_URL='mysql://build:build@build.invalid:3306/build?serverVersion=11.4.0-MariaDB' \
        php bin/console assets:install public --no-interaction; \
    rm -rf tests bin/phpunit var/* phpunit.dist.xml .phpunit.cache .php-cs-fixer.dist.php phpstan.dist.neon; \
    test ! -e .env.local; test ! -e .env.dev.local; test ! -e .env.prod.local

FROM base AS prod

RUN mv "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini"
COPY docker/php/conf.d/opcache-prod.ini $PHP_INI_DIR/conf.d/opcache-prod.ini
COPY --from=backend-build /var/www/html/backend /var/www/html/backend
COPY --from=frontend-build /app/frontend/dist/admin/browser/ /var/www/html/backend/public/admin/
# Legal templates live next to backend/, so the default APP_CONTENT_DIR (<project_dir>/../content) resolves; root-owned, read-only for www-data.
COPY content/ /var/www/html/content/
COPY frontend/libs/core/contexts/customers/countries.json /var/www/html/frontend/libs/core/contexts/customers/countries.json
# The e-mail templates read their fixed colours and fonts from the generated token set (R-95-53).
COPY design/tokens.email.json /var/www/html/design/tokens.email.json
COPY fixtures/demo/ /var/www/html/fixtures/demo/
COPY fixtures/project/ /var/www/html/fixtures/project/
RUN set -eux; \
    mkdir -p /var/www/html/backend/var/cache /var/www/html/backend/var/data /var/www/html/backend/var/log \
        /var/www/html/backend/var/sessions /var/www/html/backend/var/share /var/www/html/backend/var/media /var/www/html/backend/var/media/private /var/www/html/backend/var/media/public /var/www/html/backend/var/media/protected /var/www/html/backend/var/mail; \
    chown www-data:www-data /var/www/html/backend/var/cache /var/www/html/backend/var/data \
        /var/www/html/backend/var/log /var/www/html/backend/var/sessions /var/www/html/backend/var/share \
        /var/www/html/backend/var/media/private /var/www/html/backend/var/media/public /var/www/html/backend/var/media/protected /var/www/html/backend/var/mail; \
    chmod 0700 /var/www/html/backend/var/mail
# Last step of the assembly: the image ships the whole /var/www/html tree (backend with vendor, public, content) and
# nginx copies its public part into the edge image (docker/nginx/Dockerfile), so axe (#185) must not be in it. grep exit
# 0 = found (fail), 1 = none (pass), 2 = unreadable or missing (fail); `@axe-core/` is covered by `axe-core`. The
# index.php test fails an empty tree.
RUN set -eu; \
    test -f /var/www/html/backend/public/index.php; \
    rc=0; grep -rlE 'axe-core|Deque Systems' /var/www/html || rc=$?; \
    case "$rc" in \
        1) ;; \
        0) echo 'axe code in the production image (#185)' >&2; exit 1 ;; \
        *) echo "delivery check could not read /var/www/html (grep exit $rc)" >&2; exit 1 ;; \
    esac
ENV APP_ENV=prod APP_DEBUG=0
# Only the commit is baked in: the version is a runtime value (compose environment), so a retag needs no rebuild.
ARG APP_COMMIT=dev
ENV APP_COMMIT=$APP_COMMIT APP_VERSION=dev
USER www-data

FROM base AS dev

RUN set -eux; \
    mv "$PHP_INI_DIR/php.ini-development" "$PHP_INI_DIR/php.ini"; \
    mkdir -p /var/cache/composer /var/www/html/backend/vendor /var/www/html/backend/var/media-locks; \
    chown www-data:www-data /var/cache/composer /var/www/html/backend/vendor /var/www/html/backend/var/media-locks; \
    chmod 0700 /var/www/html/backend/var/media-locks
COPY --from=composer:2@sha256:b6dcd72ca98fa19d0e5b8476de179859704891fad06dd9e0b96833d4c430a5fc /usr/bin/composer /usr/bin/composer
USER www-data
