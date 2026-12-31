# Mode-derived Compose defaults shared by bin/_docker.sh (make dev, docker-up) and bin/deploy-host.sh (CD), so the two paths cannot drift.
# Needs bin/_project.sh (env_get) with ENV_FILE loaded.

# Prints the ROBOTS_NOINDEX value for a Docker mode (#1201, #1210): X-Robots-Tag noindex in dev and staging, never in production.
# An explicit value (environment first, then the env file) wins; an empty one derives from the mode, and an unknown mode is off.
derive_robots_noindex() {
  local value
  value=${ROBOTS_NOINDEX:-$(env_get ROBOTS_NOINDEX "")} || return 1
  if [ -z "$value" ]; then
    case "${1:-}" in dev|staging) value=1 ;; *) value=0 ;; esac
  fi
  printf '%s' "$value"
}

# Prints the HSTS_POLICY value for a Docker mode and a public origin (#2142, R-94-02): Strict-Transport-Security for the domain and
# its subdomains in production, none anywhere else and none for localhost, where the header would bind every other port as well. An
# explicit value (environment first, then the env file) wins; "clear" makes browsers forget the policy. A typo stops the caller,
# because browsers keep the header for a year.
derive_hsts_policy() {
  local value host=${2:-}
  value=${HSTS_POLICY:-$(env_get HSTS_POLICY "")} || return 1
  if [ -z "$value" ]; then
    case "${1:-}" in prod) value=subdomains ;; *) value=off ;; esac
    host=${host#*://}; host=${host%%[:/]*}
    case "$host" in localhost|*.localhost) value=off ;; esac
  fi
  case "$value" in
    off|host|subdomains|clear) printf '%s' "$value" ;;
    *) echo 'HSTS_POLICY must be off, host, subdomains or clear' >&2; return 1 ;;
  esac
}
# Browsers keep the policy for a year, so everybody who starts a production stack reads what they will keep. One line for the public
# origin and the value of HSTS_POLICY that derive_hsts_policy printed.
hsts_notice() {
  local host=${1#*://}; host=${host%%[:/]*}
  case "${HSTS_POLICY:-off}" in
    subdomains) echo "Transport security: browsers will use HTTPS only for $host and every subdomain of it, for one year (HSTS_POLICY=subdomains). To change it, set HSTS_POLICY=host or off before the first visitor" ;;
    host) echo "Transport security: browsers will use HTTPS only for $host, for one year (HSTS_POLICY=host). To change it, set HSTS_POLICY=off before the first visitor" ;;
    clear) echo "Transport security: browsers that visit $host forget the policy they kept (HSTS_POLICY=clear)" ;;
    off) echo "Transport security: this stack sends no policy for $host; browsers keep one they already have (HSTS_POLICY=off)" ;;
  esac
}
