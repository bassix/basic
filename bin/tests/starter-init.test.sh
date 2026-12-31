#!/bin/bash
# Tests for bin/starter-init.sh: a build-out arises from a starter release tag (R-41-10, #583), against a fixture starter.
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/starter-init.sh"
no_git_cleanup
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
UP="$T_DIR/starter"
OUT="$T_DIR/out"
mkdir -p "$OUT"

# The fixture starter: tokens, the project routes with the default start entry, the default pages, a README.
git init -q -b main "$UP"
mkdir -p "$UP/design" "$UP/frontend/libs/project/pages" "$UP/frontend/libs/core/pages-default/start" \
	"$UP/frontend/libs/core/contexts/contact/public/contact-page" "$UP/docs/api"
printf '{"openapi":"3.2.0","paths":{}}\n' >"$UP/docs/api/openapi.json"
printf '{"color":"red"}\n' >"$UP/design/tokens.default.json"
printf '{"color":"red"}\n' >"$UP/design/tokens.json"
cat >"$UP/frontend/libs/project/pages/routes.ts" <<'TS'
export const pageRoutes = [
  { path: '', loadComponent: () => import('@basic/pages-default/start').then(module => module.StartPage) },
];
TS
for f in start-page.ts start-page.html start-page.spec.ts index.ts; do printf '// %s\n' "$f" >"$UP/frontend/libs/core/pages-default/start/$f"; done
blog=fixtures/demo/starter
mkdir -p "$UP/$blog/media"
printf '{}\n' >"$UP/$blog/set.json"
printf 'photo\n' >"$UP/$blog/media/version.jpg"
topics=frontend/libs/core/pages-default/starter-topics/content
mkdir -p "$UP/$topics/modules" "$UP/backend/config/project"
printf 'title: Modules\n' >"$UP/$topics/modules/en.yaml"
pictures=frontend/apps/public/public/assets/starter
mkdir -p "$UP/$pictures"
printf 'picture\n' >"$UP/$pictures/workshop-light.webp"
printf 'parameters:\n    app.starter_presentation: true\n' >"$UP/backend/config/project/services.yaml"
cp "$T_ROOT/.starter.json" "$UP/.starter.json"
printf "export const SITE_NAME = 'basic';\nexport const STARTER_PRESENTATION = true;\n" >"$UP/frontend/libs/project/site.ts"
mkdir -p "$UP/.gitea/workflows"
printf "on:\n  schedule:\n    # nightly\n    - cron: '17 2 * * *'\njobs: {}\n" >"$UP/.gitea/workflows/ci.yml"
printf '# basic\n\nThe starter.\n\ngit clone https://github.com/bassix/basic.git basic && cd basic\n' >"$UP/README.md"
git -C "$UP" add -A
git -C "$UP" commit -q -m starter
git -C "$UP" tag v1.0.0 # knows no own minute of a project (#3037)
mkdir -p "$UP/bin/lib"
cp "$T_ROOT/bin/lib/starter.sh" "$UP/bin/lib/starter.sh"
git -C "$UP" add -A
git -C "$UP" commit -q -m 'Own minute of a project'
git -C "$UP" tag v1.2.3
git -C "$UP" tag v1.10.0
git -C "$UP" tag v1.11.0-test.1
git -C "$UP" tag v2.0.0-bad
broken_tag() { git -C "$UP" rm -q design/tokens.default.json && git -C "$UP" commit -q -m old && git -C "$UP" tag v0.0.1; }

