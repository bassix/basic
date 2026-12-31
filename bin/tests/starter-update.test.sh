#!/bin/bash
# Local Git fixtures prove preservation, rollback and noninteractive override review.
. "$(dirname "$0")/lib.sh"
[ -n "$T_DIR" ] && [ -d "$T_DIR" ] || exit 1
# Match command working directories across duplicate slashes and symlinked temp roots.
T_DIR=$(cd "$T_DIR" && pwd -P) || exit 1
no_git_cleanup
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
export GIT_OPTIONAL_LOCKS=0 STARTER_UPDATE_SKIP_POST=1
UP="$T_DIR/starter"
git init -q -b main "$UP"
mkdir -p "$UP/bin/lib" "$UP/design" "$UP/frontend/libs/project/pages" \
	"$UP/frontend/libs/core/pages-default/start" "$UP/frontend/libs/core/contexts/contact/public/contact-page"
cp "$T_ROOT/bin/starter-update.sh" "$T_ROOT/bin/starter-check.sh" "$UP/bin/"
cp "$T_ROOT/bin/lib/common.sh" "$T_ROOT/bin/lib/starter.sh" "$UP/bin/lib/"
cp "$T_ROOT/.starter.json" "$UP/.starter.json"
printf '{}\n' >"$UP/design/tokens.default.json"
printf '{}\n' >"$UP/design/tokens.json"
printf 'Principles\n' >"$UP/design/principles.md"
printf '# Starter report v0.2.0\n' >"$UP/design/tokens.report.md"
printf '# Starter\n' >"$UP/README.md"
mkdir -p "$UP/.gitea/workflows"
printf "on:\n  schedule:\n    # nightly\n    - cron: '17 2 * * *'\njobs: {}\n" >"$UP/.gitea/workflows/ci.yml"
printf 'ignored/\n' >"$UP/.gitignore"
printf '* text=auto\n' >"$UP/.gitattributes"
# v0.1.9 is a release from before the presentation: v0.2.0 adds its articles and pictures.
article=frontend/libs/core/pages-default/starter-topics/content/factory/en.yaml
picture=frontend/apps/public/public/assets/starter/workshop-light.webp
cat >"$UP/frontend/libs/project/pages/page-slugs.ts" <<'TS'
export const PROJECT_PAGE_SLUGS = {};
TS
cat >"$UP/frontend/libs/project/pages/routes.ts" <<'TS'
export const routes = [
  import('@basic/pages-default/start').then(module => module.StartPage),
];
TS
printf 'Starter home\n' >"$UP/frontend/libs/core/pages-default/start/start-page.html"
cp "$T_ROOT/frontend/libs/core/pages-default/start/start-page.ts" "$UP/frontend/libs/core/pages-default/start/"
printf 'Contact\n' >"$UP/frontend/libs/core/contexts/contact/public/contact-page/contact-page.html"
mkdir -p "$UP/docs/api"
printf '{}\n' >"$UP/docs/api/openapi.json"
printf '# Extension points\n\nOld chapter\n' >"$UP/docs/extension-points.md"
printf '# Upgrading\n\nOld history\n' >"$UP/UPGRADING.md"
printf 'Starter note\n' >"$UP/docs/starter-note.md"
git -C "$UP" add .
git -C "$UP" commit -qm 'Fixture starter before the presentation'
git -C "$UP" tag v0.1.9
blog=fixtures/demo/starter
mkdir -p "$UP/$blog"
printf 'starter\n' >"$UP/$blog/set.json"
mkdir -p "$UP/${article%/*}" "$UP/${picture%/*}"
printf 'title: The factory\n' >"$UP/$article"
printf 'A picture\n' >"$UP/$picture"
git -C "$UP" add .
git -C "$UP" commit -qm 'Fixture starter'
git -C "$UP" tag v0.2.0
printf 'New starter home\n' >"$UP/frontend/libs/core/pages-default/start/start-page.html"
mkdir -p "$UP/docs/extension-points" "$UP/upgrading.d"
printf '[Index](extension-points/index.md)\n' >"$UP/docs/extension-points.md"
printf '[Chapter](chapter.md)\n' >"$UP/docs/extension-points/index.md"
printf '# Old chapter\n' >"$UP/docs/extension-points/chapter.md"
printf '# Upgrading\n\n## New release\n\nOld history\n' >"$UP/UPGRADING.md"
printf '# Upgrade notes\n' >"$UP/upgrading.d/README.md"
printf 'Changed starter note\n' >"$UP/docs/starter-note.md"
mkdir -p "$UP/ai-log"
printf 'Additive starter text\n' >"$UP/ai-log/starter.md"
git -C "$UP" add .
git -C "$UP" commit -qm 'Update starter home'
git -C "$UP" tag v0.2.1-test.1
printf 'Further starter change\n' >"$UP/frontend/libs/core/contexts/contact/public/contact-page/contact-page.html"
git -C "$UP" commit -qam 'Further starter change'
git -C "$UP" tag v0.2.1-test.2
git -C "$UP" tag v0.2.1
# A release that changes build-out paths: one existing file and one new file (#1089).
printf 'revised\n' >"$UP/$blog/set.json"
printf 'new\n' >"$UP/$blog/version.de.md"
printf 'Release principles\n' >"$UP/design/principles.md"
mkdir -p "$UP/fixtures/project"
printf 'Release fixtures note\n' >"$UP/fixtures/project/README.md"
# Files that starter-init rewrites (seededPaths): the build-out keeps its version, the update reports the release diff.
printf 'Release readme change\n' >>"$UP/README.md"
printf '* text=auto eol=lf\n' >"$UP/.gitattributes"
printf 'definePageSlugs(PROJECT_PAGE_SLUGS);\n' >>"$UP/frontend/libs/project/pages/page-slugs.ts"
printf 'title: The factory, revised\n' >"$UP/$article"
new_article=${article%/factory/*}/extra/en.yaml
mkdir -p "$UP/${new_article%/*}"
printf 'title: An extra topic\n' >"$UP/$new_article"
new_picture=${picture%/*}/extra-light.webp
printf 'An extra picture\n' >"$UP/$new_picture"
git -C "$UP" add .
git -C "$UP" commit -qm 'Fixture release touching build-out paths'
git -C "$UP" tag v0.2.2
jq '.presentationPaths += ["../outside/**"]' "$T_ROOT/.starter.json" >"$UP/.starter.json"
git -C "$UP" commit -qam 'Fixture presentation path outside the project'
git -C "$UP" tag v0.2.7
git -C "$UP" checkout -q v0.2.0
printf 'Conflicting upstream core\n' >"$UP/frontend/libs/core/pages-default/start/start-page.html"
git -C "$UP" commit -qam 'Fixture core conflict'
git -C "$UP" tag v0.2.3
printf '{"version":1,"buildOutPaths":null,"additivePaths":[]}\n' >"$UP/.starter.json"
git -C "$UP" commit -qam 'Fixture malformed boundary'
git -C "$UP" tag v0.2.4
blob=$(printf 'Not a commit' | git -C "$UP" hash-object -w --stdin)
git -C "$UP" tag v0.2.5 "$blob"
git -C "$UP" checkout -q v0.2.1-test.1
cat >"$UP/bin/starter-check.sh" <<'CHECK'
#!/bin/bash
case "${1:-}" in
--overrides)
  printf 'overrides %s\n' "$PWD" >>"$POST_LOG"
  jq '.overrides = [{project: "x", core: "y", checkedAt: .upstreamTag}]' .starter.lock >.starter.lock.tmp
  mv .starter.lock.tmp .starter.lock
  [ "$FAIL_POST" != overrides ] || exit 8
  ;;
*) exit 1 ;;
esac
CHECK
# The content upgrade records the stack it would touch; the real one needs Docker.
cat >"$UP/bin/content-upgrade.sh" <<'UPGRADE'
#!/bin/bash
printf 'content-upgrade %s %s\n' "$*" "$PWD" >>"$POST_LOG"
printf 'content-upgrade [%s] [%s]\n' "${DOCKER_ENV_FILE:-}" "${DOCKER_LIST_ROOT:-}" >>"$POST_LOG.stack"
UPGRADE
chmod +x "$UP/bin/content-upgrade.sh"
git -C "$UP" add bin/content-upgrade.sh
git -C "$UP" commit -qam 'Fixture override option'
git -C "$UP" tag v0.2.6
git -C "$UP" checkout -q v0.2.2
printf '# Release report v0.2.8\n' >"$UP/design/tokens.report.md"
git -C "$UP" commit -qam 'Fixture release changing token report'
git -C "$UP" tag v0.2.8
printf "on:\n  schedule:\n    # nightly, all jobs\n    - cron: '20 2 * * *'\njobs: {a: 1}\n" >"$UP/.gitea/workflows/ci.yml"
git -C "$UP" commit -qam 'Fixture release that changes the lines around the nightly run'
git -C "$UP" tag v0.2.9

new_child() {
	repo="$T_DIR/$1"
	"$T_ROOT/bin/starter-init.sh" "$1" "$T_DIR/customer.git" --upstream "$UP" --tag "${from:-v0.2.0}" --dir "$repo" \
		>"$T_OUT" 2>"$T_ERR" || { cat "$T_ERR"; exit 1; }
	git -C "$repo" checkout -qb "starter/update-${2:-v0.2.1-test.1}"
}
update() { "$repo/bin/starter-update.sh" "$@"; }
dirty() { printf 'Dirty\n' >>"$repo/README.md"; }
staged() { dirty; git -C "$repo" add README.md; }
untracked() { printf 'Untracked\n' >"$repo/untracked.txt"; }
merging() { git -C "$repo" rev-parse HEAD >"$repo/.git/MERGE_HEAD"; }
rebasing() { mkdir "$repo/.git/rebase-merge"; }
applying() { mkdir "$repo/.git/rebase-apply"; }
cherry_picking() { git -C "$repo" rev-parse HEAD >"$repo/.git/CHERRY_PICK_HEAD"; }
wrong_branch() { git -C "$repo" checkout -q main; }
detached() { git -C "$repo" checkout -q --detach; }
both_changed() {
	printf 'Child principles\n' >"$repo/design/principles.md"
	git -C "$repo" commit -qam 'Child changes a build-out path the release also changes'
}
# Reaches the post-merge byte guard: without merge=ours the text merge of a seeded file succeeds but differs from both sides.
no_driver() {
	grep -v '^README.md merge=ours' "$repo/.gitattributes" >"$T_DIR/attrs"
	cp "$T_DIR/attrs" "$repo/.gitattributes"
	printf 'Child header\n' | cat - "$repo/README.md" >"$T_DIR/readme"
	cp "$T_DIR/readme" "$repo/README.md"
	git -C "$repo" commit -qam 'Child drops the merge driver for the README'
}
tag_boundary() {
	jq '.buildOutPaths -= ["design/principles.md"]' "$repo/.starter.json" >"$T_DIR/manifest"
	cp "$T_DIR/manifest" "$repo/.starter.json"
	printf 'Child principles\n' >"$repo/design/principles.md"
	git -C "$repo" commit -qam 'Fixture attempts to weaken local boundary'
}
conflict() {
	printf 'Conflicting child core\n' >"$repo/frontend/libs/core/pages-default/start/start-page.html"
	git -C "$repo" commit -qam 'Fixture core violation'
}
no_remote() { git -C "$repo" remote remove upstream; }
bad_remote() { git -C "$repo" remote set-url upstream "$T_DIR/nonexistent"; }
no_setup() { :; }

# One negative table covers immutable pre-checks and rollback after merge starts.
while read -r name setup tag phase error; do
	new_child "$name" "$tag"
	"$setup"
	before_head=$(git -C "$repo" rev-parse HEAD)
	before_status=$(git -C "$repo" status --porcelain)
	before_index=$(git -C "$repo" write-tree)
	before_index_bytes=$(git hash-object "$repo/.git/index")
	before_content=$(git -C "$repo" diff --binary HEAD)
	before_config=$(git -C "$repo" config --local --list)
	before_refs=$(git -C "$repo" show-ref)
	run update "$tag"
	[ "$T_RC" -ne 0 ] && pass "$name: rejected" || fail "$name: accepted"
	assert_contains "$T_ERR" "$error" "$name: clear error"
	assert_eq "$before_head" "$(git -C "$repo" rev-parse HEAD)" "$name: HEAD preserved"
	assert_eq "$before_status" "$(git -C "$repo" status --porcelain)" "$name: status preserved"
	assert_eq "$before_index" "$(git -C "$repo" write-tree)" "$name: index tree preserved"
	assert_eq "$before_content" "$(git -C "$repo" diff --binary HEAD)" "$name: content preserved"
	if [ "$phase" = pre ]; then
		assert_eq "$before_index_bytes" "$(git hash-object "$repo/.git/index")" "$name: index bytes preserved"
		assert_eq "$before_config" "$(git -C "$repo" config --local --list)" "$name: no config writes"
		assert_eq "$before_refs" "$(git -C "$repo" show-ref)" "$name: no ref writes or stash"
		[ ! -e "$repo/.git/FETCH_HEAD" ] && pass "$name: no fetch" || fail "$name: fetched"
	else
		assert_contains "$T_ERR" "$before_head" "$name: error names initial HEAD"
	fi
	[ ! -e "$repo/.git/starter-update-initial-head" ] && pass "$name: recovery file removed" || fail "$name: recovery file remains"
	done <<'CASES'
dirty dirty v0.2.1-test.1 pre clean
staged staged v0.2.1-test.1 pre clean
untracked untracked v0.2.1-test.1 pre clean
merging merging v0.2.1-test.1 pre MERGE_HEAD
rebasing rebasing v0.2.1-test.1 pre rebase-merge
applying applying v0.2.1-test.1 pre rebase-apply
cherry-picking cherry_picking v0.2.1-test.1 pre CHERRY_PICK_HEAD
wrong-branch wrong_branch v0.2.1-test.1 pre branch,
detached detached v0.2.1-test.1 pre detached
both-changed both_changed v0.2.2 rollback both changed these build-out paths
tag-boundary tag_boundary v0.2.2 rollback design/principles.md
byte-guard no_driver v0.2.2 rollback build-out bytes changed
conflict conflict v0.2.3 rollback type:lesson
malformed-boundary no_setup v0.2.4 rollback invalid
presentation-path no_setup v0.2.7 rollback ../outside/**
missing-tag no_setup v9.9.9 failure missing
blob-tag no_setup v0.2.5 failure commit
no-remote no_remote v0.2.1-test.1 failure upstream
bad-remote bad_remote v0.2.1-test.1 failure initial
CASES

new_child usage
for tag in '' main v1.2 v1.2.3-rc.1 v1.2.3-test. 'v1.2.3;touch injected' v1x2x3 v1.2.3/test.1; do
	run update "$tag"
	assert_rc 1 "usage rejects: $tag"
	assert_contains "$T_ERR" 'Usage:' 'usage is printed'
done
run update v0.2.1-test.1 --issue bad
assert_rc 1 'issue footer must be numeric'

new_child consecutive
home=frontend/libs/project/pages/start/start-page.html
about=frontend/libs/project/pages/about.html
operations=bin/project/off-host-backup.sh
printf 'Our project home\n' >"$repo/$home"
printf 'About our project\n' >"$repo/$about"
mkdir -p "$repo/bin/project"
printf '#!/bin/bash\necho own operations script\n' >"$repo/$operations"
chmod +x "$repo/$operations"
printf '{"upstreamTag":"v0.2.0","overrides":[{"project":"x","core":"y","checkedAt":"v0.2.0"}]}\n' >"$repo/.starter.lock"
git -C "$repo" add .
git -C "$repo" commit -qm 'Customize project pages and overrides'
home_bytes=$(git hash-object "$repo/$home")
about_bytes=$(git hash-object "$repo/$about")
operations_bytes=$(git hash-object "$repo/$operations")
overrides=$(jq -c .overrides "$repo/.starter.lock")
for tag in v0.2.1-test.1 v0.2.1-test.2; do
	if [ "$tag" = v0.2.1-test.2 ]; then
		# Start the next update from the updated state, retaining upstream ancestry.
		git -C "$repo" checkout -qb "starter/update-$tag"
	fi
	initial=$(git -C "$repo" rev-parse HEAD)
	git -C "$repo" tag -d "$tag" >/dev/null
	run update "$tag" --issue 584
	assert_rc 0 "AK-41-02: adopt $tag without conflict"
	assert_contains "$T_ERR" 'docs/extension-points/index.md' "$tag: update points to the index"
	assert_contains "$repo/docs/extension-points.md" 'extension-points/index.md' "$tag: old reference preserved"
	assert_contains "$repo/docs/extension-points/index.md" 'chapter.md' "$tag: index adopted"
	assert_file "$repo/docs/extension-points/chapter.md" "$tag: chapter adopted"
	assert_file "$repo/upgrading.d/README.md" "$tag: upgrade directory adopted"
	assert_contains "$repo/UPGRADING.md" 'New release' "$tag: upgrade notes adopted"
	assert_contains "$repo/UPGRADING.md" 'Old history' "$tag: history retained"
	assert_eq "$home_bytes" "$(git hash-object "$repo/$home")" "$tag: own home byte-identical"
	assert_eq "$about_bytes" "$(git hash-object "$repo/$about")" "$tag: new page byte-identical"
	assert_eq "$operations_bytes" "$(git hash-object "$repo/$operations")" "$tag: own operations script byte-identical (#2285)"
	[ -x "$repo/$operations" ] && pass "$tag: own operations script stays executable" || fail "$tag: own operations script lost its mode"
	assert_eq "$tag" "$(jq -r .upstreamTag "$repo/.starter.lock")" "$tag: lock advanced"
	assert_eq "$(git -C "$repo" rev-parse "$tag^{commit}")" "$(jq -r .upstreamCommit "$repo/.starter.lock")" "$tag: lock records the upstream commit"
	assert_eq "$initial" "$(jq -r .initialHead "$repo/.starter.lock")" "$tag: initial HEAD committed in lock"
	assert_eq "$overrides" "$(jq -c .overrides "$repo/.starter.lock")" "$tag: overrides preserved"
	assert_eq '' "$(git -C "$repo" status --porcelain)" "$tag: clean worktree"
	run git -C "$repo" config --local --get-all merge.ours.driver
	assert_rc 1 "$tag: update leaves no repository merge driver"
	assert_eq '2' "$(git -C "$repo" log -1 --format=%P | wc -w | tr -d ' ')" "$tag: merge has two parents"
	assert_eq "$initial" "$(git -C "$repo" rev-parse HEAD^1)" "$tag: first parent is initial HEAD"
	assert_eq "$(git -C "$repo" rev-parse "$tag^{commit}")" "$(git -C "$repo" rev-parse HEAD^2)" "$tag: second parent is starter"
	assert_contains <(git -C "$repo" log -1 --format=%B) 'Refs #584' "$tag: issue footer"
	assert_contains "$repo/frontend/libs/core/pages-default/start/start-page.html" 'New starter home' "$tag: starter home update visible"
	run "$repo/bin/starter-check.sh"
	assert_rc 0 "$tag: starter-check reports no deviation"
done
assert_contains "$repo/frontend/libs/core/contexts/contact/public/contact-page/contact-page.html" 'Further starter change' 'second starter change visible'
assert_file "$repo/ai-log/starter.md" 'additive starter path adopted'
run update v0.2.1-test.2
assert_rc 1 'already adopted tag cannot amend an existing commit'

# The project keeps the minute of its nightly run (#3037), also when the release changes the lines beside it.
for tag in v0.2.1 v0.2.9; do
	new_child "nightly-${tag##*.}" "$tag"
	sed "s/cron: .*/cron: '5 3 * * *'/" "$repo/.gitea/workflows/ci.yml" >"$T_DIR/ci.yml"
	cp "$T_DIR/ci.yml" "$repo/.gitea/workflows/ci.yml"
	git -C "$repo" commit -qam 'Own minute'
	run update "$tag"
	assert_rc 0 "$tag is adopted with an own minute"
	assert_eq "$(git -C "$UP" show "$tag:.gitea/workflows/ci.yml" | sed "s/cron: .*/cron: '5 3 * * *'/")" "$(cat "$repo/.gitea/workflows/ci.yml")" "$tag: the pipeline of the release with the minute of the project"
	run "$repo/bin/starter-check.sh"
	assert_rc 0 "$tag: starter-check accepts it"
done
new_child nightly-foreign v0.2.9
printf 'on: push\n' >"$repo/.gitea/workflows/ci.yml"
git -C "$repo" commit -qam 'Another pipeline'
run update v0.2.9
assert_rc 1 'any other change of the pipeline stays a conflict'

# A successful update must not suppress conflicts in later project work (#2006).
new_child later-rebase v0.2.2
run update v0.2.2
assert_rc 0 'update completes before ordinary project work'
git -C "$repo" checkout -qb project-target
printf 'Target project principles\n' >"$repo/design/principles.md"
git -C "$repo" commit -qam 'Target changes project principles'
git -C "$repo" checkout -qb project-topic HEAD^
printf 'Topic project principles\n' >"$repo/design/principles.md"
git -C "$repo" commit -qam 'Topic changes the same project line'
run git -C "$repo" rebase project-target
assert_rc 1 'later project rebase stops for a conflict'
assert_contains <(git -C "$repo" diff --name-only --diff-filter=U) 'design/principles.md' 'project path stays unmerged'
assert_contains "$repo/design/principles.md" 'Target project principles' 'conflict retains target bytes'
assert_contains "$repo/design/principles.md" 'Topic project principles' 'conflict retains topic bytes'
if [ -d "$repo/.git/rebase-merge" ]; then git -C "$repo" rebase --abort; fi

# Only the old updater's exact value is removed; custom values stay intact even during a conflicting update.
for driver in true false mixed; do
	new_child "driver-$driver" v0.2.2
	if [ "$driver" = mixed ]; then
		git -C "$repo" config --local --add merge.ours.driver true
		git -C "$repo" config --local --add merge.ours.driver false
	else
		git -C "$repo" config --local merge.ours.driver "$driver"
	fi
	run update v0.2.2
	assert_rc 0 "$driver: update uses its own scoped driver"
	if [ "$driver" = true ]; then
		assert_contains "$T_ERR" 'removed repository merge.ours.driver=true' 'legacy driver removal is announced'
		run git -C "$repo" config --local --get-all merge.ours.driver
		assert_rc 1 'legacy driver is absent after update'
	else
		assert_eq false "$(git -C "$repo" config --local --get-all merge.ours.driver)" "$driver: custom driver remains unchanged"
	fi
done

# Open update PR (#1123): the next tag is adopted on the existing starter/update-<older tag> branch.
new_child openbranch v0.2.1-test.1
run update v0.2.1-test.1
assert_rc 0 'first tag adopted'
run update v0.2.1-test.2
assert_rc 0 'next tag adopted on the open starter/update-v0.2.1-test.1 branch'
assert_eq v0.2.1-test.2 "$(jq -r .upstreamTag "$repo/.starter.lock")" 'second tag recorded on the same branch'

# Review accepts release tags only. Run both updates on the original release branch (#2747).
new_child reviewbranch v0.2.1
base=$(git -C "$repo" rev-parse HEAD)
run update v0.2.1
assert_rc 0 'adopt the first release on its own branch'
run update v0.2.2
assert_rc 0 'advance to the next release without renaming the branch'
tip=$(git -C "$repo" rev-parse HEAD)
git clone -q --bare "$repo" "$T_DIR/customer.git" || exit 1
git -C "$T_DIR/customer.git" update-ref refs/heads/develop "$base" || exit 1
git -C "$T_DIR/customer.git" update-ref refs/pull/5/head "$tip" || exit 1
git -C "$repo" rev-list "$tip" "^$base" | jq -Rsc 'split("\n") | map(select(length > 0) |
	{sha:.,commit:{author:{name:"a",email:"a"},committer:{name:"b",email:"b"},message:"test"}})' >"$T_DIR/commits"
