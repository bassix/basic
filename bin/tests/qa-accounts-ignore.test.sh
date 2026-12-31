#!/bin/bash
# Private QA credentials stay excluded, and forced tracked private files block secret-scan.
set -u
. "$(dirname "$0")/lib.sh"
mkdir -p "$T_DIR/repo" "$T_DIR/stubs"
cp "$T_ROOT/.gitignore" "$T_DIR/repo/.gitignore"
export GIT_CONFIG_GLOBAL=/dev/null
export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=user.useConfigOnly GIT_CONFIG_VALUE_0=true
git -C "$T_DIR/repo" init -q
printf '%s\n' '#!/bin/sh' 'exit 0' > "$T_DIR/stubs/gitleaks"
chmod +x "$T_DIR/stubs/gitleaks"

private_names=(.accounts.json .accounts-backup .accounts.dist.json.backup .accounts.json.backup-20261104 .accounts.json~ .accounts.json___jb_old___ .accounts.json___jb_tmp___ .accounts.json.dist.backup)
for name in "${private_names[@]}"; do
	run git -C "$T_DIR/repo" -c core.excludesFile=/dev/null check-ignore -- "$name"
	assert_rc 0 "$name is ignored without relying on a global Git exclude"
done
run git -C "$T_DIR/repo" -c core.excludesFile=/dev/null check-ignore -- .accounts.dist.json
assert_rc 1 'the exact empty schema template can be versioned'
printf '%s\n' '{"version":1,"accounts":[]}' > "$T_DIR/repo/.accounts.dist.json"
git -C "$T_DIR/repo" add .accounts.dist.json
run env BASIC_ROOT="$T_DIR/repo" PATH="$T_DIR/stubs:$PATH" bash "$T_ROOT/bin/check/secret-scan.sh"
assert_rc 0 'secret-free schema template passes the filename guard'

legacy_repo="$T_DIR/public-template-history"
mkdir -p "$legacy_repo"
cp "$T_ROOT/.gitignore" "$legacy_repo/.gitignore"
git -C "$legacy_repo" init -q
printf '%s\n' '{"version":1,"accounts":[]}' > "$legacy_repo/.accounts.json.dist"
git -C "$legacy_repo" add -f -- .accounts.json.dist
run env BASIC_ROOT="$legacy_repo" PATH="$T_DIR/stubs:$PATH" bash "$T_ROOT/bin/check/secret-scan.sh"
assert_rc 1 'the retired public template filename is not accepted in the current index'
git -C "$legacy_repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm 'former public template'
git -C "$legacy_repo" mv .accounts.json.dist .accounts.dist.json
git -C "$legacy_repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm 'public template rename'
run env BASIC_ROOT="$legacy_repo" PATH="$T_DIR/stubs:$PATH" bash "$T_ROOT/bin/check/secret-scan.sh"
assert_rc 0 'both public template names remain allowed in actual Git history'

for name in "${private_names[@]}"; do
	printf '%s\n' '{"private":"dummy-only"}' > "$T_DIR/repo/$name"
	git -C "$T_DIR/repo" add -f -- "$name"
	run env BASIC_ROOT="$T_DIR/repo" PATH="$T_DIR/stubs:$PATH" bash "$T_ROOT/bin/check/secret-scan.sh"
	assert_rc 1 "a forced index entry for $name fails"
	assert_contains "$T_ERR" 'Private QA account files must not appear' "the $name guard does not expose file contents"
	git -C "$T_DIR/repo" rm -q --cached -- "$name"
	rm -f "$T_DIR/repo/$name"
done

for name in "${private_names[@]}"; do
	history_repo="$T_DIR/history-${name#.accounts}"
	mkdir -p "$history_repo"
	cp "$T_ROOT/.gitignore" "$history_repo/.gitignore"
	git -C "$history_repo" init -q
	printf '%s\n' '{"private":"dummy-only"}' > "$history_repo/$name"
	git -C "$history_repo" add -f -- "$name"
	git -C "$history_repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm fixture
	git -C "$history_repo" rm -q --cached -- "$name"
	rm -f "$history_repo/$name"
	git -C "$history_repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm removed
	run env BASIC_ROOT="$history_repo" PATH="$T_DIR/stubs:$PATH" bash "$T_ROOT/bin/check/secret-scan.sh"
	assert_rc 1 "removed private account file $name remains blocked by history scan"
	assert_contains "$T_ERR" 'Private QA account files must not appear' "the $name history guard does not expose file contents"
done

merge_repo="$T_DIR/merged-history"
mkdir -p "$merge_repo"
cp "$T_ROOT/.gitignore" "$merge_repo/.gitignore"
git -C "$merge_repo" init -q
git -C "$merge_repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm base
base_branch=$(git -C "$merge_repo" branch --show-current)
git -C "$merge_repo" checkout -q -b private-side
printf '%s\n' '{"private":"dummy-only"}' > "$merge_repo/.accounts.json"
git -C "$merge_repo" add -f -- .accounts.json
git -C "$merge_repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm private-side
git -C "$merge_repo" checkout -q -b integration "$base_branch"
git -C "$merge_repo" -c user.name=Fixture -c user.email=fixture@example.invalid merge --no-ff --no-commit private-side >/dev/null
git -C "$merge_repo" rm -q -f -- .accounts.json
git -C "$merge_repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm 'merge without private file'
git -C "$merge_repo" branch -D -q private-side
run env BASIC_ROOT="$merge_repo" PATH="$T_DIR/stubs:$PATH" bash "$T_ROOT/bin/check/secret-scan.sh"
assert_rc 1 'the full-history guard finds a private filename introduced on a merged side branch after its ref is deleted'
assert_contains "$T_ERR" 'Private QA account files must not appear' 'the merged-history guard does not expose file contents'
finish