run "$SCRIPT"
assert_rc 1 "no arguments is a usage error"
run "$SCRIPT" "Bad_Name" git@example.invalid:x/y.git --upstream "$UP" --dir "$OUT/a"
assert_rc 1 "an invalid name is refused"
run "$SCRIPT" kind -x --upstream "$UP" --dir "$OUT/a"
assert_rc 1 "a target remote that looks like an option is refused"
run "$SCRIPT" kind git@example.invalid:x/y.git --upstream "$UP" --tag main --dir "$OUT/a"
assert_rc 1 "a branch name is not a release tag"
run "$SCRIPT" kind git@example.invalid:x/y.git --upstream "https://u:canary-pw-1@example.invalid/s.git" --dir "$OUT/a"
assert_rc 1 "an upstream URL with a password is refused"
run "$SCRIPT" kind "https://u:canary-pw-2@example.invalid/y.git" --upstream "$UP" --dir "$OUT/a"
assert_rc 1 "a target remote with a password is refused"
run "$SCRIPT" kind git@example.invalid:x/y.git --upstream "https://canary-token-1@example.invalid/s.git" --dir "$OUT/a"
assert_rc 1 "an upstream URL with a token only is refused"
run "$SCRIPT" kind "https://canary-token-2@example.invalid/y.git" --upstream "$UP" --dir "$OUT/a"
assert_rc 1 "a target remote with a token only is refused"
assert_not_contains "$T_ERR" "canary-" "no secret is echoed"
[ ! -e "$OUT/a" ] && pass "a refused call creates nothing" || fail "a refused call creates nothing"

run "$SCRIPT" kind git@example.invalid:x/kind.git --upstream "$UP" --dir "$OUT/kind"
assert_rc 0 "init succeeds without a tag"
# Without --upstream the starter is the repository this checkout came from, and only then the public address (#1997).
# BASIC_ROOT is a stub checkout here: only its remotes are read. git ls-remote of the public address is caught by a stub.
from="$T_DIR/checkout"
git init -q "$from"
ln -s "$T_ROOT/bin" "$from/bin"
git -C "$from" remote add origin "$UP"
run env -u STARTER_UPSTREAM BASIC_ROOT="$from" "$SCRIPT" fromorigin git@example.invalid:x/fromorigin.git --dir "$OUT/fromorigin"
assert_rc 0 "a clone of the starter needs no --upstream"
assert_eq "$UP" "$(git -C "$OUT/fromorigin" remote get-url upstream)" "the origin of the starter checkout becomes upstream"
printf '{}\n' >"$from/.starter.lock"
git -C "$from" remote set-url origin git@example.invalid:x/project.git
git -C "$from" remote add upstream "$UP"
run env -u STARTER_UPSTREAM BASIC_ROOT="$from" "$SCRIPT" fromproject git@example.invalid:x/fromproject.git --dir "$OUT/fromproject"
assert_rc 0 "from a build-out the starter is its upstream, not its own repository"
assert_eq "$UP" "$(git -C "$OUT/fromproject" remote get-url upstream)" "the upstream of the build-out is used"
rm "$from/.starter.lock"
git -C "$from" remote remove origin
mkdir -p "$T_DIR/no-network"
printf '#!/bin/bash\ncase "$1" in ls-remote) printf "%%s\\n" "$*" >"%s"; exit 1 ;; esac\nexec "%s" "$@"\n' "$T_DIR/ls-remote" "$(command -v git)" >"$T_DIR/no-network/git"
chmod +x "$T_DIR/no-network/git"
run env -u STARTER_UPSTREAM PATH="$T_DIR/no-network:$PATH" BASIC_ROOT="$from" "$SCRIPT" frompublic git@example.invalid:x/frompublic.git --dir "$OUT/frompublic"
assert_rc 1 "no reachable tag stops the script"
assert_contains "$T_DIR/ls-remote" "https://github.com/bassix/basic.git" "a checkout without a remote falls back to the public repository"
K="$OUT/kind"
assert_eq "v1.10.0" "$(sed -n 's/.*"upstreamTag": "\(.*\)",/\1/p' "$K/.starter.lock")" "the highest release tag is used, not a test or numerically lower tag"
assert_eq "main" "$(git -C "$K" branch --show-current)" "the project is on branch main"
assert_eq "git@example.invalid:x/kind.git" "$(git -C "$K" remote get-url origin)" "origin is the customer repository"
assert_eq "$UP" "$(git -C "$K" remote get-url upstream)" "upstream is the starter"
assert_contains "$K/README.md" "git clone git@example.invalid:x/kind.git kind && cd kind" "the quick start clones the project"
assert_not_contains "$K/README.md" "git clone https://github.com" "the quick start no longer clones the starter"
assert_eq "" "$(git -C "$K" status --porcelain)" "the worktree is clean after init"
assert_eq "1" "$(git -C "$K" rev-list --count v1.10.0..HEAD)" "one commit on top of the release tag"
assert_eq "chore(starter): initialize kind from starter v1.10.0" "$(git -C "$K" log -1 --format=%s)" "commit message"
assert_eq "$(git -C "$K" diff --name-only v1.10.0 HEAD | LC_ALL=C sort | tr '\n' ' ')" \
	".gitattributes \
.gitea/workflows/ci.yml \
.starter.lock \
README.md \
backend/config/project/services.yaml \
content/project/legal/.gitkeep \
docs/project/api/openapi.json \
$blog/media/version.jpg \
$blog/set.json \
$pictures/workshop-light.webp \
$topics/modules/en.yaml \
frontend/libs/project/pages/routes.ts \
frontend/libs/project/pages/start/start-page/start-page.html \
frontend/libs/project/pages/start/start-page/start-page.ts \
frontend/libs/project/site.ts " \
	"only build-out paths, the removed presentation and the minute of the nightly run change"