review_update() (
	BASIC_ROOT=$repo
	. "$T_ROOT/bin/lib/review-authors.sh"
	metadata=$(jq -nc --arg h "$tip" --arg b "$1" '{base:{ref:"develop"},head:{sha:$h,ref:$b}}')
	starter_update_evidence 5 "$metadata" "$T_DIR/commits" "$T_DIR/proof"
)
run review_update "$(git -C "$repo" branch --show-current)"
assert_rc 0 'the actual two release merges prove the branch name'
assert_eq v0.2.2 "$(cat "$T_DIR/proof/starter-tag")" 'review uses the final release'
run review_update starter/update-v0.2.0
assert_rc 1 'the inherited release predates this update and cannot name it'

# Three-way (#1089): a release changes build-out paths. Untouched by the build-out, the release version is taken and reported.
new_child threeway v0.2.2
run update v0.2.2 --issue 1089
assert_rc 0 "release-changed build-out paths the build-out did not modify are accepted"
assert_eq "$(git -C "$UP" show v0.2.2:design/principles.md)" "$(cat "$repo/design/principles.md")" "existing path: release version taken"
assert_eq "$(git -C "$UP" show v0.2.2:fixtures/project/README.md)" "$(cat "$repo/fixtures/project/README.md")" "new path: release version taken"
assert_contains "$T_ERR" '  design/principles.md' "report lists the changed existing path"
assert_contains "$T_ERR" '  fixtures/project/README.md' "report lists the new path"
assert_eq "$(git -C "$repo" rev-parse v0.2.2^{commit})" "$(jq -r .upstreamCommit "$repo/.starter.lock")" "lock records the upstream commit"
# Seeded files (README header, .gitattributes) are the build-out's: kept, reported with the release diff, never a conflict.
assert_contains "$T_ERR" 'files that starter-init seeded' "report announces the seeded files"
assert_contains "$T_ERR" '  README.md' "report lists README.md"
assert_contains "$T_ERR" '  .gitattributes' "report lists .gitattributes"
assert_contains "$T_ERR" '+Release readme change' "report shows the release diff of README.md"
assert_eq '# threeway' "$(head -n 1 "$repo/README.md")" "build-out README header kept"
assert_not_contains "$repo/README.md" 'Release readme change' "release README change not applied"
assert_not_contains "$repo/.gitattributes" 'eol=lf' "build-out .gitattributes kept"
# The guard then needs neither a tag nor a remote (#1090).
git -C "$repo" tag -l | xargs git -C "$repo" tag -d >/dev/null
git -C "$repo" remote remove upstream
run "$repo/bin/starter-check.sh"
assert_rc 0 "starter-check passes offline from the recorded commit"

