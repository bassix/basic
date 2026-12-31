# Hashed build assets (main-, chunk-, styles-<hash>.js/.css, hashed fonts; the hash is 8 base64url characters: mixed case, may
# contain - or _, as in chunk-B0llck-t.js) are served from disk by nginx, like in the static
# mode: the nginx image carries the browser build of the node image (docker/nginx/Dockerfile). They are cheap static files,
# and one page load fans out to 30+ parallel requests behind an HTTP/2 proxy, so they get the high cap of their own zone
# (limits.inc) instead of the 20 of per_ip (#1441). The location can never reach the SSR render: it has no proxy, a miss is the
# cheap 404 of @asset_missing (default.conf), and only GET and HEAD are allowed, whatever the encoding of the path (nginx
# matches and looks up the decoded URI). Unhashed files below use the same disk-only budget without immutable caching.
# Pages that reach node keep per_ip 20. /media/ is excluded by its ^~ location in default.conf (per_ip_media 64).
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

# Fonts, images, favicon and other unhashed build files: the same extensions and exclusions as public-static.inc.
# A miss is an uncacheable 404, never an SSR render; only hashed assets above get immutable caching.
location ~* "^/(?!api/|admin/|mcr/).*\.(?:m?js|css|map|woff2?|ttf|otf|eot|png|jpe?g|gif|svg|webp|avif|ico|webmanifest)$" {
    limit_conn per_ip_static 128;
    limit_except GET HEAD {
        deny all;
    }
    root /var/www/html/frontend/dist/public/browser;
    include /etc/nginx/conf.d/security-headers.inc;
    # The revalidation node's express.static sent for these files: a logo, font or manifest replaced under the same name
    # must not stay stale through heuristic freshness. Hashed files above carry immutable instead.
    add_header Cache-Control "no-cache" always;
    try_files $uri @asset_missing;
}