# Projects on the same runners must not all begin their complete run in the minute of the starter (#3037).
assert_eq '1 1 1' "$(git -C "$K" diff --numstat HEAD~1 -- .gitea/workflows/ci.yml | awk '{print $1, $2, 1}')" "one line of the pipeline changes"
assert_contains "$K/.gitea/workflows/ci.yml" "    - cron: '0 1 * * *'" "the project kind starts its nightly run at its own minute"
(. "$T_ROOT/bin/lib/starter.sh"; starter_nightly_permitted "$K") && pass "the pipeline tests of the project accept that minute" || fail "the pipeline tests of the project refuse its own minute"
minutes=$(. "$T_ROOT/bin/lib/starter.sh"; for n in $(seq 600); do starter_nightly_minute "project-$n"; done)
assert_eq '' "$(printf '%s\n' "$minutes" | awk '$1 !~ /^[0-5]?[0-9]$/ || $2 !~ /^[0-3]$/ || ($1 == 17 && $2 == 2)')" "every minute lies between 00:00 and 03:59 UTC and is never the starter's"
[ "$(printf '%s\n' "$minutes" | sort -u | wc -l)" -gt 200 ] && pass "names spread over the hours" || fail "names spread over the hours"
run "$SCRIPT" older git@example.invalid:x/older.git --upstream "$UP" --tag v1.0.0 --dir "$OUT/older"
assert_rc 0 "init succeeds with a release from before the own minute"
assert_eq '' "$(git -C "$OUT/older" diff --name-only v1.0.0 -- .gitea/workflows/ci.yml)" "its pipeline stays as it is, because its own starter-check would refuse another minute"
[ ! -e "$K/$blog" ] || fail "build-outs must not keep the starter blog set"
[ ! -e "$K/$topics" ] || fail "build-outs must not keep the starter articles"
[ ! -e "$K/$pictures" ] || fail "build-outs must not keep the pictures of the presentation"
# One source (#1089): every file init writes is a seeded path of .starter.json, which starter-update keeps without a conflict.
seeded_missing=''
for f in $(git -C "$K" diff --name-only v1.10.0 HEAD) design/tokens.json; do
	case "$f" in .gitea/workflows/ci.yml | "$blog"/* | "$topics"/* | "$pictures"/*) continue ;; esac # Removed, never seeded.
	hit=0
	while IFS= read -r pat; do case "$f" in ${pat//\*\*/\*}) hit=1 ;; esac; done < <(jq -r '.seededPaths[]' "$T_ROOT/.starter.json")
	[ "$hit" = 1 ] || seeded_missing="$seeded_missing $f"