# Seeded project page slugs (#2604): build-out addresses stay unchanged without --keep-build-out and the release diff is printed.
new_child seeded-slugs v0.2.2
slugs=frontend/libs/project/pages/page-slugs.ts
cat >"$repo/$slugs" <<'TS'
export const PROJECT_PAGE_SLUGS = {
  about: { en: 'about', de: 'ueber-uns' },
};
TS
git -C "$repo" commit -qam 'Child adds project page slugs'
slugs_bytes=$(git hash-object "$repo/$slugs")
run update v0.2.2
assert_rc 0 'seeded page-slugs.ts changed on both sides passes without --keep-build-out'
assert_eq "$slugs_bytes" "$(git hash-object "$repo/$slugs")" 'project page-slugs.ts is byte-identical'
assert_contains "$T_ERR" "  $slugs" 'report lists page-slugs.ts'
assert_contains "$T_ERR" '+definePageSlugs(PROJECT_PAGE_SLUGS);' 'report shows the release diff of page-slugs.ts'

# Both changed: --keep-build-out confirms that the build-out version stays; other release changes are still taken.
new_child keep v0.2.2
both_changed
run update v0.2.2 --keep-build-out
assert_rc 0 "--keep-build-out proceeds past a both-changed path"
assert_eq 'Child principles' "$(cat "$repo/design/principles.md")" "build-out version kept"
assert_eq 'Release fixtures note' "$(cat "$repo/fixtures/project/README.md")" "path the build-out did not modify still taken"
assert_contains "$T_ERR" '--keep-build-out kept the build-out version' "report names the kept paths"
assert_contains "$T_ERR" '  design/principles.md' "report lists the kept path"

