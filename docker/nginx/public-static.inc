location = / {
    proxy_pass http://node:4000;
    proxy_http_version 1.1;
    # The baseline of every answer of the rendering server (#2137): hide what the upstream may send, then set it once.
    include /etc/nginx/conf.d/security-headers.inc;
    proxy_hide_header Referrer-Policy;
    proxy_hide_header X-Content-Type-Options;
    proxy_hide_header Permissions-Policy;
    proxy_set_header Host $host;
    proxy_set_header X-Request-Id $request_id;
    proxy_set_header X-Forwarded-For $client_addr;
    proxy_set_header X-Forwarded-Proto $forwarded_proto;
    proxy_set_header X-Forwarded-Host $forwarded_host;
    proxy_set_header X-Forwarded-Port $forwarded_port;
    proxy_set_header X-Forwarded-Prefix "";
    proxy_set_header Forwarded "";
}

location ~ ^/(?<lang>en|de|pl|fr|es|nl|it)$ {
    error_page 418 = @ssr;
    if ($request_uri !~ "^/(?:en|de|pl|fr|es|nl|it)(?:\?|$)") {
        return 418;
    }
    root /var/www/html/frontend/dist/public/browser;
    include /etc/nginx/conf.d/security-headers.inc;
    include /tmp/public-csp.inc;
    try_files /$lang/index.html @ssr;
}

# Every HTML file that nginx serves itself (index.csr.html, prerendered pages) carries the nonce policy of the SSR server:
# docker/nginx/entrypoint-public-csp.sh writes /tmp/public-csp.inc (R-95-33, docs/security.md). A missing file falls
# through to location / and then to the SSR server, which sends its own policy. /api/ and /admin/ are excluded: their
# prefix locations lose to any matching regex, and the admin keeps its own policy (admin-index.inc); case-insensitive
# for case-folding development mounts. An address that ends in index.html is a second address of its page: like one with a slash at the
# end, the SSR server leads it to the one address (#3036), so redirects between addresses of the website have one home.
location ~* "^/(?!api/|admin/).*\.html$" {
    error_page 418 = @ssr;
    if ($request_uri ~* "^[^?]*(?:[%\x5c]|//|/\.\.?(?:/|\?|$)|/index\.html(?:\?|$))") {
        return 418;
    }
    root /var/www/html/frontend/dist/public/browser;
    include /etc/nginx/conf.d/security-headers.inc;
    include /tmp/public-csp.inc;
    try_files $uri @ssr;
}

# Hashed build assets (the same match as ssr-assets.inc) never change: a year, immutable. Unhashed files below revalidate.
location ~ "^/(?!api/|admin/|mcr/)(?:[^/]+/)*[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(?:m?js|css|woff2?)$" {
    limit_conn per_ip_static 128;
    limit_except GET HEAD {
        deny all;
    }
    root /var/www/html/frontend/dist/public/browser;
    include /etc/nginx/conf.d/security-headers.inc;
    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri @asset_missing;
}

# A missing build asset (hashed chunk, bundle, stylesheet, font, image, source map) is a 404 that no cache may keep (issue 1417): the SSR
# fallback below would answer it with a language-prefix redirect, and an outer proxy that ignores Cache-Control then serves that redirect
# in place of the script after a deploy. Pages (no asset extension) keep their redirects. The root sitemap.xml and robots.txt have backend routes before this include.
# The API, the admin and the MCR paths are excluded: their files are served by their own locations.
# @asset_missing (default.conf) answers 404 with no-store.
location ~* "^/(?!api/|admin/|mcr/).*\.(?:m?js|css|map|woff2?|ttf|otf|eot|png|jpe?g|gif|svg|webp|avif|ico|webmanifest)$" {
    # Served from disk, never PHP: a high cap in a zone of its own (limits.inc), so a page load that fans out to 30+ parallel requests
    # is not answered 429 (#1441). API locations keep per_ip 20; /media/ has its own per_ip_media 64.
    limit_conn per_ip_static 128;
    limit_except GET HEAD {
        deny all;
    }
    root /var/www/html/frontend/dist/public/browser;
    include /etc/nginx/conf.d/security-headers.inc;
    add_header Cache-Control "no-cache" always;
    try_files $uri @asset_missing;
}

location / {
    error_page 418 = @ssr;
    if ($request_uri ~ "^[^?]*(?:[%\x5c]|//|/\.\.?(?:/|\?|$))") {
        return 418;
    }
    root /var/www/html/frontend/dist/public/browser;
    include /etc/nginx/conf.d/security-headers.inc;
    try_files $uri @ssr;
}

location @ssr {
    proxy_pass http://node:4000;
    proxy_http_version 1.1;
    # The baseline of every answer of the rendering server (#2137): hide what the upstream may send, then set it once.
    include /etc/nginx/conf.d/security-headers.inc;
    proxy_hide_header Referrer-Policy;
    proxy_hide_header X-Content-Type-Options;
    proxy_hide_header Permissions-Policy;
    proxy_set_header Host $host;
    proxy_set_header X-Request-Id $request_id;
    proxy_set_header X-Forwarded-For $client_addr;
    proxy_set_header X-Forwarded-Proto $forwarded_proto;
    proxy_set_header X-Forwarded-Host $forwarded_host;
    proxy_set_header X-Forwarded-Port $forwarded_port;
    proxy_set_header X-Forwarded-Prefix "";
    proxy_set_header Forwarded "";
}