done
assert_eq "" "$seeded_missing" "every file init writes is listed in seededPaths"
assert_contains "$K/.gitattributes" "frontend/libs/project/** merge=ours" "gitattributes sets the merge driver for project pages"
assert_contains "$K/.gitattributes" ".starter.lock merge=ours" "gitattributes covers the lock"
assert_eq "$(jq -r '.buildOutPaths | length' "$T_ROOT/.starter.json")" "$(grep -c 'merge=ours' "$K/.gitattributes")" "every buildOutPaths entry of .starter.json is listed"
CHECK="$T_ROOT/bin/starter-check.sh"
run "$CHECK" --root "$K"
assert_rc 0 "starter-check is green right after init"
printf '{"color":"blue"}\n' >"$K/design/tokens.json"
run "$CHECK" --root "$K"
assert_rc 0 "starter-check is green after a colour change in design/tokens.json"
mkdir -p "$K/$pictures"
printf 'another picture\n' >"$K/$pictures/workshop-light.webp"
run "$CHECK" --root "$K"
assert_rc 1 "a removed picture of the presentation cannot be replaced in core"
rm -r "${K:?}/$pictures"
printf '// changed\n' >>"$K/frontend/libs/core/pages-default/start/start-page.ts"
run "$CHECK" --root "$K"
assert_rc 1 "starter-check is red after a Core file change"
assert_contains "$T_OUT" "frontend/libs/core/pages-default/start/start-page.ts" "and names the path"
git -C "$K" checkout -q -- frontend/libs/core design/tokens.json
assert_eq "$(cat "$K/design/tokens.default.json")" "$(cat "$K/design/tokens.json")" "tokens.json comes from tokens.default.json"
assert_eq "$(cat "$K/docs/api/openapi.json")" "$(cat "$K/docs/project/api/openapi.json")" "the project starts with the release API export"
assert_contains "$K/frontend/libs/project/pages/routes.ts" "import('./start/start-page/start-page')" "start route points to the project copy"
assert_not_contains "$K/frontend/libs/project/pages/routes.ts" "contact" "Contact routes stay in core"
[ ! -d "$K/frontend/libs/project/pages/contact" ] || fail "Contact pages must not be copied"
assert_contains "$K/frontend/libs/project/site.ts" "SITE_NAME = 'kind';" "the site name is the project name"
assert_contains "$K/frontend/libs/project/site.ts" "STARTER_PRESENTATION = false;" "a build-out switches the starter start page off (#1998)"
assert_eq 'parameters:
    app.site_name: "kind"' "$(cat "$K/backend/config/project/services.yaml")" \
	"the fresh settings seed uses the project name"
assert_eq "# kind" "$(head -1 "$K/README.md")" "README header names the project"
assert_contains "$K/README.md" "The starter." "the starter README follows the header"
[ -f "$K/content/project/legal/.gitkeep" ] && [ "$(ls -A "$K/content/project/legal" | wc -l | tr -d ' ')" = 1 ] &&
	pass "content/project/legal is empty (kept by .gitkeep)" || fail "content/project/legal is empty (kept by .gitkeep)"
assert_eq "v1.10.0" "$(git -C "$K" describe --tags --abbrev=0 HEAD~1)" "the release tag is in the history"

run "$SCRIPT" kind2 git@example.invalid:x/kind2.git --upstream "$UP" --tag v1.2.3 --dir "$OUT/kind2"
assert_rc 0 "an explicit tag is used"
assert_contains "$OUT/kind2/.starter.lock" '"v1.2.3"' "the lock names the explicit tag"

# A release carrying the example must seed an empty project registration, without deleting other project files.
mkdir -p "$UP/backend/src/Project/Content" "$UP/frontend/libs/project/blocks" "$UP/frontend/tools/eslint"
cp "$T_ROOT/backend/src/Project/Content/DemoBlock.php" "$UP/backend/src/Project/Content/"
cp -R "$T_ROOT/frontend/libs/project/blocks/." "$UP/frontend/libs/project/blocks/"
cp "$T_ROOT/frontend/tools/eslint/component-layout-legacy.json" "$UP/frontend/tools/eslint/"
printf 'customer-owned\n' >"$UP/frontend/libs/project/blocks/keep.txt"
git -C "$UP" add -A
git -C "$UP" commit -q -m example
git -C "$UP" tag v1.2.4
run "$SCRIPT" cleanblocks git@example.invalid:x/cleanblocks.git --upstream "$UP" --tag v1.2.4 --dir "$OUT/cleanblocks"
assert_rc 0 "init removes the starter example"
example="$OUT/cleanblocks"
for path in backend/src/Project/Content/DemoBlock.php frontend/libs/project/blocks/demo-block \
	frontend/libs/project/blocks/block-samples.spec.ts; do
	[ ! -e "$example/$path" ] && pass "example removed: $path" || fail "example removed: $path"
	# Init removed it, so an update keeps the deletion when a release changes the example (#2599).
	jq -e --arg path "$path" 'any(.seededPaths[]; rtrimstr("/**") == $path)' "$T_ROOT/.starter.json" >/dev/null &&
		pass "seeded path: $path" || fail "seeded path: $path"
