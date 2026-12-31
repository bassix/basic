#!/bin/bash
# Export the local CA; only an explicit human --install changes the macOS keychain.
set -eu -o pipefail
. "$(dirname "$0")/_docker.sh"
install=0
case "${1:-}" in --install) install=1; shift ;; esac
[ $# -eq 0 ] || { echo 'Usage: caddy-trust.sh [stack options] [--install]' >&2; exit 2; }
case "$files" in *docker-compose.caddy.yml*) ;; *) echo 'Caddy is not selected; remove --without caddy or choose an application mode.' >&2; exit 1 ;; esac
container=$(dc ps --status running -q caddy)
[ -n "$container" ] || { echo 'Caddy is not running. Start it with make up first.' >&2; exit 1; }
cert_dir="$PROJECT_DIR/docker-data/caddy"
mkdir -p "$cert_dir"
cert="$cert_dir/root.crt"
# Copy only the public root, never the private CA key. Avoid leaving a partial export.
tmp=$(mktemp "$cert_dir/root.crt.XXXXXX")
trap 'rm -f "$tmp"' EXIT
dc cp caddy:/data/caddy/pki/authorities/local/root.crt "$tmp"
openssl x509 -in "$tmp" -noout -sha256 -fingerprint
mv "$tmp" "$cert"
echo "CA certificate: $cert"
echo 'Use: curl --cacert docker-data/caddy/root.crt https://localhost:10210/en'
echo "Use: export NODE_EXTRA_CA_CERTS=\"$cert\""
if [ "$install" -eq 1 ]; then
  case "$(uname -s)" in
    Darwin) security add-trusted-cert -r trustRoot -k "$HOME/Library/Keychains/login.keychain-db" "$cert" ;;
    Linux)
      echo "To install manually: sudo cp \"$cert\" /usr/local/share/ca-certificates/basic-caddy.crt"
      echo 'Then run: sudo update-ca-certificates' ;;
    *) echo 'Install the exported CA manually in your system trust store.' ;;
  esac
else
  echo 'Trust store unchanged. Human only: make caddy-trust ARGS="--install" to trust this CA.'
fi
