#!/bin/bash
# Every note that the scripts of root read (deploy-root.sh, deploy-admin.sh), damaged in five ways (#2095, fixtures/damage.sh). Only two answers are right:
# the script refuses and starts nothing, or it takes the choice that removes nothing and starts nothing that the note would forbid.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
. "$T_ROOT/bin/tests/fixtures/damage.sh"
: "${T_DIR:?}" "${base:?}" "${state:?}" "${stubstate:?}" "${DAMAGES:?}"
sed 's#^PATH=.*#&:/usr/sbin:/sbin#' "$etc/$account/dev.conf" > "$T_DIR/c"; cat "$T_DIR/c" > "$etc/$account/dev.conf"
keep() { rm -rf "$T_DIR/kept"; mkdir "$T_DIR/kept"; cp -Rp "$T_DIR/services" "$T_DIR/kept/services"; cp -Rp "$state" "$T_DIR/kept/state"; }
back() { rm -rf "$T_DIR/services" "$state"; cp -Rp "$T_DIR/kept/services" "$T_DIR/services"; cp -Rp "$T_DIR/kept/state" "$state"; }
runs() { basename "$(readlink "$base/current" 2>/dev/null)"; }
row() { # $1 name, $2 file, $3 what is typed or asked, $4 judge, $5 the damages if not all
  local kind wrong gaps=''
  for kind in ${5:-$DAMAGES}; do
    back; damage "$2" "$kind"; before=$(readlink "$base/current"); eval "$3"
    wrong=$("$4"); [ -z "$wrong" ] || gaps="$gaps"$'\n'"       [$kind: $(printf '%s' "$wrong" | tr '\n' ';')]"
  done
  [ -z "$gaps" ] && pass "$1, damaged: ${5:-$DAMAGES}" || fail "$1" "$gaps"
}
nothing() { # refused with a reason, and nothing started
  [ "$T_RC" != 0 ] && [ -s "$T_ERR" ] || echo "no refusal (exit code $T_RC)"
  [ ! -s "$calls" ] && [ "$(readlink "$base/current")" = "$before" ] || echo 'A DEPLOYMENT HAS STARTED'
}
again="admin 'develop\n' dev acme-dev again"; back_one="admin '1\ndevelop\n' dev acme-dev back"; status="admin '' dev acme-dev status"

# ---- three releases with a list of breaking migrations; an administrator went back twice ----
mkdir -p "$work/backend/migrations/mariadb/core"; echo '<?php' > "$work/backend/migrations/mariadb/core/Version20270115120000.php"
printf '# a comment\nVersion20270115120000\nVersion20270115120000 # twice, so that a list without its last line is shorter and still names it\n' > "$work/backend/migrations/needs-maintenance.txt"
one=$(commit_on develop 'with a list'); call "deploy dev $one"
two=$(commit_on develop two); call "deploy dev $two"
three=$(commit_on develop three); call "deploy dev $three"
assert_rc 0 'control: three releases have run'
number_of() { admin '' dev acme-dev status; sed -n '/^Ways back/,$p' "$T_OUT" | sed 1d | grep -n "$1" | cut -d: -f1; }
for target in "$two" "$one"; do admin "$(number_of "$target")\ndevelop\n" dev acme-dev back; done
assert_eq "$one|3" "$(runs)|$(wc -l < "$state/acme-dev/left" | tr -d ' ')" 'control: two releases are left, and the note has its last line'
keep

row 'the releases that were left, the key asks for one' "$state/acme-dev/left" 'call "deploy dev $three"' nothing
row 'the releases that were left, again' "$state/acme-dev/left" "$again" nothing
row 'the releases that were left, back' "$state/acme-dev/left" "$back_one" nothing
says_it() { [ "$T_RC" = 0 ] && grep -q 'went back from a release that cannot be read' "$T_OUT" || echo "the status does not say it (exit code $T_RC)"; }
row 'the releases that were left, status' "$state/acme-dev/left" "$status" says_it

# ---- the last complete deployment: the note only spares a repetition of what runs ----
work_git push -q -f "$server" "$three:refs/heads/develop"; back; rm "$state/acme-dev/left"; call "deploy dev $three"; keep
same() { [ "$T_RC" = 0 ] && [ "$(runs)" = "$three" ] || { [ "$T_RC" != 0 ] && [ ! -s "$calls" ] && [ "$(readlink "$base/current")" = "$before" ]; } || echo "something else runs (exit code $T_RC)"; }
row 'the last deployment, the same request' "$state/acme-dev/deployed" 'call "deploy dev $three"' same
unfinished() { [ "$T_RC" = 0 ] && grep -q 'did not reach its end' "$T_OUT" || echo 'the status takes it for complete'; }
row 'the last deployment, status' "$state/acme-dev/deployed" "$status" unfinished

