# The security headers (R-95-33, #393) on what nginx answers itself under /api: the 404 of a *.php address, the 413 of
# client_max_body_size and the 429 of the limit_req zones. A location with its own add_header drops the server-level
# X-Request-Id, so it is repeated here. The php location adds the same two headers and hides the application's copy
# (fastcgi_hide_header), so no answer carries a header twice.
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "deny" always;
add_header X-Request-Id $request_id always;
