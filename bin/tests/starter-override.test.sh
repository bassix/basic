#!/bin/bash
# Disposable repositories verify copying, lock preservation and path confinement.
. "$(dirname "$0")/lib.sh"
SCRIPT="$T_ROOT/bin/starter-override.sh"
export STARTER_UPSTREAM_URL='' GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
fixture_git() {
	git -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null \
		-c commit.gpgsign=false -c tag.gpgsign=false -C "$repo" "$@"
}
core=backend/templates/core/mail/deep/x.twig
project=backend/templates/project/mail/deep/x.twig
repo="$T_DIR/base"
mkdir -p "$repo/${core%/*}" "$repo/frontend/libs/core/widgets/core"
git -c init.templateDir= init -q "$repo"
cp "$T_ROOT/.starter.json" "$repo/.starter.json"
printf 'Template\000bytes\n' >"$repo/$core"
printf 'Nested core\n' >"$repo/frontend/libs/core/widgets/core/x.ts"
printf 'not a template\n' >"$repo/plain.txt"
mkdir -p "$repo/backend/templates/core/mail/contact"
leaf=contact-confirmation.en.html.twig
printf 'Confirmation\n' >"$repo/backend/templates/core/mail/contact/$leaf"
fixture_git add .
fixture_git commit -qm 'Fixture starter'
fixture_git tag v0.5.0
new_child() {
	repo="$T_DIR/$1"
	cp -R "$T_DIR/base" "$repo"
	printf '{"upstreamTag":"v0.5.0","overrides":[],"initialHead":"keep","extra":{"a":1}}\n' >"$repo/.starter.lock"
}
new_child mail
run "$SCRIPT" "backend/templates/core/mail/$leaf" --root "$repo"
assert_rc 0 'a flat mail path resolves to the tracked context leaf'
run cmp "$repo/backend/templates/core/mail/contact/$leaf" "$repo/backend/templates/project/mail/contact/$leaf"
assert_rc 0 'new mail overrides mirror the context folder'
new_child legacy
mkdir -p "$repo/backend/templates/project/mail"
printf 'Existing\n' >"$repo/backend/templates/project/mail/$leaf"
run "$SCRIPT" "backend/templates/core/mail/contact/$leaf" --root "$repo"
assert_rc 1 'a flat override cannot be shadowed by a second copy'
new_child happy
head=$(fixture_git rev-parse HEAD)
index=$(git hash-object "$repo/.git/index")
run "$SCRIPT" "$core" --root "$repo"
assert_rc 0 'override succeeds and creates nested parent directories'
run cmp "$repo/$core" "$repo/$project"
assert_rc 0 'copy is byte-identical including binary bytes'
run jq -e --arg core "$core" --arg project "$project" '.overrides == [{project:$project, core:$core, checkedAt:"v0.5.0"}]
	and .initialHead == "keep" and .extra == {a:1}' "$repo/.starter.lock"
assert_rc 0 'mapping and unrelated lock keys preserved'
run cmp "$repo/.starter.lock" <(jq . "$repo/.starter.lock")
assert_rc 0 'lock uses two-space pretty format and trailing newline'
assert_eq "$head" "$(fixture_git rev-parse HEAD)" 'does not commit'
assert_eq "$index" "$(git hash-object "$repo/.git/index")" 'does not modify index'
lock=$(cat "$repo/.starter.lock")
printf 'Own template\n' >"$repo/$project"
run "$SCRIPT" "$core" --root "$repo"
assert_rc 1 'existing project file refused'
assert_eq 'Own template' "$(cat "$repo/$project")" 'existing project bytes preserved'
assert_eq "$lock" "$(cat "$repo/.starter.lock")" 'refusal preserves lock'
rm "$repo/$project"
run "$SCRIPT" "$core" --root "$repo"
assert_rc 1 'duplicate mapping refused even without project file'
assert_contains "$T_ERR" 'duplicate' 'duplicate explained'
for field in core project; do
	new_child "duplicate-$field"
	jq --arg field "$field" --arg core "$core" --arg project "$project" \
		'.overrides = [{core: "another/core/x", project: "docs/project/x", checkedAt:"v0.5.0"}]
		| .overrides[0][$field] = (if $field == "core" then $core else $project end)' "$repo/.starter.lock" >"$T_DIR/lock"
	cp "$T_DIR/lock" "$repo/.starter.lock"
	run "$SCRIPT" "$core" --root "$repo"
	assert_rc 1 "duplicate $field alone refused"
