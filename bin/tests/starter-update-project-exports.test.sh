#!/bin/bash
# A build-out of the previous release updates to this tree and still builds (#1225): site.ts is a seeded file, so a build-out
# keeps its own copy; the public app config must therefore import only names that its own, old site.ts exports, and a new
# project hook must live in a file the update creates. Checked statically (every named import of @project/site and
# @project/shell in app.config.ts is exported by that file after the update), without installing dependencies.
. "$(dirname "$0")/lib.sh"
no_git_cleanup
export STARTER_UPDATE_SKIP_POST=1 GIT_OPTIONAL_LOCKS=0
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
. "$T_ROOT/bin/lib/build-out-tree.sh"

OLD=${STARTER_OLD_TAG:-v2.1.2}
# A CI checkout is one commit without tags (#1741): the workflow step "Old starter tag" fetches this tag with the run token.
# In the starter in CI a missing tag is a failure, never a silent skip; a build-out (.starter.lock) has no such tag in its
# origin, and a local run without the tag skips visibly.
if ! git -C "$T_ROOT" rev-parse -q --verify "refs/tags/$OLD" >/dev/null; then
	if [ "${CI:-}" = true ] && [ ! -f "$T_ROOT/.starter.lock" ]; then
		echo "FAIL $T_NAME: tag $OLD is missing in CI; the workflow step 'Old starter tag' must fetch it" >&2
		exit 1
	fi
	echo "SKIP $T_NAME: tag $OLD is not available (a build-out or a local run without the tag; git fetch origin tag $OLD)"
	exit 0
fi
UP="$T_DIR/upstream"
mkdir -p "$UP"
git -C "$T_ROOT" archive "$OLD" | tar -x -C "$UP"
git -C "$UP" init -q -b main
git -C "$UP" add -A
git -C "$UP" commit -qm "Starter $OLD"
git -C "$UP" tag "$OLD"
# the tree under test becomes the next release
git -C "$UP" rm -qrf . >/dev/null
mkdir -p "$T_DIR/scratch"
(
	cd "$T_ROOT" || exit 1
	{ git ls-files -z -c -o --exclude-standard; } | tr '\0' '\n' | sort -u >"$T_DIR/scratch/files"
	git ls-files -d | sort -u >"$T_DIR/scratch/deleted"
	comm -23 "$T_DIR/scratch/files" "$T_DIR/scratch/deleted" | tr '\n' '\0' | tar --null -T - -cf - 2>/dev/null | tar -xf - -C "$UP"
)
git -C "$UP" add -A
git -C "$UP" commit -qm 'Tree under test'
git -C "$UP" tag v9.9.9

OUT="$T_DIR/acme-shop"
run "$T_ROOT/bin/starter-init.sh" acme-shop git@git.example.invalid:acme-org/acme-shop.git --upstream "$UP" --tag "$OLD" --dir "$OUT" --number 07
assert_rc 0 "init from $OLD"
# the build-out's own site.ts, as in $OLD (no new exports)
git -C "$OUT" checkout -qb starter/update-v9.9.9
run "$OUT/bin/starter-update.sh" v9.9.9
assert_rc 0 "update to the tree under test"

# every named import from a project file must exist there
bad=''
for module in site shell; do
	file="$OUT/frontend/libs/project/$module.ts"
	names=$(perl -0ne 'while (/import\s*\{([^}]*)\}\s*from\s*\x27\@project\/'"$module"'\x27/g) { print "$1\n" }' "$OUT/frontend/apps/public/src/app/app.config.ts" | tr ',' '\n' | sed 's/^ *//; s/ as .*//; s/ *$//' | grep -v '^$')
	for name in $names; do
		[ -f "$file" ] && grep -qE "^export (const|function|type|interface) $name\b" "$file" || bad="$bad $module:$name"
	done
done
[ -z "$bad" ] && pass "app.config.ts imports only names its project files export" || fail "app.config.ts imports names that the build-out's project files lack:$bad"
finish
