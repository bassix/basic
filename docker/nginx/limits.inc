# Applied before PHP; keys use the resolved client address ($client_addr, default.conf), not Caddy's.
# Empty keys bypass the upload zone: library lists and readiness polls consume no upload budget.
map $request_method $upload_limit_key {
    POST $client_addr;
    default "";
}
limit_req_zone $client_addr zone=forms:10m rate=10r/m;
limit_req_zone $client_addr zone=auth:10m rate=10r/m;
limit_req_zone $client_addr zone=token:10m rate=60r/m;
limit_req_zone $upload_limit_key zone=upload:10m rate=60r/m;
# Usage telemetry (plan 34, R-34-05): the application limits 120 messages a minute per client by pseudonym; this zone drops the flood before PHP.
limit_req_zone $client_addr zone=telemetry:10m rate=120r/m;
limit_conn_zone $client_addr zone=per_ip:10m;
# PHP-FPM uses the image default of 5 workers (pm.max_children = 5; docker/php has no override). Renditions are short
# and nginx buffers the FastCGI response: surplus connections queue in the FPM backlog instead of occupying workers.
# A separate zone keeps rendition fan-out out of the API's per_ip budget.
limit_conn_zone $client_addr zone=per_ip_media:10m;
# Pace for /media/: up to 100 renditions a second per client address, a burst of 256 (the first 48 immediately, the rest delayed,
# never a 429; limit_req runs before limit_conn, so the undelayed part stays below the 64 of per_ip_media and a synchronized burst cannot hit that cap) covers 5 browsers behind one NAT loading about 40 images each; a sustained flood above the rate is answered 429
# instead of growing the PHP-FPM queue without bound.
limit_req_zone $client_addr zone=media_rate:10m rate=100r/s;
# The thumbnails of the admin Media grid (/api/admin/media/{id}/preview/...) share per_ip_media and media_rate with /media/: they are the same
# kind of rendition, and the grid asks for a whole page at once (up to 96 tiles; the browser loads those near the viewport, so tens at a time).
# At most 5 of them run in PHP at once (the FPM workers above), the rest wait in the FPM backlog; they no longer use up the 20 of per_ip that the other
# API calls of the same page need.
# Static files that nginx serves from disk (hashed/unhashed SSR assets, public-static.inc and admin-static.inc). A page load fans out to
# 30+ parallel requests behind an HTTP/2 proxy, so the 20 of per_ip answered 429 on the stylesheet (#1441). A zone of its own,
# because connections count per zone: in per_ip they would add up with, and trip, the limit of the PHP-bound locations.
limit_conn_zone $client_addr zone=per_ip_static:10m;
# One body of up to 21m at a time per client for the public attachment upload (#1027): bodies land in the 24m upload tmpfs.
limit_conn_zone $client_addr zone=attachment_upload:10m;
# The internal media listener 8082 (ssr-media.inc): its only peer is the node container, so this is one shared ceiling on
# concurrent media requests that cannot starve the per_ip budget of the public listeners.
limit_conn_zone $client_addr zone=ssr_media:1m;
# Used only by the development includes (ssr-upgrade-dev.inc, vite-deps-dev.inc), never in production. A zone counts
# per key across every location that uses it, so the many parallel Vite dev server connections need a zone of their own;
# in per_ip they would add up with, and trip, the limit of 20 of the API locations.
limit_conn_zone $client_addr zone=per_ip_dev:10m;
client_body_timeout 15s;
client_header_timeout 15s;
send_timeout 30s;