# ---- which release runs ----
four=$(commit_on develop four)
row 'current, a request of the key' "$base/current" 'call "deploy dev $four"' nothing
row 'current, again' "$base/current" "$again" nothing
row 'current, back' "$base/current" "$back_one" nothing
row 'current, status' "$base/current" "$status" nothing

# ---- the lists of breaking migrations: the repository has the right ones ----
list=backend/migrations/needs-maintenance.txt; right=$(cksum < "$work/$list")
row 'the list of the running release, back' "$base/releases/$three/$list" "$back_one" nothing
row 'the list of the older release, back' "$base/releases/$two/$list" "$back_one" nothing
anew() { [ "$T_RC" = 0 ] && [ "$(runs)" = "$four" ] && [ "$(cksum < "$base/releases/$three/$list")" = "$right" ] || echo "the list is still damaged (exit code $T_RC)"; }
row 'the list of the running release, the next deployment' "$base/releases/$three/$list" 'call "deploy dev $four"' anew
back; damage "$base/releases/$three/backend/migrations/mariadb/core/Version20270115120000.php" empty; call "deploy dev $four"
[ -s "$base/releases/$three/backend/migrations/mariadb/core/Version20270115120000.php" ] && pass 'the file of a migration as well' || fail 'a migration stays damaged'

# ---- the note of a closed site ----
back; printf 'release %s\nbackup /x/acme-dev-backup-20270115T031500Z-mariadb.tar.gz\nmigration Version20270116120000\nend\n' "$three" > "$base/.deploy-maintenance"; keep
row 'the note of a closed site, again' "$base/.deploy-maintenance" "$again" nothing
row 'the note of a closed site, again with the word for a restored backup' "$base/.deploy-maintenance" "admin 'acme-dev-backup-20270115T031500Z-mariadb.tar.gz\n' dev acme-dev again" nothing
row 'the note of a closed site, back' "$base/.deploy-maintenance" "$back_one" nothing
closed() { [ "$T_RC" = 0 ] && grep -q '^CLOSED .*nobody knows since which migration' "$T_OUT" && grep -q 'the last line "end"' "$T_OUT" || echo "the status does not help (exit code $T_RC)"; }
row 'the note of a closed site, status' "$base/.deploy-maintenance" "$status" closed 'empty cut short doubled'

# ---- moving a stack: the marks say which copy is complete, so no file may be lost whatever they say ----
older_stack "$three"
sed 's#^PATH=.*#&:/usr/sbin:/sbin#' "$etc/$account/dev.conf" > "$T_DIR/c"; cat "$T_DIR/c" > "$etc/$account/dev.conf"
files() { (cd "$1/docker-data" 2>/dev/null && find . -type f -exec cksum {} + | LC_ALL=C sort); }
marks() { # $1 which state, $2 which mark, $3 kind
  layout; expected=$(files "$old")
  case "$1" in
    copied) cp -Rp "$old" "$new"; printf '%s\n' "$old" > "$new/.adopted-from" ;;
    begun|renamed) mkdir -m 700 "$new.part"; printf '%s\n' "$old" > "$new.part/.part-of"; cp -Rp "$old" "$new.part/stack" ;;
  esac
  if [ "$1" = begun ]; then rm -r "$new.part/stack/docker-data/mail"
  elif [ "$1" = renamed ]; then printf '%s\n' "$old" > "$new.part/stack/.adopted-from"; printf '%s\n' "$new" > "$old/.moved-to"; rm -r "$old/docker-data/media"; fi
  damage "$2" "$3"; move 'acmeshop-dev\n'
}
moves() { # $1 name, $2 state, $3 mark
  local kind gaps='' place whole
  for kind in $DAMAGES; do
    marks "$2" "$3" "$kind"; whole=0
    for place in "$old" "$new" "$new.part/stack"; do [ "$(files "$place")" != "$expected" ] || whole=1; done
    [ "$whole" = 1 ] || gaps="$gaps"$'\n'"       [$kind: NO COPY IS COMPLETE ANY MORE]"
    [ "$T_RC" != 0 ] || [ "$(files "$new")" = "$expected" ] || gaps="$gaps"$'\n'"       [$kind: success without every file]"
  done
  [ -z "$gaps" ] && pass "$1, damaged: $DAMAGES" || fail "$1" "$gaps"
}
moves 'the mark of a finished copy' copied "$new/.adopted-from"
moves 'the mark of a copy that has begun' begun "$new.part/.part-of"
moves 'the mark of a finished copy without its name' renamed "$new.part/stack/.adopted-from"
moves 'the mark of a directory whose removal has begun' renamed "$old/.moved-to"
finish
