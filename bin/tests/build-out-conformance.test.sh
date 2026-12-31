#!/bin/bash
# Exercise the profile's source patches without creating a repository or installing dependencies.
. "$(dirname "$0")/lib.sh"

# Like the conformance run itself, use the starter checkout as the pristine seed. A build-out has no separate seed copies;
# its project routes, site and shell are customer-owned and cannot be used to check the starter profile's patch anchors.
if [ -f "$T_ROOT/.starter.lock" ]; then
	echo "SKIP build-out-conformance self-test: pristine starter seed sources unavailable in a build-out (.starter.lock exists)"
	exit 0
fi

export CONF="$T_ROOT/bin/build-out-conformance"
. "$CONF/contact.sh"
. "$CONF/modules.sh"
. "$CONF/german-legal.sh"

run bash -n "$T_ROOT/bin/build-out-conformance.sh"
assert_rc 0 "conformance CLI and profile definitions parse before either profile runs"
assert_contains "$T_ROOT/bin/build-out-conformance.sh" 'api:openapi:export --env=test --no-debug --output=../docs/project/api/openapi.json' "the profile exports the test contract without the debug container"
assert_contains "$T_ROOT/bin/build-out-conformance.sh" 'php -d memory_limit=512M bin/console api:openapi:export --env=test --no-debug --output=../docs/project/api/openapi.json' "the profile assigns the schema budget to the export process"

for profile in acme-shop german-legal; do
	run bash "$T_ROOT/bin/build-out-conformance.sh" --profile "$profile" --only build-admin --profile unknown-profile
	assert_rc 1 "the $profile CLI accepts the admin build step before validating the next option"
	assert_contains "$T_ERR" 'Unknown conformance profile' "the $profile admin build option remains available"
	run bash "$T_ROOT/bin/build-out-conformance.sh" --profile "$profile" --only unknown-step
	assert_rc 1 "the $profile CLI rejects unknown steps before preparing a build-out"
	assert_contains "$T_ERR" '--only needs a step name' "the $profile CLI reports the invalid step"
	run bash "$T_ROOT/bin/build-out-conformance.sh" --profile "$profile" --only profile --profile unknown-profile
	assert_contains "$T_ERR" 'Unknown conformance profile' "the $profile CLI accepts to end after the profile"
done
# --only profile (#2317): the part behind the profile step ends the script before the first suite, green or red.
sed -n '/^step profile bash/,/^# ---- 3/p' "$T_ROOT/bin/build-out-conformance.sh" | sed 1d >"$T_DIR/after-profile.sh"
for case in 'profile 0 0' 'profile 1 1' 'jest 0 9'; do
	set -- $case
	mkdir -p "$T_DIR/work"
	run bash -c 'only=$1 failed=$2 keep=0 WORK=$3; summary() { echo "summary"; }; . "$4"; exit 9' _ "$1" "$2" "$T_DIR/work" "$T_DIR/after-profile.sh"
	assert_rc "$3" "--only $1 with $2 red steps: exit $3 after the profile (9: the suites follow)"
done
assert_eq yes "$([ -d "$T_DIR/work" ] && echo yes || echo no)" "a run that goes on keeps its build-out"

# Exercise only the profile export, without running the surrounding repository operations.
mkdir -p "$T_DIR/backend"
export_step=$(sed -n '/^	mkdir -p docs\/project\/api$/,/^	git add -A$/p' "$T_ROOT/bin/build-out-conformance.sh" | sed '1d;$d')
run bash -ec 'cd "$1"; php() { echo "$*"; }; '"$export_step" _ "$T_DIR"
assert_rc 0 "the profile prepares the project schema"
assert_eq 'bin/console cache:warmup --env=test --no-debug
-d memory_limit=512M bin/console api:openapi:export --env=test --no-debug --output=../docs/project/api/openapi.json' "$(cat "$T_OUT")" "container compilation and schema export use separate PHP processes without debug collection"
run bash -ec 'cd "$1"; php() { echo "$*"; return 23; }; '"$export_step" _ "$T_DIR"
assert_rc 23 "a failed container build fails the profile"
assert_not_contains "$T_OUT" 'api:openapi:export' "a failed container build stops before export"

