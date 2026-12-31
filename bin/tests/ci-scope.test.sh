#!/bin/bash
# Test of .gitea/scripts/ci-scope.sh (#1056): the change-based job selection of the pull request pipeline.
# Real local repositories (an origin with `develop` and a clone with a feature branch) stand in for the checkout of a job.
. "$(dirname "$0")/lib.sh"
SCRIPT="$T_ROOT/.gitea/scripts/ci-scope.sh"
# A full CI run must still test the ordinary PR selection.
unset CI_SCOPE_FULL

# Every call owns its pipeline inputs; the label cases explicitly set CI_SCOPE_FULL after the reset above.
scope_run() {
	env -u GITHUB_BASE_REF -u GITHUB_EVENT_NAME -u CI_HEAD_SHA -u CI_PR_NUMBER \
		-u GITHUB_TOKEN -u GITHUB_REPOSITORY -u GITHUB_API_URL -u GITHUB_SERVER_URL \
		-u FETCH_BASE_DEPTH -u FETCH_BASE_ROUNDS CI_SCOPE_API=false CI_SCOPE_FULL="${CI_SCOPE_FULL:-false}" \
		CI_SCOPE_EVENT='' CI_SCOPE_BASE='' GITHUB_OUTPUT='' "$@"
}

g() {
	git -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null -c commit.gpgsign=false -C "$WORK" "$@"
}
ORIGIN="$T_DIR/origin.git"
WORK="$T_DIR/work"
git -c init.templateDir= init -q --bare -b develop "$ORIGIN"
git -c init.templateDir= clone -q "$ORIGIN" "$WORK" 2>/dev/null
mkdir -p "$WORK/bin/tests" "$WORK/bin/lib" "$WORK/docs" "$WORK/backend/src" "$WORK/frontend/src"
printf '# a\nbin/alpha.sh\n' >"$WORK/bin/tests/alpha.test.sh"
printf '# b\n$T_ROOT/docs/ci.md\n' >"$WORK/bin/tests/beta.test.sh"
printf '# c\nunrelated\n' >"$WORK/bin/tests/gamma.test.sh"
printf '# d\nbin/lib/shared.sh\n' >"$WORK/bin/tests/delta.test.sh"
printf '# guard\n' >"$WORK/bin/tests/no-binaries.test.sh"
printf '# guard\n' >"$WORK/bin/tests/fixtures-size.test.sh"
printf '# critical\n# the suites that always run\nno-binaries\nfixtures-size\nkeeper\n' >"$WORK/bin/tests/critical.txt"
printf '# k\nkeeper\n' >"$WORK/bin/tests/keeper.test.sh"
printf '# u\nbin/user.sh\n' >"$WORK/bin/tests/user.test.sh"
printf '# o\nbin/outer.sh\n' >"$WORK/bin/tests/outer.test.sh"
printf '#!/bin/bash\n' >"$WORK/bin/alpha.sh"
printf '#!/bin/bash\n. "$(dirname "$0")/lib/shared.sh"\n' >"$WORK/bin/user.sh"
printf '#!/bin/bash\n. "$(dirname "$0")/lib/inner.sh"\n' >"$WORK/bin/outer.sh"
printf '. "$(dirname "$0")/shared.sh"\n' >"$WORK/bin/lib/inner.sh"
printf 'x=1\n' >"$WORK/bin/lib/shared.sh"
mkdir -p "$WORK/bin/check" "$WORK/.gitea/workflows"
printf '#!/bin/bash\n' >"$WORK/bin/check/thing.sh"
printf 'name: ci\n' >"$WORK/.gitea/workflows/ci.yml"
printf 'x\n' >"$WORK/README.md"
g add -A
g commit -qm base
g push -q origin HEAD:develop 2>/dev/null
g fetch -q origin