# The build-out deleted a build-out path that the release changed (#1913): a modify/delete conflict, a both-changed path.
deleted_principles() {
	git -C "$repo" rm -q design/principles.md
	git -C "$repo" commit -qm 'Child deletes a build-out path the release also changes'
}
new_child delete-refused v0.2.2
deleted_principles
before_head=$(git -C "$repo" rev-parse HEAD)
run update v0.2.2
assert_rc 1 'a deleted build-out path changed by the release stops without --keep-build-out'
assert_contains "$T_ERR" 'both changed these build-out paths' 'the both-changed message is printed'
assert_contains "$T_ERR" 'design/principles.md' 'the message names the deleted path'
assert_contains "$T_ERR" '--keep-build-out' 'the message names the flag'
assert_not_contains "$T_ERR" 'merge failed' 'it is not reported as a starter defect'
assert_eq "$before_head" "$(git -C "$repo" rev-parse HEAD)" 'the refused run is rolled back'
assert_eq '' "$(git -C "$repo" status --porcelain)" 'the refused run leaves a clean worktree'
[ ! -e "$repo/.git/MERGE_HEAD" ] && pass 'the refused run leaves no unfinished merge' || fail 'unfinished merge remains'

# Initialization removed the presentation of the starter; a release that revises it does not bring it back (#2609).
new_child presentation v0.2.2
[ ! -e "$repo/$article" ] || fail 'the initialized project must not have the presentation'
run update v0.2.2
assert_rc 0 'a revised article of the presentation does not stop the update'
[ ! -e "$repo/$blog" ] || fail 'the blog set came back'
[ ! -e "$repo/$article" ] && pass 'the presentation stays removed' || fail 'the presentation came back'
[ ! -e "$repo/$new_article" ] && [ ! -e "$repo/$new_picture" ] && pass 'a new article and a new picture stay out too' ||
	fail 'the release brought a new article or picture into the project'