project="$T_DIR/frontend/libs/project"
pages="$project/pages"
mkdir -p "$pages"
cp "$T_ROOT/frontend/libs/project/pages/"{routes,contact,page-slugs}.ts "$pages/"
cp "$T_ROOT/frontend/libs/project/site.ts" "$project/"
for lang in en de pl fr es nl it; do
	mkdir -p "$project/i18n/$lang"
	cp "$T_ROOT/frontend/libs/project/i18n/$lang/pages.json" "$project/i18n/$lang/"
done
run bash -c '. "$1/bin/lib/build-out-pages.sh"; cd "$2" && seed_build_out_pages "$1"' _ "$T_ROOT" "$T_DIR"
assert_rc 0 "the profile receives the real formatted starter-init seed"
run bash -c "$(declare -f customise_contact); cd \"\$1\" && customise_contact" _ "$T_DIR"
assert_rc 0 "contact profile follows the core route provider contract"
assert_contains "$pages/contact.ts" "from '@basic/contexts/contact'" "contact tokens come from the public index"
assert_contains "$pages/contact-fields.ts" "const contactFields: readonly ContactFormField[]" "typed project fields are copied"
assert_contains "$pages/contact.ts" 'CONTACT_FORM_FIELDS, useValue: contactFields' "contact route supplies the project fields"
assert_contains "$pages/contact.ts" 'CONTACT_ATTACHMENTS, useValue:' "contact route supplies attachment limits"
assert_contains "$pages/contact.ts" 'component: ProjectReveal' "the project component uses the sidebar"
assert_file "$pages/contact-reveal/contact-reveal.ts" "the project component is copied"
assert_not_contains "$pages/routes.ts" "localizedRoutes('contact'" "the profile keeps core routes"

printf 'export const changed = [];\n' >"$pages/contact.ts"
run bash -c "$(declare -f customise_contact); cd \"\$1\" && customise_contact" _ "$T_DIR"
assert_rc 1 "contact profile fails if the provider list disappears"
assert_contains "$T_ERR" 'Contact: missing provider list' "missing provider list explains the failure"