# The workflow environment (GITHUB_EVENT_NAME, GITHUB_BASE_REF) must not leak into the cases; they pass CI_SCOPE_* explicitly.
# scope <area> <event> <base> <file…>: the feature branch changes the files (appending a line), then the script decides.
scope() {
	local area=$1 event=$2 base=$3 f
	shift 3
	g checkout -q -B feat origin/develop 2>/dev/null
	for f in "$@"; do
		mkdir -p "$WORK/$(dirname "$f")"
		printf 'change\n' >>"$WORK/$f"
	done
	g add -A
	g commit -qm change --allow-empty
	: >"$T_DIR/output"
	(cd "$WORK" && scope_run GITHUB_OUTPUT="$T_DIR/output" CI_SCOPE_EVENT=$event CI_SCOPE_BASE=$base "$SCRIPT" "$area") >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
}
run_of() { sed -n 's/^run=//p' "$T_DIR/output"; }
tests_of() { sed -n 's/^tests=//p' "$T_DIR/output"; }

echo "# one area at a time on a PR to develop"
customers_of() { sed -n 's/^customers=//p' "$T_DIR/output"; }
for path in backend/src/Core/Customers/Handler.php backend/src/Core/CustomerAccount/Module/ModuleDefinition.php \
	frontend/libs/core/contexts/customers/admin/list.html frontend/libs/core/contexts/customers/public/profile.ts \
	frontend/libs/core/templates/public-shell/account-menu/menu.html frontend/e2e/native/customer-visitor.spec.ts; do
	scope conformance pull_request develop "$path"
	assert_eq true "$(run_of)" "$path selects the shared setup"
	assert_eq true "$(customers_of)" "$path selects the customer area"
done
for path in frontend/libs/core/contexts/accounts/admin/page.ts backend/src/Core/CustomersOther/Foo.php docs/new.md .gitea/workflows/ci.yml; do
	scope conformance pull_request develop "$path"
	assert_eq false "$(customers_of)" "$path alone leaves the customer area untouched"
done
for event in schedule workflow_dispatch pull_request; do
	CI_SCOPE_FULL=true scope conformance "$event" develop docs/new.md
	assert_eq true "$(customers_of)" "$event complete run includes customers"
done