assert_eq '' "$(git -C "$repo" status --porcelain)" 'the worktree is clean after the presentation is left out'
assert_eq 2 "$(git -C "$repo" log --merges -1 --format=%P | wc -w | tr -d ' ')" 'the update is still a merge of the release'
assert_eq 'Release fixtures note' "$(cat "$repo/fixtures/project/README.md")" 'the other release changes are taken past the presentation'
assert_eq v0.2.2 "$(jq -r .upstreamTag "$repo/.starter.lock")" 'the lock advanced past the presentation'

# A project from before the presentation removed nothing, so it receives the files.
from=v0.1.9 new_child presentation-older v0.2.2
run update v0.2.2
assert_rc 0 'a project from before the presentation takes the release'
[ -e "$repo/$article" ] && [ -e "$repo/$new_picture" ] && pass 'the presentation arrives there' ||
	fail 'the update took away files that the project never removed'

[ ! -e "$repo/$blog" ] || fail 'an older build-out received the starter blog'

from=v0.1.9 new_child own-blog v0.2.2
mkdir -p "$repo/$blog"
printf 'ours\n' >"$repo/$blog/set.json"
git -C "$repo" add "$blog"
git -C "$repo" commit -qm 'Keep a project blog'
run update v0.2.2
assert_rc 0 'a project set survives a conflicting starter addition'
assert_eq ours "$(cat "$repo/$blog/set.json")" 'the project keeps its manifest'
[ ! -e "$repo/$blog/version.de.md" ] || fail 'a starter post entered the project set'

# A project that kept the presentation gets its new files.
new_child presentation-kept v0.2.2
git -C "$repo" checkout -q v0.2.0 -- "$article" "$picture"
git -C "$repo" commit -qm 'Child keeps the presentation'
run update v0.2.2
assert_rc 0 'a project with the presentation takes the release'
[ -e "$repo/$new_article" ] && [ -e "$repo/$new_picture" ] && pass 'new files of the presentation arrive there' ||
	fail 'the project with the presentation misses its new files'
assert_eq 'title: The factory, revised' "$(cat "$repo/$article")" 'and the revised article'

# An article that the project changed is never taken away: that conflict stops the update.
new_child presentation-changed v0.2.2
git -C "$repo" checkout -q v0.2.0 -- "$article"
printf 'title: The words of the project\n' >"$repo/$article"
git -C "$repo" add "$article"
git -C "$repo" commit -qm 'Child changes an article'
before_head=$(git -C "$repo" rev-parse HEAD)
run update v0.2.2
assert_rc 1 'an article that both sides changed stops the update'
assert_eq "$before_head" "$(git -C "$repo" rev-parse HEAD)" 'the project is back at its commit'
assert_eq 'title: The words of the project' "$(cat "$repo/$article")" 'the words of the project are still there'

# A copy in the project's own folder is a file of the project, not the renamed article.
new_child presentation-copied v0.2.2
copy=content/project/factory.yaml
mkdir -p "$repo/${copy%/*}"
git -C "$repo" show "v0.2.0:$article" >"$repo/$copy"
git -C "$repo" add "$copy"
git -C "$repo" commit -qm 'Child keeps a copy of an article'
run update v0.2.2
assert_rc 0 'a copied article does not stop the update'
assert_eq 'title: The factory' "$(cat "$repo/$copy")" 'the copy stays as the project left it'

new_child delete-kept v0.2.2
deleted_principles
initial=$(git -C "$repo" rev-parse HEAD)
run update v0.2.2 --keep-build-out
assert_rc 0 '--keep-build-out completes the merge past a deleted build-out path'
[ ! -e "$repo/design/principles.md" ] && pass 'the deletion stays' || fail 'the deleted path came back'
assert_eq 'Release fixtures note' "$(cat "$repo/fixtures/project/README.md")" 'other release changes are still taken'
assert_contains "$T_ERR" '--keep-build-out kept the build-out version' 'the report names the kept paths'
assert_contains "$T_ERR" '  design/principles.md' 'the report lists the deleted path'
assert_eq '2' "$(git -C "$repo" log -1 --format=%P | wc -w | tr -d ' ')" 'the result is a merge commit'
assert_eq "$initial" "$(git -C "$repo" rev-parse HEAD^1)" 'first parent is initial HEAD'
assert_eq v0.2.2 "$(jq -r .upstreamTag "$repo/.starter.lock")" 'lock advanced'
assert_eq '' "$(git -C "$repo" status --porcelain)" 'clean worktree after the kept deletion'

# A modify/delete on a path outside the build-out boundary stays a failure, also with --keep-build-out.
new_child delete-core v0.2.1-test.1
git -C "$repo" rm -q docs/starter-note.md
git -C "$repo" commit -qm 'Child deletes a starter-owned path the release changes'
before_head=$(git -C "$repo" rev-parse HEAD)
run update v0.2.1-test.1 --keep-build-out
assert_rc 1 'a deleted starter-owned path stays a failure with --keep-build-out'
assert_contains "$T_ERR" 'merge failed: starter defect or boundary violation' 'reported as a starter defect or boundary violation'
assert_eq "$before_head" "$(git -C "$repo" rev-parse HEAD)" 'the failure is rolled back'