run bash -c "$(declare -f customise_page); cd \"\$1\" && customise_page" _ "$T_DIR"
assert_rc 0 "page profile adds the localized project page"
assert_contains "$pages/page-slugs.ts" "studio: {" "page-slugs.ts declares the studio page"
assert_contains "$pages/page-slugs.ts" "pl: 'pracownia'" "page-slugs.ts uses the guide's localized slugs"
assert_contains "$pages/routes.ts" "import { localizedRoutes } from '@basic/contexts/website';" "routes.ts imports localizedRoutes"
assert_contains "$pages/routes.ts" "localizedRoutes('studio'" "routes.ts mounts the studio page"
assert_contains "$pages/routes.ts" "titleKey: 'studio.title', descriptionKey: 'studio.description'" "routes.ts uses the studio SEO keys"
assert_not_contains "$pages/routes.ts" 'definePageSlugs' "routes.ts does not call definePageSlugs"
assert_contains "$project/site.ts" "{ labelKey: 'studio.title', path: 'studio' }," "site.ts adds the studio navigation entry"
for pair in en:Studio de:Atelier pl:Pracownia fr:Atelier es:Estudio nl:Atelier it:Bottega; do
	lang=${pair%%:*}
	title=${pair#*:}
	assert_eq "$title" "$(jq -r '.studio.title' "$project/i18n/$lang/pages.json")" "$lang pages.json adds the studio title"
	run jq -e '(.studio.description | type == "string" and length > 0 and length < 160) and (.home.title | length > 0)' \
		"$project/i18n/$lang/pages.json"
	assert_rc 0 "$lang pages.json adds a short studio description and keeps existing texts"
done

printf 'export const changed = {};\n' >"$pages/page-slugs.ts"
cp "$T_ROOT/frontend/libs/project/pages/routes.ts" "$pages/"
run bash -c "$(declare -f customise_page); cd \"\$1\" && customise_page" _ "$T_DIR"
assert_rc 1 "page profile fails if the page-slugs.ts anchor disappears"
assert_contains "$T_ERR" 'page-slugs.ts anchor missing' "missing page-slugs.ts anchor explains the failure"

cp "$T_ROOT/frontend/libs/project/pages/page-slugs.ts" "$pages/"
printf 'export const pageRoutes = [];\n' >"$pages/routes.ts"
run bash -c "$(declare -f customise_page); cd \"\$1\" && customise_page" _ "$T_DIR"
assert_rc 1 "page profile fails if a routes.ts anchor disappears"
assert_contains "$T_ERR" 'routes.ts anchor missing' "missing routes.ts anchor explains the failure"

cp "$T_ROOT/frontend/libs/project/pages/"{page-slugs,routes}.ts "$pages/"
printf 'export const NAV_ITEMS = [];\n' >"$project/site.ts"
run bash -c "$(declare -f customise_page); cd \"\$1\" && customise_page" _ "$T_DIR"
assert_rc 1 "page profile fails if the site.ts anchor disappears"
assert_contains "$T_ERR" 'site.ts anchor missing' "missing site.ts anchor explains the failure"

cp "$T_ROOT/frontend/libs/project/site.ts" "$project/"
run bash -c "$(declare -f customise_claim); cd \"\$1\" && customise_claim" _ "$T_DIR"
assert_rc 0 "a profile puts a component into a slot of the header"
assert_contains "$project/site.ts" "import { HeaderClaim } from './header-claim/header-claim';" "site.ts loads the component"
assert_contains "$project/site.ts" "  claim: HeaderClaim," "the header options name the component"
printf 'export const SITE_HEADER = {};\n' >"$project/site.ts"
run bash -c "$(declare -f customise_claim); cd \"\$1\" && customise_claim" _ "$T_DIR"
assert_rc 1 "the profile fails if site.ts has no place for the claim"
assert_contains "$T_ERR" 'anchor for the header claim missing' "the missing place explains the failure"

# The other profile substitutions operate on site options, shell options and the copied start page.
cp "$T_ROOT/frontend/libs/project/"{site,shell}.ts "$T_DIR/frontend/libs/project/"
cp "$T_ROOT/frontend/libs/core/pages-default/start/start-page.ts" "$pages/start/start-page/"
sed -n '/^profile() {/,/^}/p' "$T_ROOT/bin/build-out-conformance.sh" |
	sed -n '/^[[:space:]]*perl -pi /p; /^[[:space:]]*grep -q /p' \
		>"$T_DIR/options.sh"
sed -n '/^[[:space:]]*start=frontend/,/^[[:space:]]*printf .*bx-picture/p' "$T_ROOT/bin/build-out-conformance.sh" |
	sed '$d' >"$T_DIR/start-options.sh"
# Contact and page checks belong to customise_contact and customise_page, which have already been tested above.
run bash -ec 'cd "$1" && bash -e options.sh && bash -e start-options.sh' _ "$T_DIR"
assert_rc 0 "site, shell and start-page profile anchors still match current source"
assert_contains "$pages/start/start-page/start-page.ts" 'import { Picture, ContactCta, injectLocale, injectPageFrame }' \
	"start page imports Picture and retains the shared frame and contacts"
assert_contains "$pages/start/start-page/start-page.ts" '    Picture,' "start page registers Picture"

cp "$T_ROOT/frontend/libs/core/pages-default/start/start-page.ts" "$pages/start/start-page/"
perl -0pi -e 's/\binjectLocale\b/injectMissingLocale/g' "$pages/start/start-page/start-page.ts"
run bash -ec 'cd "$1" && bash -e start-options.sh' _ "$T_DIR"
assert_rc 1 "the profile fails when the start page import anchor disappears"
assert_contains "$T_ERR" 'Picture import or component registration anchor missing' "the missing Picture anchor is reported"

cp "$T_ROOT/frontend/libs/core/pages-default/start/start-page.ts" "$pages/start/start-page/"
perl -0pi -e 's/ContactCta, injectLocale/ContactCta,\n  injectLocale/' "$pages/start/start-page/start-page.ts"
run bash -ec 'cd "$1" && bash -e start-options.sh' _ "$T_DIR"
assert_rc 0 "the profile handles a multiline component import"
assert_contains "$pages/start/start-page/start-page.ts" 'import { Picture, ContactCta,' "the multiline import includes Picture"

cp "$T_ROOT/frontend/libs/core/pages-default/start/start-page.ts" "$pages/start/start-page/"
perl -0pi -e 's/imports: \[\n/imports: [ContactCta,\n/' "$pages/start/start-page/start-page.ts"
run bash -ec 'cd "$1" && bash -e start-options.sh' _ "$T_DIR"
assert_rc 1 "the profile fails when the component registration anchor disappears"
assert_contains "$T_ERR" 'Picture import or component registration anchor missing' "the missing registration is reported"

# One sample project has the options that inherited browser tests must not take for granted (#2716): a header button in the
# place of the menu entry, and a Blog with its own name and address.
header_work="$T_DIR/header-blog"
mkdir -p "$header_work/frontend/libs/project/i18n/de" "$header_work/fixtures/project/acme-shop"
cp "$T_ROOT/frontend/libs/project/site.ts" "$header_work/frontend/libs/project/"
cp "$T_ROOT/frontend/libs/project/i18n/de/pages.json" "$header_work/frontend/libs/project/i18n/de/"
header_set="$header_work/fixtures/project/acme-shop/set.json"
printf '{"hideSeeded":["home","blog"],"header":[{"id":"start"}]}\n' >"$header_set"
run bash -ec "$(declare -f customise_header_and_blog); cd \"\$1\"; customise_header_and_blog" _ "$header_work"
assert_rc 0 "the German profile sets the header button and its own Blog"
assert_contains "$header_work/frontend/libs/project/site.ts" \
	"cta: { labelKey: 'projectHeader.enquiry', path: 'contact', query: { topic: 'quote' }, replacesEntry: true }," \
	"the button with its own label and a query replaces the menu entry"
assert_eq 'Projekt anfragen' "$(jq -r .projectHeader.enquiry "$header_work/frontend/libs/project/i18n/de/pages.json")" "the button has a project text"
assert_eq "$(jq -r '.home.title' "$T_ROOT/frontend/libs/project/i18n/de/pages.json")" \
	"$(jq -r '.home.title' "$header_work/frontend/libs/project/i18n/de/pages.json")" "the other project texts stay"
assert_eq '["start",{"id":"werkstatt","type":"listing","listing":"blog","labels":{"de":"Werkstatt"}}]' \
	"$(jq -c '[.header[0].id, .header[1]]' "$header_set")" "the Blog of the project follows its pages, with its own name"
assert_eq '["home","blog"]' "$(jq -c .hideSeeded "$header_set")" "the seeded Blog stays hidden"
# With English behind German (#3051) the button and the Blog have an English text as well.
mkdir -p "$header_work/frontend/libs/project/i18n/en"
cp "$T_ROOT/frontend/libs/project/i18n/en/pages.json" "$header_work/frontend/libs/project/i18n/en/"
run bash -ec "$(declare -f customise_header_and_blog); cd \"\$1\"; customise_header_and_blog" _ "$header_work"
assert_rc 0 "the German profile with English sets the header button and its own Blog"
assert_eq 'Request a project' "$(jq -r .projectHeader.enquiry "$header_work/frontend/libs/project/i18n/en/pages.json")" "the button has an English text"
assert_eq '{"de":"Werkstatt","en":"Workshop"}' "$(jq -c '.header[-1].labels' "$header_set")" "the Blog has an English name"
printf 'export const SITE_HEADER = {};\n' >"$header_work/frontend/libs/project/site.ts"
run bash -ec "$(declare -f customise_header_and_blog); cd \"\$1\"; customise_header_and_blog" _ "$header_work"
assert_rc 1 "the profile fails if the header options lose their anchor"
assert_contains "$T_ERR" 'no logo line for the button' "the missing anchor is reported"
german_steps=$(sed -n '/^	if \[ "\$CONFORMANCE_PROFILE" = german-legal \]; then/,/^	fi/p' "$T_ROOT/bin/build-out-conformance.sh")
assert_contains_text "$german_steps" 'customise_header_and_blog' "the German profile applies the header button and the Blog"
assert_eq 1 "$(grep -c '^[[:space:]]*customise_header_and_blog$' "$T_ROOT/bin/build-out-conformance.sh")" "the other profile keeps the entry and the seeded Blog"

printf "export const SITE_THEME_OPTIONS = { scheme: 'dark' };\n" >"$T_DIR/frontend/libs/project/shell.ts"
run bash -ec 'cd "$1" && bash -e options.sh' _ "$T_DIR"
assert_rc 1 "starter profile still fails if the theme options anchor disappears"

# The profile runs in a fresh Bash: the parent's gate functions are not inherited.
# Exercise its actual token command; only child tools load the gate and deterministic probes.
mkdir -p "$T_DIR/bin/lib" "$T_DIR/tools"
cp "$T_ROOT/bin/resource-gate.sh" "$T_DIR/bin/"
cp "$T_ROOT/bin/lib/resource-gate.sh" "$T_DIR/bin/lib/"
cat >"$T_DIR/token-env.sh" <<'SH'
export BASH_ENV="$T_ROOT/bin/tests/fixtures/resource-probes.sh"
SH
cat >"$T_DIR/tools/corepack" <<'SH'
#!/bin/bash
[ "$*" = 'yarn tokens:build' ] || exit 2
printf 'tokens-built in %s\n' "$PWD"
exit "${TOKEN_BUILD_RC:-0}"
SH
chmod +x "$T_DIR/tools/corepack"
token_step=$(sed -n '/^profile() {/,/^}/p' "$T_ROOT/bin/build-out-conformance.sh" | sed -n '/"Conformance tokens"/p')
token_profile='cd "$1"; profile() { set -e;
'"$token_step"'
printf "profile-finished\n";
}; profile'
run env BASH_ENV="$T_DIR/token-env.sh" PATH="$T_DIR/tools:$PATH" RESOURCE_GATE_DISABLED=0 bash -c "$token_profile" _ "$T_DIR"
assert_rc 0 "the profile token build works without parent shell functions"
assert_contains "$T_OUT" "tokens-built in $T_DIR/frontend" "tokens run in the build-out frontend"
assert_contains "$T_OUT" 'profile-finished' "an admitted token build lets the profile continue"