scope backend pull_request develop backend/src/Foo.php
assert_rc 0 "script exits 0"
assert_eq true "$(run_of)" "backend change: backend runs"
scope frontend pull_request develop backend/src/Foo.php
assert_eq false "$(run_of)" "backend change: frontend is skipped"
scope frontend pull_request develop backend/templates/core/mail/base.html.twig
assert_eq true "$(run_of)" "Twig template change: frontend runs its existing formatter check"
scope backend pull_request develop backend/templates/core/mail/base.txt.twig
assert_eq true "$(run_of)" "plaintext Twig change: backend runs syntax and rendering checks"
scope deps pull_request develop backend/src/Foo.php
assert_eq false "$(run_of)" "backend change: licences and audit are skipped"
scope docs pull_request develop backend/src/Foo.php
assert_eq false "$(run_of)" "backend change: docs is skipped"
scope frontend pull_request develop frontend/src/app.ts
assert_eq true "$(run_of)" "frontend change: frontend runs"
scope backend pull_request develop frontend/src/app.ts
assert_eq false "$(run_of)" "frontend change: backend is skipped"
scope e2e pull_request develop frontend/src/app.ts
assert_eq true "$(run_of)" "frontend change: the E2E smoke runs"
scope e2e pull_request develop backend/src/Foo.php
assert_eq true "$(run_of)" "backend change: the E2E smoke runs"
scope e2e pull_request develop docs/new.md
assert_eq false "$(run_of)" "docs change: the E2E smoke is skipped"
scope frontend pull_request develop design/tokens.json
assert_eq true "$(run_of)" "design change: frontend runs"
scope visual pull_request develop frontend/libs/core/components/index.ts
assert_eq true "$(run_of)" "components change: Visual runs (#1260)"
scope visual pull_request develop frontend/libs/core/pages-default/styleguide/styleguide-data.ts
assert_eq true "$(run_of)" "style guide change: Visual runs"
scope visual pull_request develop design/tokens.json
assert_eq true "$(run_of)" "token change: Visual runs"
scope visual pull_request develop frontend/e2e/visual/components.spec.ts
assert_eq true "$(run_of)" "visual spec change: Visual runs"
scope visual pull_request develop frontend/e2e/helpers/browser.ts
assert_eq true "$(run_of)" "a helper the visual specs share: Visual runs"
scope visual pull_request develop frontend/libs/core/templates/public-shell/operator-block/operator-block.scss
assert_eq true "$(run_of)" "template-only change: Visual runs"
scope visual pull_request develop frontend/yarn.lock
assert_eq true "$(run_of)" "lockfile-only change: Visual runs"
scope visual pull_request develop frontend/libs/core/i18n/en/core.json
assert_eq true "$(run_of)" "i18n-only change: Visual runs"
scope visual pull_request develop frontend/apps/admin/src/app.ts
assert_eq false "$(run_of)" "admin app change: Visual is skipped"
scope visual pull_request develop frontend/src/app.ts
assert_eq false "$(run_of)" "other frontend change: Visual is skipped"
scope visual pull_request develop backend/src/Foo.php
assert_eq false "$(run_of)" "backend change: Visual is skipped"
scope visual pull_request main backend/src/Foo.php
assert_eq true "$(run_of)" "PR to main: Visual runs"
echo "# what a build-out is made from and builds (#2317, job Build-out · Profile)"
for path in .starter.json .gitattributes bin/build-out-conformance.sh bin/build-out-conformance/contact.sh bin/starter-init.sh bin/starter-seeds/blocks.ts bin/lib/build-out-tree.sh \
	bin/module-new.sh bin/module-template/modules.yaml bin/module-template/openinghours/settings/settings.ts \
	design/tokens.default.json frontend/tools/brand/build.mjs frontend/tools/tokens/build.mjs frontend/tools/module-homes.mjs \
	frontend/apps/public/public/assets/brand/mail/logo.png frontend/assets/fonts/jost/OFL.txt frontend/libs/project/site.ts \
	backend/config/project/services.yaml backend/src/Project/Content/DemoBlock.php fixtures/project/README.md fixtures/demo/web-agency/media/start.jpg \
	frontend/libs/core/pages-default/start/start-page.ts docs/api/openapi.json frontend/biome.json \
	frontend/yarn.lock .gitea/workflows/ci.yml; do
	scope conformance pull_request develop "$path"
	assert_eq true "$(run_of)" "$path: the build-out profile runs"
done
for path in backend/src/Core/Mail/Foo.php frontend/libs/core/components/index.ts frontend/tools/e2e-groups.mjs docs/new.md bin/mail-check.sh; do
	scope conformance pull_request develop "$path"
	assert_eq false "$(run_of)" "$path: the build-out profile is skipped"
