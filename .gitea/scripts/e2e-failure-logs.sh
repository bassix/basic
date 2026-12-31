#!/usr/bin/env bash
# basic · print what explains a failed e2e job (#93). php -S only logs "Accepted"/"Closing" for each request (no status
# code), so a 500 is invisible in var/dev-native-backend.log; the cause is in Symfony's own log under backend/var/log.
# Prints the service logs without request noise, then the error lines of the application logs (the last lines of a log
# without any error line, so that nothing stays silent). Usage: .gitea/scripts/e2e-failure-logs.sh [repository-root]
set -u
root=${1:-$(cd "$(dirname "$0")/../.." && pwd)}
lines=80

for log in "$root"/var/dev-native-*.log; do
  [ -f "$log" ] || continue
  echo "== ${log#"$root"/} (last $lines lines without request noise)"
  case "$log" in
    # php -S: Accepted/Closing and [2xx]/[3xx] access lines; Symfony CLI: (2xx)/(3xx) and INFO/DEBUG records
    */dev-native-backend.log)
      awk '/ (Accepted|Closing)$/ { next }
        /\[[23][0-9][0-9]\]: |\([23][0-9][0-9]\) / { next }
        /\|(INFO|DEBUG) +\|/ && !/\([45][0-9][0-9]\)/ { next }
        { print }' "$log" | tail -n "$lines" | cut -c1-1000 ;;
    *) tail -n "$lines" "$log" | cut -c1-1000 ;;
  esac
done

for log in "$root"/backend/var/log/*.log; do
  [ -f "$log" ] || continue
  errors=$(grep -E 'ERROR|CRITICAL|Uncaught|Fatal' "$log" | tail -n "$lines" | cut -c1-1000)
  if [ -n "$errors" ]; then
    echo "== ${log#"$root"/} (error lines, last $lines)"
    printf '%s\n' "$errors"
  else
    echo "== ${log#"$root"/} (no error line; last $lines lines)"
    tail -n "$lines" "$log" | cut -c1-1000
  fi
done
exit 0
