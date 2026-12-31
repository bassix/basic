# shellcheck shell=bash
# Every call that bin/deploy-host.sh makes fails once (#2284, #2095): the kinds of a deployment, for the deploy-fail suites of dev and of production. A failure
# stops the run before the switch or brings the former release back, a visitor gets a page, and the log says what failed. Stubs only
# (fixtures/deploy-stack.sh); the frame is in fixtures/fail-once.sh. Sourced after lib.sh.
plain=$PATH
. "$T_ROOT/bin/tests/fixtures/deploy-stack.sh"
. "$T_ROOT/bin/tests/fixtures/fail-once.sh"
: "${DEPLOY_CALLS:?}" "${base:?}"
prod="$T_DIR/acme-prod"
mkdir -p "$base/tmp" "$prod/releases" "$prod/tmp" "$repo/backend/migrations/mariadb/core"
sed -e 's/^APP_NAME=.*/APP_NAME=acme-prod/' -e 's/^IMAGE_REPOSITORY=.*/IMAGE_REPOSITORY=acme-prod/' -e 's/^NGINX_PORT=.*/NGINX_PORT=30200/' \
  -e 's/^CADDY_PORT=.*/CADDY_PORT=30210/' -e 's/^DOCKER_MODE=.*/DOCKER_MODE=prod/' -e 's#^APP_PUBLIC_BASE_URL=.*#APP_PUBLIC_BASE_URL=https://www.example.test#' "$base/.env" > "$prod/.env"
chmod 600 "$prod/.env"
[ -n "${WITHOUT_FAILURES:-}" ] || fail_tools "$T_DIR/stubs" "$plain" # deploy-killed and deploy-stopped only take the releases and their deployment
FAIL_TIMED='^cat $' # deploy_log_copy looks once a second for new lines of the log

release() { # $1 listed migration or nothing; commits, unpacks on the host and prints the commit
  local id
  printf '%s\n' "$1" > "$repo/backend/migrations/needs-maintenance.txt"
  rm -f "$repo"/backend/migrations/mariadb/core/*.php
  echo '<?php' > "$repo/backend/migrations/mariadb/core/${1:-Version20270114120000}.php"
  git -C "$repo" add -A bin docker backend
  git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -q --allow-empty -m "release $1"
  id=$(git -C "$repo" rev-parse HEAD)
  mkdir -p "$place/releases/$id"
  git -C "$repo" archive "$id" | tar -xf - -C "$place/releases/$id"
  printf '%s\n' "$id"
}
deploy() { # $1 commit, $2 verified or back
  export STUB_NEW_TAG="sha-${1:0:12}"
  if [ "$place" = "$prod" ]; then set -- "$1" "${2:-verified}" https://127.0.0.1:30210 5 site-v1.0.0 prod acme-prod 30200 30210 example-org/acme
  else set -- "$1" "${2:-verified}" https://deploy.invalid:10210 5 develop dev basic-dev 10200 10210 bassix/basic; fi
  run perl -e 'alarm 60; exec @ARGV' bash "$place/releases/$1/bin/deploy-host.sh" "$place" "$1" "$3" "$4" "$5" "$6" "$DEPLOY_REPOSITORY_URL" "$7" "$8" "$9" "${10}" "$2"
}
keep() { rm -rf "$T_DIR/kept"; mkdir "$T_DIR/kept"; cp -Rp "$place" "$T_DIR/kept/base"; cp -p "$DEPLOY_CALLS".* "$T_DIR/kept/" 2>/dev/null || true; }
back() { rm -rf "$place" "$DEPLOY_CALLS".*; cp -Rp "$T_DIR/kept/base" "$place"; cp -p "$T_DIR/kept/calls".* "$T_DIR/" 2>/dev/null; : > "$DEPLOY_CALLS"; : > "$DEPLOY_CALLS.visitors"; }
site() {
  printf 'current %s, page %s, note %s, workers %s, runs %s, last visitor %s\n' "$(basename "$(readlink "$place/current" 2>/dev/null)")" \
    "$([ -e "$DEPLOY_CALLS.mark" ] && echo on || echo off)" "$([ -e "$place/.deploy-maintenance" ] && echo stands || echo none)" \
    "$(sort "$DEPLOY_CALLS.workers" 2>/dev/null | paste -sd, -)" "$(cat "$DEPLOY_CALLS.live" 2>/dev/null)" "$(tail -n 1 "$DEPLOY_CALLS.visitors")"
}
# What a visitor and the next person may find: a success is complete. After a failure the former release serves, or the site is closed where a
# listed migration may close it, or nothing runs after a first deployment.
honest() {
  local now; now=$(site)
  [ ! -s "$DEPLOY_CALLS.exposed" ] || printf 'a visitor reached an unchecked release: %s' "$(head -n 1 "$DEPLOY_CALLS.exposed")"
  if [ "$T_RC" = 0 ]; then [ "$now" = "$wanted" ] || printf 'it says success and leaves: %s' "$now"; return 0; fi
  # Stopped before the first call of Compose: nobody has asked for a page yet.
  [ "${now%visitor }" = "$now" ] || now="$now$([ -n "$former" ] && echo 200 || echo none)"
  # Live, and only a step after the check failed. If that step was the removal of the note of a closed site, the site stays open and the next deployment
  # removes the note (deploy-maintenance).
  case "$now" in "$wanted"|"${wanted/note none/note stands}") ! grep -q 'is live; only a step after its health check failed' "$T_OUT" "$T_ERR" "$place"/logs/*.log || return 0 ;; esac
  case "$former:$now" in
    ":current , page off, note none, workers , runs , "*) ;;
    ?*:"current $former, page off, note none, workers media-worker,worker, runs sha-${former:0:12}, last visitor 200") ;;
    ?*:"current $former, page on, note stands, workers , "*"last visitor 503") [ -n "$closes" ] || printf 'the site is closed: %s' "$now" ;;
    *) printf 'the failure leaves: %s' "$now" ;;
  esac
  # The former Caddy runs again, or it never stopped.
  [ -z "$former" ] || [ "$(tail -n 1 "$DEPLOY_CALLS.caddy-starts" | cut -d' ' -f2-)" = "$(cksum < "$place/releases/$former/docker/caddy/Caddyfile")" ] || printf '; Caddy runs with the file of another release'
}
kind() { # $1 name, $2 commit, $3 verified or back, $4 may the site be closed
  target=$2 word=$3 closes=${4:-}
  back; deploy "$target" "$word"; wanted=$(site)
  start() { deploy "$target" "$word"; }
  # Without an answer about an image it is built again.
  fail_table "$1" back start honest '^docker image inspect [^-]'
}