run env BASH_ENV="$T_DIR/token-env.sh" PATH="$T_DIR/tools:$PATH" RESOURCE_GATE_DISABLED=0 TEST_RESOURCE_CPU='1000 16' RESOURCE_GATE_MAX_WAIT=0 bash -c "$token_profile" _ "$T_DIR"
assert_rc 1 "resource overload fails the profile token step"
assert_not_contains "$T_OUT" 'tokens-built' "the rejected token build never starts"
assert_not_contains "$T_OUT" 'profile-finished' "the profile stops after gate rejection"

run env BASH_ENV="$T_DIR/token-env.sh" PATH="$T_DIR/tools:$PATH" RESOURCE_GATE_DISABLED=0 TOKEN_BUILD_RC=23 bash -c "$token_profile" _ "$T_DIR"
assert_rc 23 "token build failures propagate out of the profile"
assert_not_contains "$T_OUT" 'profile-finished' "the profile stops after a token build failure"

# Module texts augment existing project catalogues, including every language the build-out offers.
module_work="$T_DIR/modules"
module_i18n="$module_work/frontend/libs/project/i18n"
mkdir -p "$module_work/backend" "$module_work/docs" "$module_work/frontend/libs/project/admin"
for catalogue in "$CONF/module-services/frontend/libs/project/i18n/"*/admin.json; do
	lang=$(basename "$(dirname "$catalogue")")
	mkdir -p "$module_i18n/$lang"
	printf '{"blocks":{"custom":{"label":"Preserved"}}}\n' >"$module_i18n/$lang/admin.json"
