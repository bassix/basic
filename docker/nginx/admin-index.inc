# The admin index.html (R-95-33): a content security policy that allows inline code only by nonce, the request id. The
# build marks every inline and external script and style with __CSP_NONCE__ (frontend/apps/admin/src/index.html,
# checked by frontend/tools/admin-index-check.mjs); sub_filter puts the same value into the page that the header names.
# Never cached, so every response carries a fresh nonce. Included by the locations that serve the file.
sub_filter '__CSP_NONCE__' $request_id;
sub_filter_once off;
# The policy header (with frame-src from CSP_FRAME_SRC) is generated at container start by docker/nginx/entrypoint-public-csp.sh.
include /tmp/admin-csp.inc;
add_header Cache-Control "no-store" always;