done
assert_file "$example/frontend/libs/project/blocks/keep.txt" "unrelated project files survive"
run cmp "$T_ROOT/bin/starter-seeds/blocks.ts" "$example/frontend/libs/project/blocks/index.ts"
assert_rc 0 "the project registration is the empty seed"
assert_eq "" "$(git -C "$example" status --porcelain)" "example removal is included in the initial commit"

run "$SCRIPT" kind git@example.invalid:x/kind.git --upstream "$UP" --dir "$OUT/kind"
assert_rc 1 "an existing directory is refused"
assert_eq "# kind" "$(head -1 "$K/README.md")" "the existing project is untouched"

broken_tag
run "$SCRIPT" old git@example.invalid:x/old.git --upstream "$UP" --tag v0.0.1 --dir "$OUT/old"
assert_rc 1 "a tag without the default tokens is refused"
assert_contains "$T_ERR" "tokens.default.json is missing" "names the missing file"
[ ! -e "$OUT/old" ] && [ -z "$(ls -A "$OUT" | grep starter-init)" ] && pass "a failed init leaves no directory behind" ||
	fail "a failed init leaves no directory behind" "$(ls -A "$OUT")"

git -C "$UP" checkout -q v1.2.3 -b nopages
printf 'export const pageRoutes = [];\n' >"$UP/frontend/libs/project/pages/routes.ts"
git -C "$UP" commit -q -am nopages
git -C "$UP" tag v1.3.0
run "$SCRIPT" np git@example.invalid:x/np.git --upstream "$UP" --tag v1.3.0 --dir "$OUT/np"
assert_rc 1 "routes without the default entries are refused"
[ ! -e "$OUT/np" ] && pass "nothing is left behind" || fail "nothing is left behind"

# A tag from before `presentationPaths` names no pictures: the project loses the articles only (#2609).
git -C "$UP" checkout -q -b oldmanifest v1.2.3
jq 'del(.presentationPaths)' "$T_ROOT/.starter.json" >"$UP/.starter.json"
git -C "$UP" commit -q -am oldmanifest
git -C "$UP" tag v1.2.5
run "$SCRIPT" oldmanifest git@example.invalid:x/oldmanifest.git --upstream "$UP" --tag v1.2.5 --dir "$OUT/oldmanifest"
assert_rc 0 "a tag without presentationPaths is initialized"
[ ! -e "$OUT/oldmanifest/$topics" ] && pass "its articles are removed" || fail "its articles are removed"
run "$CHECK" --root "$OUT/oldmanifest"
assert_rc 0 "starter-check accepts the removed articles of a tag without presentationPaths"
rm -r "${OUT:?}/oldmanifest/${pictures:?}"
run "$CHECK" --root "$OUT/oldmanifest"
assert_rc 1 "and protects every other path of that tag"