done
run bash -ec "$(declare -f customise_modules); cd \"\$1\"; customise_modules" _ "$module_work"
assert_rc 0 "module customisation merges every offered language"
assert_contains "$module_work/backend/config/project/modules.yaml" "project_openinghours:" "the generated manifest is installed"
assert_contains "$module_work/frontend/libs/project/admin/index.ts" "name: 'openinghours'" "the generated descriptor is installed"
assert_contains "$module_work/backend/tests/Project/Openinghours/OpeninghoursTest.php" 'class OpeninghoursTest' "the generated test joins the project tests"
assert_contains "$module_work/backend/tests/Project/Services/ServicesModuleTest.php" 'class ServicesModuleTest' "the existing project test survives"
assert_contains "$module_work/docs/project/permissions.md" '| GET | `/api/admin/project/openinghours/settings` | `project.openinghours.read` | ROLE_ADMIN, ROLE_EDITORIAL | read |' "the profile supplies settings readers before database setup"
assert_contains "$module_work/docs/project/permissions.md" '| PUT | `/api/admin/project/openinghours/settings` | `project.openinghours.write` | ROLE_ADMIN | yes |' "the profile records admin writes with a fresh password"
run "$CONF/../module-new.sh" '../outside' "$module_work/rejected"
assert_rc 2 "the generator refuses a name with path segments"
for directory in "$module_i18n/"*; do
	run jq -e '.openinghours | [.name, .settings, .attention, .open, .closed] | all(type == "string" and length > 0)' "$directory/admin.json"
	assert_rc 0 "the generated module supplies the visible texts"
	lang=${directory##*/}
	assert_contains "$module_work/content/project/legal/$lang/modules/project_services.md" 'support.example.org' "$lang has the provider disclosure"
	assert_eq 'Preserved' "$(jq -r '.blocks.custom.label' "$directory/admin.json")" "$lang keeps other project admin texts"
	run jq -e --slurpfile reference "$module_i18n/en/admin.json" \
		'([.services | paths(strings)] | sort) == ([$reference[0].services | paths(strings)] | sort)' "$directory/admin.json"
	assert_rc 0 "$lang supplies the complete module catalogue"
done

rm -rf "$module_i18n"
mkdir -p "$module_i18n/de"
run bash -ec "$(declare -f customise_modules); cd \"\$1\"; customise_modules" _ "$module_work"
assert_rc 0 "the module supplies a missing default admin catalogue"
assert_eq 'Dienste' "$(jq -r '.services.name' "$module_i18n/de/admin.json")" "a new catalogue contains translated module texts"
assert_eq '1' "$(find "$module_i18n" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')" "module texts add no unoffered language"

# A red step prints the head and the tail of its log (#2158), so the first error reaches the job log.
sed -n '/^step() {/,/^}/p' "$T_ROOT/bin/build-out-conformance.sh" >"$T_DIR/step.sh"
mkdir -p "$T_DIR/step-out"
step_run() {
	bash -c '. "$1"; resource_gate() { return 0; }; OUT=$2 LOGS=$2; names=() results=() secs=(); failed=0; shift 2; step "$@"' \
		_ "$T_DIR/step.sh" "$T_DIR/step-out" "$@"
}
# shellcheck disable=SC2016 # the fake step expands its own variables
run step_run long-red bash -c 'echo "first error"; for i in $(seq 2 99); do echo "filler $i"; done; echo "last line"; exit 3'
assert_contains "$T_OUT" 'RED (exit 3)' "a red step reports its exit code"
assert_contains "$T_OUT" '   | first error' "a red step prints the head of its log"
assert_contains "$T_OUT" '   | filler 20' "the head is twenty lines long"
assert_contains "$T_OUT" '   | ... 40 lines omitted ...' "the middle of a long log is counted, not printed"
assert_not_contains "$T_OUT" 'filler 21' "the middle of a long log stays in the log file"
assert_contains "$T_OUT" '   | filler 61' "the tail is forty lines long"
assert_contains "$T_OUT" '   | last line' "a red step still prints the tail of its log"
run step_run short-red bash -c 'echo "only line"; exit 1'
assert_eq 1 "$(grep -c 'only line' "$T_OUT")" "a short log is printed once, not as head and tail"
run step_run green-step bash -c 'echo "quiet"'
assert_not_contains "$T_OUT" 'quiet' "a green step prints no log lines"

# Exercise the real deadline and log plumbing with a stalled child, without starting a server.
sed -n '/^ssr_smoke() {/,/^}/p' "$T_ROOT/bin/build-out-conformance.sh" >>"$T_DIR/step.sh"
mkdir -p "$T_DIR/step-out/frontend"
cat >"$T_DIR/tools/corepack" <<'SH'
#!/bin/bash
[ "$*" = "yarn ssr:smoke" ] || exit 2
# The grandchild holds a lock until it dies, even if its parent exits first.
python3 - "$SMOKE_EXIT" <<'PY' &
import fcntl, pathlib, sys, time
with pathlib.Path(sys.argv[1]).open('w') as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    pathlib.Path(sys.argv[1] + '.ready').touch()
    time.sleep(30)
PY
while [ ! -f "$SMOKE_EXIT.ready" ]; do sleep 0.01; done
case "$SMOKE_EXIT" in
	red) exit 7 ;;
	TERM|INT) kill -s "$SMOKE_EXIT" "$PPID" ;;