done
# Every file that `yarn tokens:build` imports is an input. The walk stops at the generated module homes: they lead into the modules, and
# Frontend · Quality builds them in the starter's own tree.
cat >"$T_DIR/imports.mjs" <<'NODE'
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
const root = process.argv[2];
const isFile = path => existsSync(path) && statSync(path).isFile();
const script = JSON.parse(readFileSync(`${root}/frontend/package.json`, 'utf8')).scripts['tokens:build'];
const queue = script.match(/tools\/\S+\.mjs/g).map(tool => resolve(root, 'frontend', tool));
const seen = new Set();
for (const file of queue) {
  if (seen.has(file) || file.endsWith('.generated.ts')) continue;
  seen.add(file);
  for (const [, path] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s(?:[^;']*?\sfrom\s)?'(\.[^']+)'/gm)) {
    const target = resolve(dirname(file), path);
    queue.push([target, `${target}.ts`, `${target}/index.ts`].find(isFile) ?? target);
  }
}
console.log([...seen].map(file => relative(root, file)).sort().join('\n'));
NODE
run node "$T_DIR/imports.mjs" "$T_ROOT"
assert_rc 0 "the imports of tokens:build can be followed"
[ "$(grep -c . "$T_OUT")" -ge 25 ] && pass "the walk finds the tools and what they import" || fail "the walk finds the tools and what they import" "$(cat "$T_OUT")"
inputs=$(sed -n '/^	# conformance (#2317)/,/^	esac/p' "$T_ROOT/.gitea/scripts/ci-scope.sh")
missing=''
while read -r f; do
	conf=0
	eval "$inputs"
	[ "$conf" = 1 ] || missing="$missing $f"
done <"$T_OUT"
assert_eq '' "$missing" "every file that tokens:build imports selects the build-out profile"
# Every tracked file that the scripts of the profile name is an input too: what they copy, search, change or run. The paths are read out
# of the scripts, so a script that takes another file of Core turns this red until the scope has it.
cat >"$T_DIR/named.mjs" <<'NODE'
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
const [root, scripts] = process.argv.slice(2);
const tracked = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 2 ** 28 }).split('\0').filter(Boolean);
const shell = (dir, start) => readdirSync(`${scripts}/${dir}`).filter(name => name.startsWith(start) && name.endsWith('.sh')).map(name => `${dir}/${name}`);
const queue = ['bin/starter-init.sh', 'bin/build-out-conformance.sh', ...shell('bin/lib', 'build-out-'), ...shell('bin/build-out-conformance', '')];
const PROFILE_ENDS = 'if [ "$only" = profile ]; then\n\tsummary';
const read = script => {
  let text = readFileSync(`${scripts}/${script}`, 'utf8');
  if (script === 'bin/build-out-conformance.sh') {
    if (!text.includes(PROFILE_ENDS)) throw new Error(`${script}: the end of the step profile is not where this test looks for it`);
    text = text.slice(0, text.indexOf(PROFILE_ENDS));
  }
  return text
    .replace(/^\s*#.*$/gm, '')
    .replace(/["']*\$\(dirname "\$0"\)["']*\//g, ' bin/')
    .replace(/["']*\$\{?(?:ROOT|BASIC_ROOT|root|source_root|dir|OUT|WORK\/upstream)\}?["']*\//g, ' ')
    .replace(/["']*\$\{?CONF\}?["']*\//g, ' bin/build-out-conformance/')
    .replace(/\$\{?\w+\}?["']*\/[\w.*/-]*/g, ' '); // below any other variable: no path of the repository
};
const escape = text => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const filesOf = path => {
  const pattern = new RegExp(`^${escape(path.replace(/\/+$/, '')).replaceAll('*', '[^/]*')}(?:/|$)`);
  return tracked.filter(file => pattern.test(file));
};
const named = new Map();
for (const script of queue) {
  const text = read(script);
  const found = tracked.filter(file => !file.includes('/') && new RegExp(`(?<![\\w./-])${escape(file)}(?![\\w/-]|\\.\\w)`).test(text));
  for (const [word] of text.matchAll(/[\w.][\w.*-]*(?:\/[\w.*-]+)+/g)) {
    // the scripts also run commands in frontend/ and backend/
    found.push(...(['', 'frontend/', 'backend/'].map(prefix => filesOf(prefix + word)).find(files => files.length) ?? []));
  }
  for (const file of found) {
    if (!named.has(file)) named.set(file, script);
    if (/^bin\/[\w-]+\.sh$/.test(file) && !queue.includes(file) && process.env.NAMED_IN_A_TEXT?.split(' ').includes(file) !== true) queue.push(file);
  }
}
console.log([...named].map(([file, script]) => `${file}\t${script}`).sort().join('\n'));
NODE
always_inputs=$(sed -n '/^	count=\$((count + 1))$/,/^	esac$/p' "$T_ROOT/.gitea/scripts/ci-scope.sh")
# in a message for the operator only; .starter.lock is written by starter-init.sh and tracked in a build-out
in_a_text='bin/starter-update.sh bin/starter-check.sh docs/operations.md docs/go-live.md .starter.lock'
unscoped() { # unscoped <root of the scripts>: the named files that do not select the profile, with the script that names them
	local f by conf always count=0
	run env NAMED_IN_A_TEXT="$in_a_text" node "$T_DIR/named.mjs" "$T_ROOT" "$1"
	while IFS=$(printf '\t') read -r f by; do
		case " $in_a_text " in *" $f "*) continue ;; esac
		# the conformance writes tests into this directory of a build-out, where they are tracked; the starter has no such directory
		case "$f" in backend/tests/Project/Conformance/*) continue ;; esac
		conf=0 always=0
		eval "$always_inputs"
		eval "$inputs"
		[ "$conf$always" != 00 ] || echo "$f ($by)"
	done <"$T_OUT"
}
unscoped "$T_ROOT" >"$T_DIR/unscoped"
assert_rc 0 "the paths of the profile scripts can be read"
for path in bin/project-env.sh design/tokens.default.json frontend/assets/fonts/jost/OFL.txt frontend/libs/project/site.ts README.md; do
	cut -f1 "$T_OUT" | grep -Fxq "$path" && pass "the scan finds $path" || fail "the scan finds $path"
done
assert_eq '' "$(cat "$T_DIR/unscoped")" "every file that the profile scripts copy, search, change or run selects the build-out profile"
# the scan notices a new path, in a script of the profile and in a helper, and nothing after the step profile
mkdir -p "$T_DIR/scripts"
cp -R "$T_ROOT/bin" "$T_DIR/scripts/"
printf 'cp "$BASIC_ROOT/frontend/libs/core/components/alert/alert.ts" x\ngrep -q anchor backend/src/Kernel.php\n' >>"$T_DIR/scripts/bin/starter-init.sh"
printf 'cp "$source_root"/docs/api/README.md x\n' >>"$T_DIR/scripts/bin/lib/build-out-pages.sh"
printf 'cp docs/ci.md x\n' >>"$T_DIR/scripts/bin/build-out-conformance.sh"
unscoped "$T_DIR/scripts" >"$T_DIR/unscoped"
want='backend/src/Kernel.php (bin/starter-init.sh)
docs/api/README.md (bin/lib/build-out-pages.sh)
frontend/libs/core/components/alert/alert.ts (bin/starter-init.sh)'
assert_eq "$want" "$(cat "$T_DIR/unscoped")" "a script that names another file of the starter is reported"
scope conformance schedule develop docs/new.md
assert_eq true "$(run_of)" "nightly: the conformance runs whatever changed"
scope docs pull_request develop docs/new.md
assert_eq true "$(run_of)" "docs change: docs runs"
scope backend pull_request develop docs/new.md
assert_eq false "$(run_of)" "docs change: backend is skipped"
scope frontend pull_request develop docs/new.md
assert_eq false "$(run_of)" "docs change: frontend is skipped"
scope frontend pull_request develop docs/handbook/project/de/example.md
assert_eq true "$(run_of)" "handbook chapter alone: frontend-test-tools runs"
scope backend pull_request develop docs/api/openapi.json
assert_eq true "$(run_of)" "API contract: backend runs"
scope frontend pull_request develop docs/api/openapi.json
assert_eq true "$(run_of)" "API contract: frontend runs"
scope backend pull_request develop fixtures/demo/set.json
assert_eq true "$(run_of)" "demo data: backend runs"
echo "# files outside backend/ that backend tests read (#2317, backend-test-sources.sh)"
for path in content/legal/de/privacy.md design/tokens.email.json frontend/libs/core/i18n/nl/admin.json frontend/libs/core/i18n/src/legal-slugs.ts docs/build-out-guide.md; do
	scope backend pull_request develop "$path"
	assert_eq true "$(run_of)" "$path: backend runs"
done
for path in content/legal/de/privacy.md; do
	scope frontend pull_request develop "$path"
	assert_eq true "$(run_of)" "$path: frontend runs"
	scope docs pull_request develop "$path"
	assert_eq true "$(run_of)" "$path: docs runs"
done
scope backend pull_request develop frontend/libs/core/i18n/nl/core.json
assert_eq false "$(run_of)" "a text file no backend test reads: backend is skipped"
scope backend pull_request develop bin/build-out-conformance/operator.json
assert_eq true "$(run_of)" "shared conformance operator alone: backend runs its critical validation guard"
scope frontend pull_request develop bin/build-out-conformance/operator.json
assert_eq false "$(run_of)" "shared conformance operator alone: frontend is skipped"
scope backend pull_request develop Makefile
assert_eq true "$(run_of)" "an unmapped root file affects every area"
scope backend pull_request develop bin/alpha.sh
assert_eq false "$(run_of)" "script change: backend is skipped"
scope deps pull_request develop frontend/tools/license-lib.mjs
assert_eq true "$(run_of)" "licence policy: licences and audit run"

echo "# Licenses and Audit (area deps) run on a PR to develop only for dependency or own-script changes"
for path in backend/src/Foo.php frontend/src/app.ts frontend/libs/core/x.ts design/tokens.json docs/new.md bin/alpha.sh fixtures/demo/set.json README.md; do
	scope deps pull_request develop "$path"
	assert_eq false "$(run_of)" "$path: Licenses and Audit are skipped"
done
for path in backend/composer.json backend/composer.lock frontend/package.json frontend/yarn.lock frontend/.yarnrc.yml \
	.gitea/workflows/ci.yml .gitea/scripts/setup-composer.sh .gitea/scripts/ci-scope.sh bin/check/license-check.sh bin/lib/frontend.sh frontend/tools/license-lib.mjs; do
	scope deps pull_request develop "$path"
	assert_eq true "$(run_of)" "$path: Licenses and Audit run"
done
scope deps pull_request develop backend/src/Foo.php frontend/yarn.lock
assert_eq true "$(run_of)" "a lockfile among other changes: Licenses and Audit run"
scope deps pull_request main backend/src/Foo.php
assert_eq true "$(run_of)" "PR to main: Licenses and Audit run for a source change"

echo "# pipeline-defining paths run everything"
for path in .gitea/workflows/ci.yml .gitea/scripts/setup-php.sh bin/check/backend-test.sh bin/lib/common.sh docker/php/Dockerfile \
	docker-compose.yaml .env.dist backend/composer.json backend/composer.lock frontend/package.json frontend/yarn.lock mcr/package.json; do
	for area in backend frontend e2e docs deps tooling; do
		scope "$area" pull_request develop "$path"
		assert_eq true "$(run_of)" "$path: $area runs"
	done
done

echo "# main, schedule and dispatch run everything"
for area in backend frontend e2e visual docs deps tooling; do
	CI_SCOPE_FULL=true scope "$area" pull_request develop docs/new.md
	assert_rc 0 "ci:full: $area scope exits successfully"
	assert_eq true "$(run_of)" "ci:full: $area runs even for a docs-only PR"
done
assert_eq all "$(tests_of)" "ci:full runs all tooling self-tests"
CI_SCOPE_FULL=false scope visual pull_request develop docs/new.md
assert_eq false "$(run_of)" "removing ci:full restores ordinary Visual selection"
scope backend pull_request main docs/new.md
assert_eq true "$(run_of)" "PR to main: backend runs for a docs change"
scope tooling pull_request main docs/new.md
assert_eq all "$(tests_of)" "PR to main: the full self-test set"
scope frontend workflow_dispatch "" docs/new.md
assert_eq true "$(run_of)" "workflow_dispatch: frontend runs for a docs change"
scope deps schedule "" docs/new.md
assert_eq true "$(run_of)" "schedule: licences run for a docs change"
scope tooling schedule "" docs/new.md
assert_eq all "$(tests_of)" "schedule: the full self-test set"
scope tooling workflow_dispatch "" docs/new.md
assert_eq all "$(tests_of)" "workflow_dispatch: the full self-test set"
scope backend pull_request "" docs/new.md
assert_eq true "$(run_of)" "PR without a known base runs everything"

echo "# the diff cannot be computed: fail open"
ALONE="$T_DIR/alone"
git -c init.templateDir= init -q "$ALONE"
: >"$T_DIR/output"
(cd "$ALONE" && scope_run GITHUB_OUTPUT="$T_DIR/output" CI_SCOPE_EVENT=pull_request CI_SCOPE_BASE=develop "$SCRIPT" frontend) >"$T_OUT" 2>"$T_ERR"
assert_eq true "$(run_of)" "base branch not fetchable: runs"
assert_contains "$T_OUT" 'fail open' "base branch not fetchable: reported"
scope frontend pull_request nonsense docs/new.md
assert_eq true "$(run_of)" "a base other than develop runs everything"
scope frontend pull_request develop
assert_eq true "$(run_of)" "empty diff: runs"
(cd "$T_DIR" && scope_run GITHUB_OUTPUT="$T_DIR/output" CI_SCOPE_EVENT=pull_request CI_SCOPE_BASE=develop "$SCRIPT" backend) >"$T_OUT" 2>"$T_ERR"
assert_eq true "$(tail -n 1 "$T_DIR/output" | sed 's/^run=//')" "outside a work tree: runs"

echo "# shell self-test tiers (area tooling): critical suites plus the affected ones"
scope tooling pull_request develop backend/src/Foo.php
assert_eq true "$(run_of)" "a product-only change still runs the job"
assert_eq "fixtures-size keeper no-binaries" "$(tests_of)" "product-only change: the critical suites only"
scope tooling pull_request develop bin/alpha.sh
assert_eq "alpha fixtures-size keeper no-binaries" "$(tests_of)" "bin/alpha.sh: its own test plus the critical suites"
for path in bin/tests/backup-upgrade.test.sh bin/tests/fixtures/v3.10.1-migrations.txt; do
	scope backend pull_request develop "$path"
	assert_eq true "$(run_of)" "$path selects the upgrade rehearsal with Doctrine"
done
scope tooling pull_request develop bin/tests/gamma.test.sh
assert_eq "fixtures-size gamma keeper no-binaries" "$(tests_of)" "a changed test runs itself"
scope tooling pull_request develop docs/ci.md
assert_contains <(echo "$(tests_of)") "beta" "a test that mentions the changed path runs"
scope tooling pull_request develop bin/tests/keeper.test.sh
assert_eq "fixtures-size keeper no-binaries" "$(tests_of)" "a changed critical test is not listed twice"
scope tooling pull_request develop backend/composer.lock
assert_eq "fixtures-size keeper no-binaries" "$(tests_of)" "a lockfile alone does not widen the self-tests"
scope tooling pull_request develop bin/alpha.sh docs/ci.md
assert_eq "alpha beta fixtures-size keeper no-binaries" "$(tests_of)" "several changes combine"
scope tooling pull_request develop bin/lib/shared.sh
assert_eq "delta fixtures-size keeper no-binaries outer user" "$(tests_of)" "a shared source runs the suites of the scripts that source it, through the chain"
assert_not_contains <(tests_of) gamma "an unrelated suite does not run for a shared source"
scope tooling pull_request develop bin/lib/inner.sh
assert_eq "fixtures-size keeper no-binaries outer" "$(tests_of)" "a shared source used by one script runs that script's suite"
scope tooling pull_request develop bin/check/thing.sh
assert_eq "fixtures-size keeper no-binaries" "$(tests_of)" "a check script nobody mentions runs the critical suites only"
scope tooling pull_request develop .gitea/workflows/ci.yml
assert_eq "fixtures-size keeper no-binaries" "$(tests_of)" "a workflow change is no longer the full set"
scope tooling pull_request develop bin/tests/lib.sh
assert_eq all "$(tests_of)" "a changed test harness runs all"
scope tooling pull_request develop bin/tests/stubs/curl
assert_eq all "$(tests_of)" "a changed stub runs all"
scope tooling pull_request develop bin/tests/critical.txt
assert_eq all "$(tests_of)" "a changed critical list runs all"
scope tooling pull_request develop bin/tests/fixtures/data.json
assert_eq all "$(tests_of)" "a changed fixture runs all"
# Fail open (#1057): a list that cannot be trusted runs all suites, never only the critical ones.
publish() {
	g add -A
	g commit -qm "$1"
	g push -q origin HEAD:develop 2>/dev/null
	g fetch -q origin
}
printf '# only comments\n\n' >"$WORK/bin/tests/critical.txt"
publish 'empty list'
scope tooling pull_request develop backend/src/Foo.php
assert_eq all "$(tests_of)" "an empty critical list fails open to all"
printf 'keeper\nno-such-suite\n' >"$WORK/bin/tests/critical.txt"
publish 'stale entry'
scope tooling pull_request develop backend/src/Foo.php
assert_eq all "$(tests_of)" "a critical name without a suite fails open to all"
printf 'keeper\n' >"$WORK/bin/tests/critical.txt"
publish 'working list'
scope tooling pull_request develop bin/alpha.sh
assert_eq "alpha keeper" "$(tests_of)" "a working one-entry list selects critical plus affected"
# a failing lookup of the affected suites: a grep that fails when it is asked to match a pattern file
mkdir -p "$T_DIR/fakebin"
real_grep=$(command -v grep)
printf '#!/bin/bash\ncase " $* " in *" -f "*) exit 2 ;; esac\nexec %s "$@"\n' "$real_grep" >"$T_DIR/fakebin/grep"
chmod +x "$T_DIR/fakebin/grep"
PATH="$T_DIR/fakebin:$PATH" scope tooling pull_request develop bin/alpha.sh
assert_eq all "$(tests_of)" "a failed lookup of the affected suites fails open to all"
assert_contains "$T_OUT" 'fail open' "the failed lookup is reported"
rm -f "$WORK/bin/tests/critical.txt"
publish 'no list'
scope tooling pull_request develop backend/src/Foo.php
assert_eq all "$(tests_of)" "a missing critical list fails open to all"

echo "# the real critical list"
assert_file "$T_ROOT/bin/tests/critical.txt" "bin/tests/critical.txt exists"
for name in $(grep -v -e '^#' -e '^[[:space:]]*$' "$T_ROOT/bin/tests/critical.txt"); do
	assert_file "$T_ROOT/bin/tests/$name.test.sh" "critical suite $name exists"
done
want='backup backup-retention changelog-assemble check ci-scope demo-fresh-volumes deploy deploy-receive deploy-remote deploy-root docker-bind-volumes fixtures-size no-binaries pr-automerge qa-accounts-ignore release release-guard release-publish release-workflow restore review-authors starter-check starter-update'
have=$(grep -v -e '^#' -e '^[[:space:]]*$' "$T_ROOT/bin/tests/critical.txt" | sort | paste -sd ' ' -)
assert_eq "$want" "$have" "the critical list is exactly the agreed one (changing it is a decision, update this line with it)"
for name in $want; do
	assert_eq 1 "$(grep -cx "$name" "$T_ROOT/bin/tests/critical.txt")" "$name is listed once"
done

echo "# invalid usage"
run scope_run "$SCRIPT" nonsense
assert_rc 2 "unknown area: exit 2"

finish