# The manifest comes from the clone, so it can never make the script delete anything outside the presentation folders.
canary="$T_DIR/canary"
mkdir -p "$canary/starter"
printf 'keep\n' >"$canary/starter/keep.txt"
git -C "$UP" checkout -q -b badmanifest v1.2.3
number=0
# refused <entries as JSON> <what the message names> <label>
refused() {
	number=$((number + 1))
	jq --argjson entries "$1" '.presentationPaths = $entries' "$T_ROOT/.starter.json" >"$UP/.starter.json"
	git -C "$UP" add -A
	git -C "$UP" commit -q --allow-empty -m "manifest $number"
	git -C "$UP" tag "v1.1.$number"
	run "$SCRIPT" bad git@example.invalid:x/bad.git --upstream "$UP" --tag "v1.1.$number" --dir "$OUT/bad"
	assert_rc 2 "refused: $3"
	assert_contains "$T_ERR" "$2" "the message names it: $3"
	assert_eq keep "$(cat "$canary/starter/keep.txt" 2>/dev/null)" "a file outside the clone survives: $3"
	[ ! -e "$OUT/bad" ] && [ -z "$(ls -A "$OUT" | grep starter-init)" ] && pass "nothing is left behind: $3" ||
		fail "nothing is left behind: $3"
}
good=$(jq -c '.presentationPaths' "$T_ROOT/.starter.json")
with() { jq -cn --argjson good "$good" --arg entry "$1" '$good + [$entry]'; }
refused "$(with "$canary/**")" "'$canary/**'" "an absolute path"
refused "$(with "../../../canary/**")" "'../../../canary/**'" "a path that leaves the clone"
refused "$(with "$topics/../../../../../../../../../canary/**")" "$topics/../" "a path that leaves an allowed folder"
refused "$(with '')" "outside the presentation folders: ''" "an empty entry"
refused "$(with '/**')" "'/**'" "the root of the file system"
refused "$(with 'frontend/libs/core/**')" "'frontend/libs/core/**'" "a folder of the starter that is no presentation"
refused "$(with "$topics-old/**")" "'$topics-old/**'" "a folder that only begins like an allowed one"
refused "$(with "$topics/*/en.yaml")" "'$topics/*/en.yaml'" "a wildcard inside"
refused "$(with "$topics/a
b")" 'must be a list of paths' "a line break"
refused '"frontend"' 'must be a list of paths' "a text instead of a list"
refused '[7]' 'must be a list of paths' "a number"
refused 'false' 'must be a list of paths' "false, which is not a missing list"
refused 'null' 'must be a list of paths' "null, which is not a missing list"
rm -r "${UP:?}/${pictures%/*}"
ln -s "$canary" "$UP/${pictures%/*}"
refused "$good" "symbolic link: '$pictures/**'" "a symbolic link on the way"

# With bin/project-env.sh in the tag the build-out gets its own environment, derived from the name and the remote (#1030).
git -C "$UP" checkout -q -b envbranch v1.2.3
mkdir -p "$UP/bin/lib"
cp "$T_ROOT/.gitignore" "$UP/.gitignore"
cp "$T_ROOT/bin/project-env.sh" "$UP/bin/"; cp "$T_ROOT/bin/lib/common.sh" "$UP/bin/lib/"
cp "$T_ROOT/.env.dist" "$UP/.env.dist"
git -C "$UP" add -A; git -C "$UP" commit -q -m env; git -C "$UP" tag v1.4.0
run "$SCRIPT" envy git@example.invalid:acme/envy-site.git --upstream "$UP" --tag v1.4.0 --number 61 --dir "$OUT/envy"
assert_rc 0 "init with project-env.sh succeeds"
assert_file "$OUT/envy/.env" "the build-out has a local environment"
assert_contains "$OUT/envy/.env" "APP_NAME=envy" "APP_NAME is the project name"
assert_contains "$OUT/envy/.env" "DOCKER_MODE=dev" "make setup of a new project starts a local environment (#1997)"
assert_contains "$OUT/envy/.env" "NGINX_PORT=16100" "the requested port block is used"
assert_contains "$OUT/envy/.env" 'GITEA_REPO="envy-site"' "the Gitea repository follows the target remote"
assert_contains "$T_ERR" "16100-16199" "the init output names the port block"
if git -C "$OUT/envy" check-ignore -q .env; then pass "the environment is ignored by Git"; else fail "the environment is ignored by Git"; fi
run "$SCRIPT" nope git@example.invalid:acme/nope.git --upstream "$UP" --tag v1.4.0 --number 02 --dir "$OUT/nope"
assert_rc 1 "an invalid project number fails the init loudly"

# The clean-up of git goes on after the script and holds HEAD.lock for the next command of the caller (#2727).
run with_git_cleanup "$SCRIPT" tidy git@example.invalid:acme/tidy.git --upstream "$UP" --tag v1.2.3 --dir "$OUT/tidy"
assert_rc 0 "init succeeds where git cleans up after every commit"
if git_cleanup_started; then fail "init starts no clean-up in the background"; else pass "init starts no clean-up in the background"; fi
assert_eq '' "$(git -C "$OUT/tidy" config --local --get-regexp '^(gc|maintenance)\.')" "init writes no setting for it into the project"
with_git_cleanup git -C "$OUT/tidy" commit -q --allow-empty -m 'By the caller'
if git_cleanup_started; then pass "the same commit without the script does start it"; else fail "the same commit without the script does start it"; fi

finish
