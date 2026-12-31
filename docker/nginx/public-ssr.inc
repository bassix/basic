# Hashed and unhashed build assets are served from disk (ssr-assets.inc, #1441, #1465). The development overlay mounts an empty
# ssr-assets-dev.inc over that include: the dev image has no browser build on disk and the Angular dev server serves the
# hashed names itself, so the catch-all below proxies them.
include /etc/nginx/conf.d/ssr-assets.inc;

location / {
    proxy_pass http://node:4000;
    proxy_http_version 1.1;
    # The baseline of every answer of the rendering server (#2137): hide what the upstream may send, then set it once.
    include /etc/nginx/conf.d/security-headers.inc;
    proxy_hide_header Referrer-Policy;
    proxy_hide_header X-Content-Type-Options;
    proxy_hide_header Permissions-Policy;
    include /etc/nginx/conf.d/ssr-upgrade.inc;
    proxy_set_header Host $host;
    proxy_set_header X-Request-Id $request_id;
    proxy_set_header X-Forwarded-For $client_addr;
    proxy_set_header X-Forwarded-Proto $forwarded_proto;
    proxy_set_header X-Forwarded-Host $forwarded_host;
    proxy_set_header X-Forwarded-Port $forwarded_port;
    proxy_set_header X-Forwarded-Prefix "";
    proxy_set_header Forwarded "";
}
