# Internal API listener for server-side rendering (#190). The node container calls the API here (SSR_API_BASE_URL,
# default http://nginx:8081) instead of port 80: the visitor's own page request already passed the edge limits, while on
# port 80 every SSR call shares the per_ip connection budget of the node container's single address and a busy site would
# answer its own pages with 429. Application limits in PHP are unchanged.
#
# Attack surface: the listener is never published. No Compose `ports:` entry may name 8081 and Caddy must keep proxying
# only to nginx:8080; either would be a defect. It refuses the trusted edge peer (Caddy) and serves an allowlist of the
# GET and HEAD routes that SSR calls (site, greeting, operator, navigation, legal, managed pages, public blog reads, comments), plus GET /api/media/by-key/<key> and /api/media/files/by-key/<key> (public media lookups, R-35-30; the key pattern is the same as in the API route) and exactly GET /api/newsletter/lists (the sign-up section's availability, #1361) and exactly GET /api/forms/token under /api/forms/ (92, revised 2026-10-28: the
# token is a stateless HMAC issuance with no state to protect, and SSR embeds it in the contact form). Everything else
# answers 404 (admin, login, password, upload, media files), so the routes with a per-visitor budget stay keyed on the real
# visitor. A new GET route that SSR calls must be added to the allowlist, otherwise it answers 404 here and the page
# shows its fallback.
#
# $client_addr is not overridden: the map in default.conf honours X-Forwarded-For only on port 8080 from the trusted
# edge peer, so PHP sees the connection address of the caller, and fastcgi-php.inc replaces any client-sent header.
server {
    listen 8081;
    server_name _;
    root /var/www/html/backend/public;
    access_log /dev/stdout safe;
    add_header X-Request-Id $request_id always;

    if ($trusted_edge) {
        return 403;
    }

    location / {
        return 404;
    }

    location ~ ^/api/(?:greeting|operator|site|navigation|legal/.+)$ {
        limit_except GET HEAD {
            deny all;
        }
        try_files /nonexistent /index.php$is_args$args;
    }

    # Managed pages (/api/pages/<language>/<path>) and the public blog reads (lists, post, taxonomy terms, Atom feed); the
    # languages are the seven the API knows (a build-out's narrower set is answered by PHP with 404).
    location ~ ^/api/(?:feed|pages/(?:en|de|pl|fr|es|nl|it)/.*|blog/(?:posts|tags|categories|posts/(?:en|de|pl|fr|es|nl|it)/[^/]+|(?:categories|tags)/(?:en|de|pl|fr|es|nl|it)/.+|feed/(?:en|de|pl|fr|es|nl|it)))$ {
        limit_except GET HEAD {
            deny all;
        }
        try_files /nonexistent /index.php$is_args$args;
    }

    location ~ ^/api/media/(?:files/)?by-key/[a-z0-9][a-z0-9_-]*$ {
        limit_except GET HEAD {
            deny all;
        }
        try_files /nonexistent /index.php$is_args$args;
    }

    location = /api/comments {
        limit_except GET HEAD {
            deny all;
        }
        try_files /nonexistent /index.php$is_args$args;
    }

    location = /api/forms/token {
        limit_except GET {
            deny all;
        }
        try_files /nonexistent /index.php$is_args$args;
    }

    # The public newsletter lists with the availability flag (#1361): the sign-up section decides during SSR whether it
    # renders. Read-only; subscribe, confirm and the preference calls stay off this listener.
    location = /api/newsletter/lists {
        limit_except GET HEAD {
            deny all;
        }
        try_files /nonexistent /index.php$is_args$args;
    }

    location = /index.php {
        internal;
        set $php_upstream php:9000;
        fastcgi_pass $php_upstream;
        include /etc/nginx/conf.d/fastcgi-php.inc;
        fastcgi_param HTTP_COOKIE "";
        fastcgi_hide_header Set-Cookie;
    }
}