# A lock from before upstreamCommit: the previous starter commit is the merge base, and the update adds the field.
new_child legacy v0.2.2
jq 'del(.upstreamCommit)' "$repo/.starter.lock" >"$T_DIR/lock"
cp "$T_DIR/lock" "$repo/.starter.lock"
git -C "$repo" commit -qam 'Legacy lock without upstreamCommit'
run update v0.2.2
assert_rc 0 "a lock without upstreamCommit is updated"
assert_eq "$(git -C "$repo" rev-parse v0.2.2^{commit})" "$(jq -r .upstreamCommit "$repo/.starter.lock")" "update adds upstreamCommit"
assert_contains "$T_ERR" '  design/principles.md' "three-way works from the merge base"

# Post commands are local stubs; once migration starts, code and partial output must be kept.
mkdir -p "$T_DIR/post-bin"
for command in make yarn; do
	cat >"$T_DIR/post-bin/$command" <<'STUB'
#!/bin/bash
printf '%s %s %s\n' "${0##*/}" "$*" "$PWD" >>"$POST_LOG"
test -f ../.git/starter-update-initial-head || test -f .git/starter-update-initial-head || exit 9
if [ "${0##*/}" = make ]; then git rev-parse HEAD >.git/migration-head; fi
printf '%s [%s] [%s]\n' "${0##*/}" "${DOCKER_ENV_FILE:-}" "${DOCKER_LIST_ROOT:-}" >>"$POST_LOG.stack"
if [ "${0##*/}" = yarn ] && [ -n "${REGEN_REPORT:-}" ]; then printf '%s\n' "$REGEN_REPORT" >../design/tokens.report.md; fi
if [ "${0##*/}" = "$FAIL_POST" ]; then
  # A failing post command may already have changed tracked files.
  if [ "${0##*/}" = make ]; then printf 'Partial post output\n' >>README.md; fi
  exit 7
fi
STUB
	chmod +x "$T_DIR/post-bin/$command"
done
# with_env: the checkout has the .env of a stack; without one the update skips the migration (#2716).
with_env() {
	printf 'APP_NAME=fixtureapp\n' >"$repo/.env"
	git -C "$repo" add -f .env
	git -C "$repo" commit -qm 'Fixture env'
}
post_update() {
	STARTER_UPDATE_SKIP_POST=0 PATH="$T_DIR/post-bin:$PATH" POST_LOG="$T_DIR/post.log" FAIL_POST="$1" \
		REGEN_REPORT="${3:-}" "$repo/bin/starter-update.sh" "${2:-v0.2.1-test.1}" </dev/null
}
assert_migration_failure() {
	local label=$1 merge_head
	merge_head=$(cat "$repo/.git/migration-head")
	assert_eq "$merge_head" "$(git -C "$repo" rev-parse HEAD)" "$label: merge commit kept"
	assert_eq "$initial" "$(git -C "$repo" rev-parse HEAD^1)" "$label: first parent is initial HEAD"
	assert_eq '2' "$(git -C "$repo" log -1 --format=%P | wc -w | tr -d ' ')" "$label: HEAD is a merge"
	assert_contains "$T_ERR" "initial HEAD: $initial" "$label: initial HEAD named"
	assert_contains "$T_ERR" "merge commit $merge_head is kept" "$label: kept merge SHA named"
	assert_contains "$T_ERR" 'database migration ran or may have partly run' "$label: migration risk explained"
	assert_contains "$T_ERR" 'make migrate (bin/db-migrate.sh) takes a backup first (R-94-06)' "$label: backup explained"
	assert_contains "$T_ERR" 'restore that backup with bin/restore.sh, or apply a forward fix' "$label: recovery guidance"
	assert_not_contains "$T_ERR" 'rolled back to initial HEAD' "$label: no rollback reported"
	[ ! -e "$repo/.git/MERGE_HEAD" ] && pass "$label: no unfinished merge" || fail "$label: unfinished merge"
	[ ! -e "$repo/.git/starter-update-initial-head" ] && pass "$label: recovery file removed" || fail "$label: recovery remains"
	[ ! -e "$repo/.git/starter-update-initial-head.lock.tmp" ] && pass "$label: temporary lock removed" || fail "$label: temporary lock remains"
}
for failure in make yarn none; do
	new_child "post-$failure"
	with_env
	if [ "$failure" = none ]; then
		jq '.overrides = [
			{project:"frontend/libs/project/pages/start/start-page.html", core:"frontend/libs/core/pages-default/start/start-page.html", checkedAt:"v0.2.0"},
			{project:"frontend/libs/project/pages/contact/contact-page.html", core:"frontend/libs/core/contexts/contact/public/contact-page/contact-page.html", checkedAt:"v0.2.0"}]' \
			"$repo/.starter.lock" >"$T_DIR/lock"
		cp "$T_DIR/lock" "$repo/.starter.lock"
		git -C "$repo" commit -qam 'Record fixture overrides'
	fi
	initial=$(git -C "$repo" rev-parse HEAD)
	: >"$T_DIR/post.log"
	run post_update "$failure"
	if [ "$failure" = none ]; then
		assert_rc 0 'post commands succeed'
		assert_contains "$T_OUT" 'CHANGED' 'real override option reports the changed template'
		assert_contains "$T_OUT" 'no terminal' 'update with stdin from /dev/null never prompts'
		assert_eq v0.2.0 "$(jq -r '.overrides[0].checkedAt' "$repo/.starter.lock")" 'unreviewed changed template not advanced'
		assert_eq v0.2.1-test.1 "$(jq -r '.overrides[1].checkedAt' "$repo/.starter.lock")" 'unchanged template advanced and amended'
		assert_eq "$initial" "$(jq -r .initialHead "$repo/.starter.lock")" 'real override amendment preserves initial HEAD'
		assert_eq "$(printf 'make migrate %s\nyarn tokens:build %s/frontend' "$repo" "$repo")" \
			"$(cat "$T_DIR/post.log")" 'post commands run in order in correct directories'
	else
		assert_rc 7 "$failure failure propagated"
		assert_migration_failure "$failure failure"
		assert_contains "$T_DIR/post.log" "make migrate $repo" "$failure: migration executed"
		if [ "$failure" = make ]; then
			assert_not_contains "$T_DIR/post.log" 'yarn tokens:build' 'failed migration stops later steps'
			assert_contains "$T_ERR" '  make migrate' 'failed migration lists make migrate'
			assert_contains "$T_ERR" '  bin/content-upgrade.sh --dry-run' 'failed migration lists content-upgrade dry-run'
			assert_contains "$T_ERR" '  (cd frontend && corepack yarn tokens:build)' 'failed migration lists tokens:build'
			assert_contains "$T_ERR" '  bin/starter-check.sh --overrides' 'failed migration lists starter-check --overrides'
			assert_contains "$T_ERR" 'design/tokens.report.md' 'failed migration reminds to regenerate the token report'
		else
			assert_contains "$T_DIR/post.log" "yarn tokens:build $repo/frontend" 'build failure follows successful migration'
		fi
	fi
	if [ "$failure" = make ]; then
		assert_contains "$repo/README.md" 'Partial post output' 'failed migration keeps partial output'
		assert_eq ' M README.md' "$(git -C "$repo" status --porcelain)" 'failed migration preserves tracked changes'
	else
		assert_eq '' "$(git -C "$repo" status --porcelain)" "$failure: clean worktree"
	fi
	[ ! -e "$repo/.git/starter-update-initial-head" ] && pass "$failure: recovery file removed" || fail "$failure: recovery remains"
