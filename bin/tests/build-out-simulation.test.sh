#!/bin/bash
# Build-out simulation guard (#1037): builds a throwaway build-out from the current tree (starter-init.sh, no network, no
# push) and proves what a customer project must be able to rely on:
#   1. the starter guard (starter-check.sh) passes in the fresh build-out;
#   2. no starter identity stays active (stack names, port blocks, APP_NAME, Gitea owner, backup prefix);
#   3. deploy and release fail closed: no variables, or a foreign repository with the starter's stack, refuse before any
#      SSH, Docker or curl call;
#   4. the critical tooling self-tests still pass inside the build-out tree;
#   5. a module of the build-out (R-42-13, the example of bin/build-out-conformance/module-services/) touches no starter path
#      and keeps its bytes when the build-out adopts the next release, also where that release adds a file beside it.
# The suite is selected by the text of the files it reads (bin/tests/ci-scope.test.sh tier rule): bin/starter-init.sh,
# bin/starter-check.sh, bin/project-env.sh, bin/deploy.sh, bin/lib/deploy-target.sh, .env.dist, .gitea/workflows/cd.yml,
# .gitea/workflows/release.yml and bin/build-out-conformance/module-services/. A change to one of them runs it on the PR.
# Known starter leaks are listed in LEAKS with their issue number; a leak that is fixed makes the test ask to drop the entry.
set -u
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
. "$(dirname "$0")/../lib/build-out-tree.sh"

# The critical tier below runs this file again inside the build-out; that nested run stops here.
if [ "${BUILD_OUT_SIMULATION_NESTED:-}" = 1 ]; then
	echo "SKIP build-out-simulation: nested run inside the simulated build-out"
	exit 0
fi

# A build-out simulates itself from the starter tree; an initialised build-out (.starter.lock) no longer is that tree (#1122).
if [ -f "$T_ROOT/.starter.lock" ]; then
	echo "SKIP build-out-simulation: starter-only suite, this tree is a build-out (.starter.lock exists)"
	exit 0
fi
[ "${BUILD_OUT_SIMULATION_GUARD_ONLY:-}" = 1 ] && exit 0

SIM="$T_DIR/sim"
UP="$SIM/upstream"
OUT="$SIM/acme-shop"
mkdir -p "$UP" "$SIM/stubs"
# No user, system or hook configuration of the machine reaches the temporary repositories.
build_out_gitconfig "$SIM/gitconfig"
export GIT_CONFIG_GLOBAL="$SIM/gitconfig" GIT_CONFIG_NOSYSTEM=1
# A background `git gc --auto` of one step held a ref lock that the fetch of the next step needed (#2562).
assert_eq "0 false" "$(git config --get gc.auto) $(git config --get maintenance.auto)" "no git command of the simulation starts maintenance in the background"

# Stubs for everything that would leave the machine; each call is recorded and fails.
for tool in ssh scp rsync docker curl wget; do
	printf '#!/bin/bash\necho "%s $*" >>"%s/calls"\nexit 99\n' "$tool" "$SIM" >"$SIM/stubs/$tool"
	chmod +x "$SIM/stubs/$tool"
done
: >"$SIM/calls"
PATH="$SIM/stubs:$PATH"
export PATH

echo "# the current tree becomes a local starter release"
build_out_upstream "$T_ROOT" "$UP" "$SIM"
assert_file "$UP/bin/starter-init.sh" "the starter tree has the init script"

echo "# bin/starter-init.sh creates the build-out"
run "$UP/bin/starter-init.sh" acme-shop git@git.example.invalid:acme-org/acme-shop.git --upstream "$UP" --tag v9.9.9 --dir "$OUT" --number 07
assert_rc 0 "init succeeds without network"
assert_file "$OUT/.starter.lock" "the build-out has its starter lock"
assert_eq "origin" "$(git -C "$OUT" remote | head -n 1)" "origin is the customer repository"
assert_eq "git@git.example.invalid:acme-org/acme-shop.git" "$(git -C "$OUT" remote get-url origin)" "origin url is the customer's"
# A build-out's CI has no starter tag, no upstream remote and no credential (#1090): the lock's commit is enough.
git -C "$OUT" tag -d v9.9.9 >/dev/null
git -C "$OUT" remote remove upstream
assert_contains "$OUT/.starter.lock" '"upstreamCommit"' "the lock records the adopted starter commit"
run env STARTER_UPSTREAM_URL='' "$OUT/bin/starter-check.sh"
assert_rc 0 "the starter guard passes in the fresh build-out without tag, upstream remote or STARTER_UPSTREAM_URL"
assert_contains "$T_OUT" "starter-check" "the guard ran (not skipped as a non-build-out)"
if grep -q skipped "$T_OUT"; then fail "the guard did not skip" "$(cat "$T_OUT")"; else pass "the guard did not skip"; fi
run env BASIC_ROOT="$OUT" "$OUT/bin/check/tree-shape.sh"
assert_rc 0 "the top-level guard passes in the fresh build-out (.starter.lock is permitted, #1895)"
assert_contains "$T_OUT" "tree-shape: ok" "the top-level guard compared the entries instead of skipping"

