#!/bin/bash
# bin/lib/store-guard.sh (#2067): the path guard for every store a script empties. Canary paths: the home folder, the
# repository root, `/`, a folder above the repository, symlinks that point to them, empty and unresolvable values.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/lib/store-guard.sh"
base=$(cd "$T_DIR" && pwd -P)
home="$base/home" repo="$home/repo"
mkdir -p "$repo/docker-data/media" "$base/elsewhere/store"
ln -s "$home" "$base/to-home"; ln -s "$repo" "$base/to-repo"; ln -s / "$base/to-slash"; ln -s "$base/loop" "$base/loop"
ln -s "$repo/docker-data" "$base/to-data"
refuses() { # <label> <path>
	local why
	if why=$(store_refuse "$2" "$home" "$repo"); then fail "$1 is refused" "accepted: $2"; else pass "$1 is refused: $why"; fi
}
for pair in "the home folder:$home" "the repository root:$repo" "the root:/" "a folder above the repository:$home/.." "a folder above the home folder:$base" \
	"a symlink to the home folder:$base/to-home" "a symlink to the repository:$base/to-repo" "a symlink to /:$base/to-slash" \
	"a dotted path to the repository:$repo/docker-data/.." "a path below a symlink to /:$base/to-slash/." "a top-level folder:/tmp"; do
	refuses "${pair%%:*}" "${pair#*:}"
done
if why=$(store_refuse "$repo/docker-data/media" "$home" "$repo"); then pass 'a folder inside the repository is accepted'; else fail 'a folder inside the repository is accepted' "$why"; fi
if why=$(store_refuse "$base/to-data/media" "$home" "$repo"); then pass 'a symlink to a folder inside the repository is accepted'; else fail 'symlink inside accepted' "$why"; fi
if why=$(store_refuse "$base/elsewhere/store" "$home" "$repo"); then pass 'a store elsewhere is accepted'; else fail 'store elsewhere accepted' "$why"; fi
# unresolvable: its own message, never the one about the home folder
for v in '' relative/path "$base/loop" "$base/loop/x"; do
	why=$(store_refuse "$v" "$home" "$repo"); rc=$?
	assert_eq "$rc" 1 "unresolvable '$v' is refused"
	assert_contains_text "$why" 'cannot be resolved' "and says why"
	case "$why" in *"$home"*) fail "the message names the home folder for '$v'" ;; *) pass 'without naming the home folder' ;; esac
done
# no entering: a folder of mode 000 is judged by its path
mkdir -p "$base/elsewhere/closed"; chmod 000 "$base/elsewhere/closed"
if store_refuse "$base/elsewhere/closed/mail" "$home" "$repo" >/dev/null; then pass 'a folder the user cannot enter is judged by its path'; else fail 'closed folder misjudged'; fi
assert_eq "$(canon "$base/elsewhere/closed/./mail/")" "$base/elsewhere/closed/mail" 'canon needs no access to the folder'
chmod 755 "$base/elsewhere/closed"
finish