esac
wait
SH
smoke_case() {
	SMOKE_EXIT=$1 PATH="$T_DIR/tools:$PATH" run step_run ssr-smoke ssr_smoke 1
	assert_contains "$T_OUT" "RED (exit $2)" "smoke reports $1"
	if [ "$1" = timeout ]; then
		assert_contains "$T_OUT" 'ssr-smoke timed out after 1 s' "the smoke deadline reaches the job log"
	fi
	run python3 - "$T_DIR/step-out/frontend/$1" <<'PY'
import fcntl, pathlib, sys, time
path = pathlib.Path(sys.argv[1])
if not pathlib.Path(str(path) + '.ready').exists():
    sys.exit('Grandchild never started')
with path.open() as lock:
    for _ in range(100):
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            break
        except BlockingIOError:
            time.sleep(0.01)
    else:
        sys.exit('Grandchild survived')
PY
	assert_rc 0 "smoke stops the grandchild on $1"
}
smoke_case red 7
smoke_case TERM 143
smoke_case INT 130
smoke_case timeout 124

# Real router, schema and reporting-kernel checks run in PublicDataEndpointReportTest in the backend job.

# Run the real module-off-dev function and step wrapper with only the console/report executable stubbed.
# A reporting failure must mark the step red and fail the conformance result.
sed -n '/^module_off_dev() {/,/^}/p' "$T_ROOT/bin/build-out-conformance.sh" >"$T_DIR/module-off-step.sh"
cat >"$T_DIR/tools/php" <<'SH'
#!/bin/bash
case "$*" in
*debug:container*) printf '{"app.modules":{"newsletter":{"available":false},"statistics":{"default":false},"contact":{"available":true}}}\n' ;;
*public-data-endpoints.php) echo 'exposure-report-ran'; exit "${REPORT_RC:-0}" ;;
*) exit 0 ;;
esac
SH
chmod +x "$T_DIR/tools/php"
mkdir -p "$T_DIR/step-out/backend"
report_step() {
	PATH="$T_DIR/tools:$PATH" bash -c '. "$1"; . "$2"; resource_gate() { return 0; }; OUT=$3 LOGS=$3 WORK=$3;
		names=() results=() secs=(); failed=0; step module-off-dev module_off_dev; [ "$failed" -eq 0 ]' \
		_ "$T_DIR/step.sh" "$T_DIR/module-off-step.sh" "$T_DIR/step-out"
}
run report_step
assert_rc 0 "a successful inventory lets module-off-dev pass"
assert_contains "$T_DIR/step-out/module-off-dev.log" 'exposure-report-ran' "module-off-dev actually invokes the exposure report"
export REPORT_RC=23
run report_step
assert_rc 1 "a reporting failure fails the conformance result"
assert_contains "$T_OUT" 'RED (exit 23)' "the report failure marks its own conformance step red"
unset REPORT_RC

# Run the real self-test in a minimal build-out, with no pristine seed files or conformance script available.
# Custom project values must never be read as starter profile inputs.
build_out="$T_DIR/build-out"
mkdir -p "$build_out/bin/tests" "$build_out/frontend/libs/project"
cp "$T_ROOT/bin/tests/"{lib.sh,build-out-conformance.test.sh} "$build_out/bin/tests/"
touch "$build_out/.starter.lock"
printf 'export const SITE_HEADER = { appearance: false };\n' >"$build_out/frontend/libs/project/site.ts"
cp "$T_DIR/frontend/libs/project/shell.ts" "$build_out/frontend/libs/project/shell.ts"
run bash "$build_out/bin/tests/build-out-conformance.test.sh"
assert_rc 0 "a customised build-out without pristine seed sources skips the self-test"
skip_reason='SKIP build-out-conformance self-test: pristine starter seed sources unavailable'
assert_contains "$T_OUT" "$skip_reason" "the build-out skip explains why the profile cannot run"
assert_contains "$T_OUT" '.starter.lock exists' "the build-out skip names its guard"
assert_eq '' "$(cat "$T_ERR")" "the build-out skips before reading project files or missing starter sources"
finish