echo "# a module of the build-out lives in build-out paths only"
cp -R "$T_ROOT/bin/build-out-conformance/module-services/." "$OUT/"
git -C "$OUT" add -A
git -C "$OUT" commit -qm 'feat: the module Services'
run env STARTER_UPSTREAM_URL='' "$OUT/bin/starter-check.sh"
assert_rc 0 "the starter guard passes with a project module (R-42-13)"
run git -C "$OUT" show --name-only --format= HEAD
assert_contains "$T_OUT" "backend/src/Project/Services/ServicesController.php" "the commit under the guard carries the module"

echo "# the next starter release leaves the module as it is"
MODULE="$T_ROOT/bin/build-out-conformance/module-services"
# Like the release that brought project modules, the next one changes a starter file and adds a file to a build-out path.
printf '\nA later release.\n' >>"$UP/UPGRADING.md"
printf '// A later release.\n' >"$UP/frontend/libs/project/admin/later.ts"
git -C "$UP" add -A
git -C "$UP" commit -qm 'A later release'
git -C "$UP" tag v9.9.10
before=$(git -C "$OUT" symbolic-ref --short HEAD)
git -C "$OUT" remote add upstream "$UP"
git -C "$OUT" checkout -qb starter/update-v9.9.10
run env STARTER_UPDATE_SKIP_POST=1 "$OUT/bin/starter-update.sh" v9.9.10
assert_rc 0 "the build-out with a module adopts the next release"
assert_contains "$OUT/UPGRADING.md" "A later release." "the starter change of the release arrived"
assert_file "$OUT/frontend/libs/project/admin/later.ts" "a file the release adds to a build-out path is taken although the build-out owns the path"
assert_contains "$T_ERR" "  frontend/libs/project/admin/later.ts" "the update reports that file for review"
changed=$(cd "$MODULE" && find . -type f | while IFS= read -r file; do cmp -s "$file" "$OUT/$file" || printf '%s\n' "$file"; done)
assert_eq "" "$changed" "every file of the module has its bytes after the update: manifest entry, grants, code, pages and texts"
run env STARTER_UPSTREAM_URL='' "$OUT/bin/starter-check.sh"
assert_rc 0 "the starter guard passes after the update"
# The rest of the simulation looks at the build-out as its pipeline sees it: no update branch, no upstream, no starter tag.
git -C "$OUT" checkout -q "$before"
git -C "$OUT" remote remove upstream
git -C "$OUT" tag -d v9.9.9 v9.9.10 >/dev/null

echo "# no starter identity is active in the build-out"
ENV="$OUT/.env"
assert_file "$ENV" "the derived local environment exists"
active() { grep -E "^$1=" "$ENV" | tail -n 1 | sed -e "s/^$1=//" -e 's/^"//' -e 's/"$//'; }
assert_eq "acme-shop" "$(active APP_NAME)" "APP_NAME is the project, not basic"
assert_eq "acme-shop" "$(active IMAGE_REPOSITORY)" "IMAGE_REPOSITORY is the project"
assert_eq "acme-org" "$(active GITEA_OWNER)" "GITEA_OWNER follows the customer repository, not bassix"
assert_eq "acme-shop" "$(active GITEA_REPO)" "GITEA_REPO follows the customer repository"
if grep -E '^[A-Z_]+=' "$ENV" | grep -E '(^|[^0-9])(10|20)2[0-9]{2}([^0-9]|$)' >/dev/null; then
	fail "no 102xx/202xx port (starter dev/stage blocks) in .env" "$(grep -E '^[A-Z_]+=' "$ENV" | grep -E '(^|[^0-9])(10|20)2[0-9]{2}([^0-9]|$)' | head -n 3 | tr '\n' ' ')"