done

for failure in overrides none; do
	new_child "overrides-$failure" v0.2.6
	with_env
	initial=$(git -C "$repo" rev-parse HEAD)
	: >"$T_DIR/post.log"
	run post_update "$failure" v0.2.6
	if [ "$failure" = overrides ]; then
		assert_rc 8 'overrides failure propagated'
		assert_migration_failure 'overrides failure'
		assert_eq ' M .starter.lock' "$(git -C "$repo" status --porcelain)" 'failed overrides preserve lock changes'
	else
		assert_rc 0 'available overrides option succeeds'
		assert_eq v0.2.6 "$(jq -r '.overrides[0].checkedAt' "$repo/.starter.lock")" 'confirmed override recorded'
		assert_eq "$initial" "$(jq -r .initialHead "$repo/.starter.lock")" 'override amendment preserves initial HEAD'
		assert_eq '' "$(git -C "$repo" status --porcelain)" 'overrides: clean worktree'
	fi
	assert_contains "$T_DIR/post.log" "overrides $repo" 'available overrides option executed'
done

# A worktree without .env belongs to no stack: the migration is skipped, named for later, and never called a risk (#2716).
for failure in yarn none; do
	new_child "noenv-$failure"
	initial=$(git -C "$repo" rev-parse HEAD)
	: >"$T_DIR/post.log"
	run post_update "$failure"
	assert_not_contains "$T_DIR/post.log" 'make' "without .env, $failure: make migrate never starts"
	assert_contains "$T_DIR/post.log" "yarn tokens:build $repo/frontend" "without .env, $failure: the tokens are still built"
	assert_contains "$T_ERR" 'no .env here, so the migration was skipped; no database was touched' "without .env, $failure: the skip is explained"
	assert_contains "$T_ERR" 'in the checkout that has the .env of your stack: make migrate, then bin/content-upgrade.sh --dry-run' \
		"without .env, $failure: the commands for later are named"
	assert_not_contains "$T_ERR" 'the database may have changed' "without .env, $failure: no warning about a changed database"
	assert_not_contains "$T_ERR" 'content upgrade dry run failed' "without .env, $failure: the content upgrade is not tried"
	assert_eq '2' "$(git -C "$repo" log -1 --format=%P | wc -w | tr -d ' ')" "without .env, $failure: the merge stays"
	assert_eq '' "$(git -C "$repo" status --porcelain)" "without .env, $failure: clean worktree"
	[ ! -e "$repo/.git/starter-update-initial-head" ] && pass "without .env, $failure: recovery file removed" || fail "without .env, $failure: recovery remains"
	if [ "$failure" = none ]; then
		assert_rc 0 'an update without .env succeeds'
		assert_eq v0.2.1-test.1 "$(jq -r .upstreamTag "$repo/.starter.lock")" 'an update without .env records the adopted tag'
		assert_not_contains "$T_ERR" 'remaining steps to run by hand' 'nothing failed, so no list of remaining steps'
	else
		assert_rc 7 'without .env a failing token build keeps its exit code'
		assert_contains "$T_ERR" "merge commit $(git -C "$repo" rev-parse HEAD) is kept" 'without .env the kept merge is named'
		assert_contains "$T_ERR" 'no migration ran; no database was touched' 'without .env a failure says that no database was touched'
		for command in 'make migrate' 'bin/content-upgrade.sh --dry-run' '(cd frontend && corepack yarn tokens:build)' 'bin/starter-check.sh --overrides'; do
			assert_contains "$T_ERR" "  $command" "without .env the remaining steps list $command"
		done
	fi
done

# Only the .env of this checkout names its stack (#2716): an exported env file or project root of another checkout reaches
# neither the migration nor the content upgrade, whether this checkout has an .env or not.
mkdir -p "$T_DIR/other-checkout"
printf 'APP_NAME=otherapp\n' >"$T_DIR/other-checkout/.env"
foreign_update() {
	DOCKER_ENV_FILE="$T_DIR/other-checkout/.env" DOCKER_LIST_ROOT="$T_DIR/other-checkout" post_update none v0.2.6
}
for own in without with; do
	new_child "foreign-$own" v0.2.6
	[ "$own" = without ] || with_env
	: >"$T_DIR/post.log"
	: >"$T_DIR/post.log.stack"
	run foreign_update
	assert_rc 0 "foreign env file, $own own .env: the update succeeds"
	assert_contains "$T_ERR" 'the exported DOCKER_ENV_FILE is ignored' "foreign env file, $own own .env: the script says so"
	assert_not_contains "$T_DIR/post.log.stack" 'other-checkout' "foreign env file, $own own .env: no step receives it"
	if [ "$own" = without ]; then
		assert_not_contains "$T_DIR/post.log" 'make' 'foreign env file: without an own .env make migrate never starts'
		assert_not_contains "$T_DIR/post.log" 'content-upgrade' 'foreign env file: without an own .env the content upgrade never starts'
		assert_contains "$T_ERR" 'no .env here, so the migration was skipped; no database was touched' 'foreign env file: the skip is explained'
	else
		assert_contains "$T_DIR/post.log" "make migrate $repo" 'foreign env file: with an own .env the migration runs'
		assert_contains "$T_DIR/post.log" "content-upgrade --dry-run $repo" 'foreign env file: with an own .env the dry run runs'
		assert_contains "$T_DIR/post.log.stack" 'make [] []' 'foreign env file: the migration uses the own .env'
		assert_contains "$T_DIR/post.log.stack" 'content-upgrade [] []' 'foreign env file: the dry run uses the own .env'
	fi
done

# A host without yarn and corepack (#1413): the tokens run in the stack's node container, or the update stops and names
# the remaining commands. The PATH holds symlinks to the tools the script needs, so a yarn on this machine cannot leak in.
NOYARN="$T_DIR/noyarn-bin"
mkdir -p "$NOYARN"
for tool in bash env git jq grep sed tr cat rm mkdir dirname wc cp mv date sort head tail uniq basename readlink ls awk; do
	found=$(command -v "$tool") && ln -sf "$found" "$NOYARN/$tool"
