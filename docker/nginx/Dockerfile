# Static assets come from the matching Compose php and node build contexts.
FROM nginx:stable-alpine@sha256:caf4e1e032a20f9c3c5e28fc7f25ffd768ad8677b4975c54193075997b3a97e3

RUN sed -i -e '/^user /d' -e 's|^pid .*|pid /tmp/nginx.pid;|' /etc/nginx/nginx.conf \
    && printf '%s\n' \
        'client_body_temp_path /tmp/client_temp;' \
        'proxy_temp_path /tmp/proxy_temp;' \
        'fastcgi_temp_path /tmp/fastcgi_temp;' \
        'uwsgi_temp_path /tmp/uwsgi_temp;' \
        'scgi_temp_path /tmp/scgi_temp;' \
        > /etc/nginx/conf.d/temp-paths.conf

COPY docker/nginx/default.conf docker/nginx/*.inc /etc/nginx/conf.d/
# The base image's entrypoint renders templates with the EDGE_* variables into /tmp (read-only root, writable tmpfs).
# The default trusts a documentation address (TEST-NET-1), i.e. no real peer, if the variable is not passed.
COPY docker/nginx/edge-trust.inc.template /etc/nginx/templates/edge-trust.inc.template
ENV EDGE_CADDY_ADDR=192.0.2.1 NGINX_ENVSUBST_OUTPUT_DIR=/tmp NGINX_ENVSUBST_FILTER=^EDGE_
COPY --chmod=755 docker/nginx/entrypoint-http-redirect.sh /docker-entrypoint.d/26-http-redirect.sh
ARG NGINX_PUBLIC_MODE=ssr
ARG NGINX_ADMIN_MODE=static
COPY docker/nginx/public-${NGINX_PUBLIC_MODE}.inc /etc/nginx/conf.d/public-mode.inc
# Static public mode only reads it (public-static.inc); harmless in the SSR mode.
COPY --chmod=755 docker/nginx/entrypoint-public-csp.sh /docker-entrypoint.d/25-public-csp.sh
COPY docker/nginx/admin-${NGINX_ADMIN_MODE}.inc /etc/nginx/conf.d/admin-mode.inc
# The control room exists only in the development overlay.
COPY docker/nginx/mcr-off.inc /etc/nginx/conf.d/mcr-mode.inc
COPY --from=php-image /var/www/html/backend/public/ /var/www/html/backend/public/
COPY --from=node-image /app/dist/public/browser/ /var/www/html/frontend/dist/public/browser/

USER nginx

HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
    CMD wget -q -O /dev/null http://127.0.0.1/nginx-health || exit 1