else pass "no 102xx/202xx port (starter dev/stage blocks) in .env"; fi
if grep -E '^[A-Z_]+=' "$ENV" | grep -E 'basic-dev|basic-stage|basic-backup-|172\.30\.25[01]\.' >/dev/null; then
	fail "no starter stack, backup prefix or EDGE subnet in .env" "$(grep -E 'basic-dev|basic-stage|basic-backup-|172\.30\.25[01]\.' "$ENV" | head -n 3 | tr '\n' ' ')"
else pass "no starter stack, backup prefix or EDGE subnet in .env"; fi
assert_eq "7" "$(( 10#$(active NGINX_PORT | cut -c2-3) ))" "the port block is the project's (107xx)"

# Executable configuration of the build-out: scripts, Compose files, workflows, Makefile. Documents, plan and tests name the
# starter on purpose. Allowlist: file -> reason (a path alone is allowed; new leaks must be listed with an issue).
LEAKS='bin/deploy.sh:comment naming the refused starter stacks (#1033)
bin/deploy-host.sh:comment naming the refused starter stack (#1033)
bin/lib/deploy-target.sh:the reserved starter names the guard refuses (#1033)
bin/backup.sh:the legacy starter backup prefix that a renamed stack counts and leaves alone (#1049)
bin/starter-init.sh:default upstream of the starter itself
docker/ci/Dockerfile:image source label of the starter CI image'
hits=$(cd "$OUT" && git ls-files -- bin .gitea docker Makefile 'docker-compose*.yml' ':!bin/tests' ':!bin/__pycache__' |
	xargs grep -nE 'basic-dev|basic-stage|basic-backup-|bassix/basic([^-]|$)|APP_NAME(:-|=)basic([^-_a-z]|$)|GITEA_OWNER(:-|=)"?bassix' 2>/dev/null || true)
unlisted=''
while IFS= read -r line; do
	[ -n "$line" ] || continue
	file=${line%%:*}
	printf '%s\n' "$LEAKS" | grep -q "^$file:" || unlisted="$unlisted$line"$'\n'
done <<EOF2
$hits
EOF2
if [ -z "$unlisted" ]; then pass "no starter identity in scripts, Compose files or workflows outside the allowlist"
else fail "no starter identity in scripts, Compose files or workflows outside the allowlist" "$(printf '%s' "$unlisted" | head -n 5)"; fi
# A listed file that no longer matches is stale: drop it from LEAKS.
printf '%s\n' "$LEAKS" | cut -d: -f1 | while IFS= read -r file; do
	printf '%s\n' "$hits" | grep -q "^$file:" || echo "STALE:$file"
done >"$SIM/stale"
if [ -s "$SIM/stale" ]; then fail "the allowlist has no stale entry" "$(tr '\n' ' ' <"$SIM/stale")"; else pass "the allowlist has no stale entry"; fi

echo "# workflows fail closed"
for wf in cd:DEV release:STAGE production:PROD; do
	file="$OUT/.gitea/workflows/${wf%%:*}.yml" env=${wf##*:}
	assert_contains "$file" "vars.DEPLOY_ENABLED_$env == 'true'" "${wf%%:*}.yml: the deploy job needs DEPLOY_ENABLED_$env=true"
	assert_contains "$file" "vars.DEPLOY_ENABLED_$env != 'true'" "${wf%%:*}.yml: a disabled repository gets the notice job"
	if grep -E 'DEPLOY_(STACK|NGINX_PORT|CADDY_PORT)_[A-Z]+: *[^$ ]' "$file" >/dev/null; then fail "${wf%%:*}.yml: no hard-coded target" "$(grep -E 'DEPLOY_(STACK|NGINX_PORT|CADDY_PORT)_[A-Z]+: *[^$ ]' "$file" | head -n 2)"
	else pass "${wf%%:*}.yml: no hard-coded stack or port"; fi
done

echo "# deploy entry points refuse without project configuration"
DEPLOY="$OUT/bin/deploy.sh"
sha=$(git -C "$OUT" rev-parse HEAD)
git -C "$OUT" tag v9.9.9-sim 2>/dev/null || true
release_env() { # the Release workflow context stage insists on, so the refusal below is the fail-closed rule
	GITHUB_ACTIONS=true GITHUB_WORKFLOW=Release GITHUB_REF=refs/tags/v9.9.9 "$@"
}
clean_env=(env -u GITHUB_REPOSITORY -u DEPLOY_ENABLED_DEV -u DEPLOY_ENABLED_STAGE -u DEPLOY_STACK_DEV -u DEPLOY_STACK_STAGE
	-u DEPLOY_NGINX_PORT_DEV -u DEPLOY_CADDY_PORT_DEV -u DEPLOY_NGINX_PORT_STAGE -u DEPLOY_CADDY_PORT_STAGE -u DEPLOY_REPOSITORY_URL)
run "${clean_env[@]}" "$DEPLOY" dev "$sha"
assert_rc 2 "dev without repository variables is refused"
assert_contains "$T_ERR" "not enabled for this repository" "dev: the refusal names the missing enable switch"
run release_env "${clean_env[@]}" "$DEPLOY" stage "$sha"
assert_rc 2 "stage without repository variables is refused"
assert_contains "$T_ERR" "not enabled for this repository" "stage: the refusal names the missing enable switch"

# A foreign repository that copied the starter's values (enabled, host data, basic-dev/basic-stage, starter ports).
foreign() { # <env> <stack> <nginx> <caddy>
	local up
	up=$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]')
	env GITHUB_REPOSITORY=example-org/acme-shop "DEPLOY_ENABLED_$up=true" "DEPLOY_STACK_$up=$2" "DEPLOY_NGINX_PORT_$up=$3" "DEPLOY_CADDY_PORT_$up=$4" \
		DEPLOY_BASSLAB_HOST=deploy.invalid DEPLOY_BASSLAB_PORT=22 DEPLOY_BASSLAB_USER=test "DEPLOY_BASSLAB_PATH_$up=/srv/$2" \
		"DEPLOY_BASSLAB_URL_$up=https://deploy.invalid:$4" DEPLOY_BASSLAB_KEEP=2 DEPLOY_SSH_USE_AGENT=1 "${@:5}"
}
: >"$SIM/calls"
run foreign dev basic-dev 10200 10210 "$DEPLOY" dev "$sha"
assert_rc 2 "dev with the starter stack basic-dev in a foreign repository is refused"
assert_contains "$T_ERR" "refusing the starter stack basic-dev" "dev: the refusal names the starter stack"
run foreign dev acme-shop-dev 10200 10210 "$DEPLOY" dev "$sha"
assert_rc 2 "dev with the starter ports in a foreign repository is refused"
assert_contains "$T_ERR" "belongs to the starter's dev/stage blocks" "dev: the refusal names the starter port block"
run release_env foreign stage basic-stage 20200 20210 "$DEPLOY" stage "$sha"
assert_rc 2 "stage with the starter stack basic-stage in a foreign repository is refused"
assert_contains "$T_ERR" "refusing the starter stack basic-stage" "stage: the refusal names the starter stack"
run foreign dev basic-stage 10300 10310 "$DEPLOY" dev "$sha"
assert_rc 2 "dev cannot take the stage stack name"
assert_eq "" "$(cat "$SIM/calls")" "no ssh, scp, rsync, docker or curl call happened before the refusals"
# A project target of its own passes the guard (the run then stops at the first host-side check, still with no host call).
run foreign dev acme-shop-dev 10750 10760 "$DEPLOY" dev "$sha" --dry-run
assert_rc 0 "a project's own target passes the guard (dry run)"
assert_eq "" "$(cat "$SIM/calls")" "the dry run contacted nothing"

echo "# the starter's boundary and workflow self-tests stay green in the build-out tree"
# A fast subset: the suites that read the build-out's own files. The full tooling tier runs in the starter's CI; the nested
# marker makes this file skip itself, and suites that need the starter's own history are not listed (explicit selection).
for suite in starter-check release-workflow customer-names; do
	[ -f "$OUT/bin/tests/$suite.test.sh" ] || { fail "suite $suite exists in the build-out"; continue; }
	if (cd "$OUT" && env BUILD_OUT_SIMULATION_NESTED=1 STARTER_UPSTREAM_URL='' bash "bin/tests/$suite.test.sh" >"$SIM/suite-$suite.log" 2>&1 </dev/null); then
		pass "suite $suite passes in the build-out"
	else
		fail "suite $suite passes in the build-out" "$(grep -m3 'FAIL' "$SIM/suite-$suite.log" | tr '\n' ' ')"
	fi
done
assert_eq "" "$(cat "$SIM/calls")" "no network tool was called by the build-out suites at all"
finish
