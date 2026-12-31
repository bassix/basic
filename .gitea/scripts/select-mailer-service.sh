#!/usr/bin/env bash
# basic · select this job's smtp4dev service on the runner's shared network (#265). The alias `mailer` can resolve to
# the services of other jobs or runs, so each resolved IPv4 address is asked for its smtp4dev host name, which the
# workflow sets unique per run and attempt (MAILER_EXPECTED_HOSTNAME). Only the matching address is then probed for its
# SMTP (10251) and IMAP (1143) listeners; no other sink is ever contacted beyond the host-name request, and no credential
# is sent here (bin/dev-native.sh gives the persona mailboxes to the matched sink, #1668). The accepting address goes to
# GITHUB_ENV as DEV_NATIVE_MAILER_HOST (the SMTP host of bin/dev-native.sh), DEV_NATIVE_MAILER_IMAP_PORT (its IMAP port)
# and E2E_MAILER_URL (the REST API for Playwright); nothing is written when no sink of this job is ready.
# SELECT_MAILER_DEADLINE overrides the 120-second retry window (seconds); MAILER_ALIAS the alias (default mailer).
set -euo pipefail

mailer_port_open() { timeout 3 bash -c ': >"/dev/tcp/$1/$2"' probe "$1" "$2" 2>/dev/null; }

select_mailer_service() {
  : "${GITHUB_ENV:?select-mailer-service: GITHUB_ENV must be set}"
  : "${MAILER_EXPECTED_HOSTNAME:?select-mailer-service: MAILER_EXPECTED_HOSTNAME must be set}"
  local alias=${MAILER_ALIAS:-mailer} deadline=${SELECT_MAILER_DEADLINE:-120} started=$SECONDS addresses address name listed
  local smtp=10251 imap=1143 closed=''
  case "$deadline" in ''|*[!0-9]*) echo 'select-mailer-service: invalid deadline' >&2; return 1 ;; esac
  while :; do
    addresses=$(getent ahostsv4 "$alias" | awk '$2=="STREAM"{print $1}' | sort -u) || addresses=''
    listed=''
    for address in $addresses; do
      listed="${listed:+$listed, }$address"
      name=$(curl -fsS --max-time 3 "http://$address:8025/api/server" 2>/dev/null | jq -r '.hostName // empty' 2>/dev/null) || name=''
      [ "$name" = "$MAILER_EXPECTED_HOSTNAME" ] || continue
      # This job's sink: an HTTP answer alone is no protocol readiness.
      closed=''
      mailer_port_open "$address" "$smtp" || closed="SMTP $smtp"
      mailer_port_open "$address" "$imap" || closed="${closed:+$closed and }IMAP $imap"
      if [ -z "$closed" ]; then
        printf 'DEV_NATIVE_MAILER_HOST=%s\nDEV_NATIVE_MAILER_IMAP_PORT=%s\nE2E_MAILER_URL=http://%s:8025\n' "$address" "$imap" "$address" >> "$GITHUB_ENV"
        printf 'select-mailer-service: %s tried %s; using %s (SMTP %s, IMAP %s)\n' "$alias" "$listed" "$address" "$smtp" "$imap"
        return 0
      fi
    done
    [ "$((SECONDS - started))" -lt "$deadline" ] || break
    sleep 3
  done
  if [ -n "$closed" ]; then
    printf 'select-mailer-service: the smtp4dev of this job does not accept %s within %s seconds\n' "$closed" "$deadline" >&2
  else
    printf 'select-mailer-service: no smtp4dev of this job behind %s within %s seconds (addresses: %s)\n' "$alias" "$deadline" "${listed:-none}" >&2
  fi
  return 1
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then select_mailer_service; fi
