# Development only: the Angular dev server pushes hot reload over a WebSocket, which needs the upgrade handshake.
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection $connection_upgrade;
# The Vite dev server, /@ng/component, chunks and the hot-reload WebSocket open far more than 20 concurrent connections
# from one address (parallel e2e workers, Caddy's HTTP/2 fan-out). A location-level limit_conn replaces the server-level
# one for this location only: PHP, auth, forms and media locations keep 20 (default.conf). This include sits in the only
# location that proxies the dev server (location / in public-ssr.inc); the vite-deps location sets its own. The zone is
# separate (per_ip_dev, limits.inc): connections count per zone, so these would otherwise add up with the 20 of the API.
limit_conn per_ip_dev 1000;