done
new_child first-segment
run "$SCRIPT" frontend/libs/core/widgets/core/x.ts --root "$repo"
assert_rc 0 'frontend override accepted'
assert_file "$repo/frontend/libs/project/widgets/core/x.ts" 'only first core segment replaced'
new_child invalid-paths
printf 'untracked\n' >"$repo/backend/templates/core/untracked.twig"
ln -s "$core" "$repo/link"
ln -s deep/x.twig "$repo/backend/templates/core/mail/link.twig"
ln -s deep "$repo/backend/templates/core/mail/linked"
for path in /backend/templates/core/x.twig ../backend/templates/core/x.twig \
	backend/templates/core/../x.twig backend//templates/core/x.twig backend/templates/core/./mail/deep/x.twig \
	plain.txt backend/templates/core/missing.twig backend/templates/core/untracked.twig \
	backend/templates/core/mail/link.twig backend/templates/core/mail/linked/x.twig '' link; do
	run "$SCRIPT" "$path" --root "$repo"
	assert_rc 1 "unsafe, untracked or missing path refused: $path"
done
mkdir -p "$repo/backend/templates/project"
ln -s "$repo/backend/templates/core/mail" "$repo/backend/templates/project/mail"
run "$SCRIPT" "$core" --root "$repo"
assert_rc 1 'symlink in destination parents refused'
new_child no-lock
rm "$repo/.starter.lock"
run "$SCRIPT" "$core" --root "$repo"
assert_rc 1 'starter is not a build-out'
assert_contains "$T_ERR" 'not a build-out' 'missing lock explained'
new_child boundary
# A local manifest cannot allow a destination forbidden by the tag.
mkdir -p "$repo/content/core"
printf 'starter\n' >"$repo/content/core/x"
fixture_git add .
fixture_git commit -qm 'Fixture content'
fixture_git tag v0.5.1
jq '.upstreamTag="v0.5.1"' "$repo/.starter.lock" >"$T_DIR/lock"
cp "$T_DIR/lock" "$repo/.starter.lock"
run "$SCRIPT" content/core/x --root "$repo"
assert_rc 0 'content project path allowed by manifest'
mkdir -p "$repo/other/core"
printf 'not allowed\n' >"$repo/other/core/x"
fixture_git add .
fixture_git commit -qm 'Fixture unsupported core'
jq '.buildOutPaths += ["other/project/**"]' "$repo/.starter.json" >"$T_DIR/manifest"
cp "$T_DIR/manifest" "$repo/.starter.json"
run "$SCRIPT" other/core/x --root "$repo"
assert_rc 1 'destination must match the tag manifest'
# Even a core-shaped tracked path is refused if the tag classifies it as build-out.
jq '.buildOutPaths += ["backend/templates/core/**"]' "$repo/.starter.json" >"$T_DIR/manifest"
cp "$T_DIR/manifest" "$repo/.starter.json"
fixture_git add .starter.json
fixture_git commit -qm 'Fixture core-shaped build-out path'
fixture_git tag v0.5.2
jq '.upstreamTag="v0.5.2"' "$repo/.starter.lock" >"$T_DIR/lock"
cp "$T_DIR/lock" "$repo/.starter.lock"
run "$SCRIPT" "$core" --root "$repo"
assert_rc 1 'core source must be a starter path'
finish