done
cp "$T_DIR/post-bin/make" "$NOYARN/make"
printf '#!/bin/bash\nprintf "docker %%s\\n" "$*" >>"$POST_LOG"\n[ "$1" != ps ] || printf "%%s\\n" "$DOCKER_PS"\n' >"$NOYARN/docker"
chmod +x "$NOYARN/docker"
nohost_update() {
	STARTER_UPDATE_SKIP_POST=0 PATH="$NOYARN" POST_LOG="$T_DIR/post.log" FAIL_POST=none DOCKER_PS="$1" \
		"$repo/bin/starter-update.sh" v0.2.1-test.1 </dev/null
}
new_child 'nohost-container'
with_env
: >"$T_DIR/post.log"
run nohost_update fixtureapp_node
assert_rc 0 'without host yarn the node container runs tokens:build'
assert_contains "$T_DIR/post.log" 'docker exec fixtureapp_node yarn tokens:build' 'tokens:build runs in the container'
assert_contains "$T_ERR" 'running tokens:build in the container fixtureapp_node' 'container fallback is announced'
assert_eq '' "$(git -C "$repo" status --porcelain)" 'container path leaves a clean worktree'

new_child 'nohost-message'
with_env
: >"$T_DIR/post.log"
run nohost_update ''
assert_rc 1 'without yarn and container the update stops'
assert_not_contains "$T_DIR/post.log" 'docker exec' 'no container, no exec'
assert_contains "$T_ERR" 'the merge of v0.2.1-test.1 and make migrate are done' 'message says the merge is done'
assert_contains "$T_ERR" 'bin/starter-check.sh --overrides' 'message names the remaining commands'
assert_contains "$T_ERR" 'design/tokens.report.md' 'missing yarn reminds to regenerate the token report'
assert_not_contains "$T_ERR" '  make migrate' 'missing yarn does not list already-done make migrate'
assert_contains "$T_ERR" 'merge commit' 'merge commit is kept and named'
assert_eq '2' "$(git -C "$repo" log -1 --format=%P | wc -w | tr -d ' ')" 'HEAD stays the merge commit'

new_child 'nohost-noenv'
: >"$T_DIR/post.log"
DOCKER_ENV_FILE="$T_DIR/other-checkout/.env" run nohost_update otherapp_node
assert_not_contains "$T_DIR/post.log" 'docker' 'without .env no container is asked, not even that of an exported env file'
assert_rc 1 'without .env, yarn and container the update stops'
assert_contains "$T_ERR" 'the merge of v0.2.1-test.1 is done, the migration was skipped' 'the message does not claim a migration'
assert_contains "$T_ERR" '  make migrate' 'the skipped migration is among the remaining steps'

# Generated token report changed on both sides passes without --keep-build-out and ends regenerated and committed (#2620).
new_child report-both v0.2.8
printf '# Build-out report\n' >"$repo/design/tokens.report.md"
git -C "$repo" commit -qam 'Child changes token report'
: >"$T_DIR/post.log"
run post_update none v0.2.8 '# Regenerated report'
assert_rc 0 'generated report changed on both sides passes without --keep-build-out'
assert_eq '# Regenerated report' "$(cat "$repo/design/tokens.report.md")" 'report is regenerated'
assert_eq '# Regenerated report' "$(git -C "$repo" show HEAD:design/tokens.report.md)" 'regenerated report is committed'
assert_eq '' "$(git -C "$repo" status --porcelain)" 'worktree is clean after committing regenerated report'
assert_contains "$T_ERR" 'docs/project/api/openapi.json' 'successful update reminds to refresh openapi.json'

# With post steps skipped, a both-changed report still passes and reminds to regenerate it.
new_child report-skip-post v0.2.8
printf '# Build-out report\n' >"$repo/design/tokens.report.md"
git -C "$repo" commit -qam 'Child changes token report'
run update v0.2.8
assert_rc 0 'both-changed report passes with STARTER_UPDATE_SKIP_POST=1'
assert_contains "$T_ERR" 'design/tokens.report.md' 'skip-post message names the report to regenerate'
assert_contains "$T_ERR" 'tokens:build' 'skip-post message names tokens:build'

# Another build-out path changed on both sides still stops, even alongside the generated report.
new_child report-and-principles v0.2.8
printf '# Build-out report\n' >"$repo/design/tokens.report.md"
both_changed
before_head=$(git -C "$repo" rev-parse HEAD)
run update v0.2.8
assert_rc 1 'another build-out path changed on both sides still stops'
assert_contains "$T_ERR" 'both changed these build-out paths' 'both-changed conflict reported'
assert_contains "$T_ERR" 'design/principles.md' 'non-generated conflicting path is named'
assert_eq "$before_head" "$(git -C "$repo" rev-parse HEAD)" 'conflict rolls back to initial HEAD'

# The line of `yarn tokens:build` leads to a note that exists and lists the roles. The check stands here, because no test
# of frontend/ may read a release file (release-cover.test.sh).
section=$(sed -n "s/^const ROLES_NOTE = '(upgrade notes, section \([0-9.]*\), \"Diagram roles\")';\$/\1/p" "$T_ROOT/frontend/tools/tokens/build.mjs")
assert_eq 3.8.1 "$section" 'tokens:build names the section of its note'
awk -v head="[$section]" '/^## / { on = ($2 == head) } on' "$T_ROOT/UPGRADING.md" >"$T_DIR/note"
assert_contains "$T_DIR/note" '### Diagram roles' 'the section has the note'
for role in diagram-line diagram-accent diagram-step on-diagram-step; do
	assert_contains "$T_DIR/note" "\`$role\`" "the note names $role"
done

# The clean-up of git goes on in the background and holds HEAD.lock while the next step of the update needs it (#2727).
new_child background-cleanup v0.2.2
run with_git_cleanup "$repo/bin/starter-update.sh" v0.2.2
assert_rc 0 'an update succeeds where git cleans up after every commit'
if git_cleanup_started; then fail 'the update starts no clean-up in the background'; else pass 'the update starts no clean-up in the background'; fi
assert_eq '' "$(git -C "$repo" config --local --get-regexp '^(gc|maintenance)\.')" 'the update writes no setting for it into the project'
with_git_cleanup git -C "$repo" commit -q --allow-empty -m 'By the caller'
if git_cleanup_started; then pass 'the same commit without the script does start it'; else fail 'the same commit without the script does start it'; fi

# Another git process of the machine holds the lock: the update stops and leaves the project as it was.
new_child head-locked v0.2.2
before_head=$(git -C "$repo" rev-parse HEAD)
before_index=$(git -C "$repo" write-tree)
: >"$repo/.git/HEAD.lock"
run update v0.2.2
rm -f "$repo/.git/HEAD.lock"
[ "$T_RC" -ne 0 ] && pass 'a locked HEAD stops the update' || fail 'a locked HEAD stops the update'
assert_contains "$T_ERR" 'HEAD.lock' 'the lock is named'
assert_eq "$before_head" "$(git -C "$repo" rev-parse HEAD)" 'a locked HEAD: HEAD preserved'
assert_eq "$before_index" "$(git -C "$repo" write-tree)" 'a locked HEAD: index preserved'
assert_eq '' "$(git -C "$repo" status --porcelain)" 'a locked HEAD: clean worktree'
[ ! -e "$repo/.git/MERGE_HEAD" ] && pass 'a locked HEAD: no unfinished merge' || fail 'a locked HEAD: no unfinished merge'

finish
