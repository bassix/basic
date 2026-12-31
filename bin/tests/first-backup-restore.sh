#!/usr/bin/env bash
# Live acceptance for issue 2983. Only for newly deployed synthetic stacks with no later erasures.
# Each engine has a dedicated share and an empty, isolated restore target. See docs/operations.md.
set -eu -o pipefail
[ "$#" = 1 ] || { echo 'usage: bash bin/tests/first-backup-restore.sh <drill directory>' >&2; exit 2; }
copy_tool=$(dirname "$0")/../backup-copy.sh
for engine in mariadb postgres sqlite; do
  dir=$(cd "$1/$engine" && pwd -P)
  target=restore-drill-$engine
  echo "Testing the first $engine deployment"
  files=("$dir/share/"*.sealed)
  [ "${#files[@]}" = 1 ] && [ -f "${files[0]}" ] || { echo 'Expected exactly one copy' >&2; exit 1; }
  name=${files[0]##*/}
  # The expected digest comes only from the deployment log, never from the share.
  sum=$(awk -v name="$name" '$1 == "backup-copy:" && $2 == "wrote" {
    count++
    if ($3 == name && $6 == "sha256") print substr($7, 1, 64)
  } END { if (count != 1) exit 1 }' "$dir/deploy.log")
  [[ "$sum" =~ ^[0-9a-f]{64}$ ]]
  grep -Fxq 'First deployment: the recovery copy follows migration and seeding' "$dir/deploy.log"
  check=$("$copy_tool" --env-file "$dir/source.env" check --read)
  grep -F "the newest copy $name is good" <<< "$check"
  # The real restore refuses a nonempty target, compares migrations and checks the account count after logout.
  result=$("$copy_tool" --env-file "$dir/target.env" restore "${files[0]}" --key - --sha256 "$sum" -- \
    --target "$target" --db "$engine" --deletion-log archive-only --newsletter-ledger archive-only \
    --account-ledger archive-only < "$dir/drill.key")
  grep -E '^restore: migration [1-9][0-9]*[[:space:]]+[^[:space:]]+ equals the manifest$' <<< "$result"
  grep -F 'restore: operator record present, settings present' <<< "$result"
  grep -Fx 'restore: sign-in with a throwaway account works; the account is removed again' <<< "$result"
  grep -Fx "restore: OK into project $target" <<< "$result"
done
