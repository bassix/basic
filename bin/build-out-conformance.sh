#!/bin/bash
# Build-out conformance run (#1146): the starter's own suites must stay green in a customised build-out.
# Usage: bin/build-out-conformance.sh [--profile all|acme-shop|german-legal] [--keep] [--only <step>]
#
# Why: the hotfixes v2.0.4 to v2.0.8 (#1122, #1126, #1128, #1129, #1132, #1140, #1143) each fixed a starter test or default that
# only worked in the starter's own tree. A real build-out found them one layer at a time, because its CI stopped at the first red
# layer. bin/tests/build-out-simulation.test.sh checks init and update; this run checks the suites.
#
# What: it makes a build-out from the current tree the way the simulation does (bin/lib/build-out-tree.sh, then
# bin/starter-init.sh: no network, nothing is pushed), applies the customisation profile of a real build-out
#   - public languages de, en, fr, it, nl with default de (frontend/libs/project/site.ts, backend/config/project/services.yaml),
#     the site name (frontend) and its own app.contact.attachments limits (backend);
#   - the settings a guide names (acme-shop): the confirmation box of the contact form, first menu entries of its own (#3037);
#   - a component in the claim slot of the header (acme-shop), #3037;
#   - light only without an appearance menu (SITE_HEADER.appearance: false, SITE_THEME_OPTIONS scheme pin), #1225;
#   - design/tokens.json with the basic theme only, a dark primary role, a 56 px logo, a 1,216 px column, other brand colours, brandLabels, an accent font (frontend/libs/project/brand/) and no admin layer,
#     then `yarn tokens:build`, the generated files committed;
#   - a TypedContactFormExtension with its own fields under backend/src/Project/;
#   - its own OpenAPI export docs/project/api/openapi.json;
#   - a small project content set fixtures/project/acme-shop/;
#   - Opening hours from bin/module-new.sh with settings, attention, public availability and a dashboard tile,
#   - a module of its own (R-42-13, #1965): the read-only module "Services" of bin/build-out-conformance/module-services/, which
#     is a tree of build-out paths (manifest entry, grants, endpoint, admin descriptor and page, texts, tests, project matrix);
# and runs the starter's suites in that tree: backend PHPUnit on SQLite (BACKEND_TEST_PARALLEL=auto as in CI), Jest, the tools
# tests, the admin build (its initial-chunk check keeps the module's page lazy), ssr:smoke, ssr:locales, the critical shell
# suites (bin/tests/critical.txt) and the starter guard. Every step runs, also
# after a red one, so one run shows every layer. Last come the leak checks of starter defaults that must not reach a build-out:
# a freshly seeded settings row has no starter theme seeds, the logo alt is the site name, a rendered operator mail uses the
# build-out's e-mail tokens.
#
# Where: full CI runs (PRs labeled ci:full or to main, nightly and manual). An ordinary PR to develop (#1056) runs only the steps up to and
# including the profile (--only profile), and only when it touches what a build-out builds (job Build-out · Profile, #2317).
# Each optional "Build-out · Conformance (<profile>)" job runs --profile for acme-shop or german-legal (#1958), with its own
# 60-minute limit and fail-fast disabled. The checkout needs backend/vendor and frontend/node_modules (CI has them from its
# caches); they are cloned into the build-out and verified by the usual install scripts, so nothing uncached is downloaded.
# The build-out lives in .cache/build-out-conformance (BUILD_OUT_CONFORMANCE_DIR, a leaf named build-out-conformance*); --keep leaves it after a green run.
# --only <step> runs the steps up to and including the profile and then that step (the names are in the summary); --only profile ends there.
set -u
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/resource-gate.sh"
. "$(dirname "$0")/lib/build-out-tree.sh"

# Starter-only (#1146, like build-out-simulation, #1122): the profile patches the seeded files of a fresh build-out, so in an
# initialised build-out (.starter.lock) it would patch that build-out's own routes.ts, services.yaml and tokens.
if [ -f "$BASIC_ROOT/.starter.lock" ]; then
	echo "SKIP build-out-conformance: starter-only, this tree is a build-out (.starter.lock exists)"
	exit 0
fi
[ "${BUILD_OUT_CONFORMANCE_GUARD_ONLY:-}" = 1 ] && exit 0
require_cmd git perl jq php composer node tar

keep=0 only='' selected_profile=all
while [ $# -gt 0 ]; do
	case "$1" in
		--keep) keep=1 ;;
		--profile)
			selected_profile=${2:-}
			case "$selected_profile" in all | acme-shop | german-legal) ;; *) die "Unknown conformance profile" ;; esac
			shift
			;;
		--only)
			only=${2:-}
			case "$only" in
				profile | backend-tests | module-off-dev | upgrade-path | leak-seeded-settings | jest | test-tools | build-admin | build-public | shell-conformance) ;;
				ssr-smoke | ssr-locales | site-check | critical-shell-suites | starter-guard | eslint) ;;
				*) die "--only needs a step name of the summary (for example jest)" ;;
			esac
			shift
			;;
		*) die "Usage: bin/build-out-conformance.sh [--profile all|acme-shop|german-legal] [--keep] [--only <step>]" ;;
	esac
	shift
done

ROOT=$BASIC_ROOT
export CONF="$ROOT/bin/build-out-conformance"
WORK=${BUILD_OUT_CONFORMANCE_DIR:-$ROOT/.cache/build-out-conformance}
if [ "$selected_profile" = all ]; then
	profile_rc=0
	args=()
	[ "$keep" -eq 0 ] || args[${#args[@]}]=--keep
	if [ -n "$only" ]; then
		args[${#args[@]}]=--only
		args[${#args[@]}]=$only
	fi
	for selected_profile in acme-shop german-legal; do
		BUILD_OUT_CONFORMANCE_DIR="$WORK-$selected_profile" bash "$0" \
			--profile "$selected_profile" ${args[@]+"${args[@]}"} || profile_rc=1
	done
	exit "$profile_rc"
fi
export CONFORMANCE_PROFILE=$selected_profile
OUT="$WORK/acme-shop"
LOGS="$WORK/logs"
[ -d "$ROOT/backend/vendor" ] || die "backend/vendor is missing (cd backend && composer install)"
[ -d "$ROOT/frontend/node_modules" ] || die "frontend/node_modules is missing (cd frontend && corepack yarn install --immutable)"

# the directory is wiped: a leaf named build-out-conformance-*, below .cache/ or a temporary directory, no ".." anywhere
case "$WORK" in *..*) die "BUILD_OUT_CONFORMANCE_DIR must not contain .." ;; esac
case "$WORK" in "$ROOT"/.cache/build-out-conformance* | /tmp/build-out-conformance* | /private/tmp/build-out-conformance* | "$(t=${TMPDIR:-/nonexistent}; printf '%s' "${t%/}")"/build-out-conformance*) ;; *) die "BUILD_OUT_CONFORMANCE_DIR must be .cache/build-out-conformance* or build-out-conformance* below a temporary directory" ;; esac
rm -rf "$WORK"
mkdir -p "$WORK/upstream" "$LOGS"

# ---- results ----------------------------------------------------------------------------------------------------------------
names=() results=() secs=()
failed=0
started=$SECONDS

# step <name> <command…>: runs the command in the build-out, logs its output, records result and time. The head and the
# tail of a red step's log are printed at once (#2158: the first error is often at the top); the whole log stays in
# $LOGS/<name>.log.
step() {
	local name=$1 begin=$SECONDS rc=0 first=20 last=40 lines
	shift
	echo "== $name"
	( resource_gate "Conformance $name" && cd "$OUT" && "$@" ) >"$LOGS/$name.log" 2>&1 || rc=$?
	names[${#names[@]}]=$name
	secs[${#secs[@]}]=$((SECONDS - begin))
	if [ "$rc" -eq 0 ]; then
		results[${#results[@]}]=green
		echo "   green in $((SECONDS - begin)) s"
	else
		results[${#results[@]}]=RED
		failed=$((failed + 1))
		echo "   RED (exit $rc) after $((SECONDS - begin)) s; first and last lines of $LOGS/$name.log:"
		lines=$(wc -l <"$LOGS/$name.log")
		if [ "$lines" -le $((first + last)) ]; then
			cat "$LOGS/$name.log"
		else
			head -n "$first" "$LOGS/$name.log"
			echo "... $((lines - first - last)) lines omitted ..."
			tail -n "$last" "$LOGS/$name.log"
		fi | sed 's/^/   | /'
	fi
	return 0
}

summary() {
	local i
	echo
	echo "== Build-out conformance summary ($CONFORMANCE_PROFILE)"
	for i in "${!names[@]}"; do
		printf '   %-5s %-26s %4s s\n' "${results[$i]}" "${names[$i]}" "${secs[$i]}"
	done
	printf '   total %s s, %s red\n' "$((SECONDS - started))" "$failed"
	if [ "$failed" -gt 0 ]; then
		echo "   RED: the starter's suites do not stay green in a customised build-out (logs: $LOGS)."
		echo "   Fix the starter test or default so that it does not assume the starter's own tree, not the build-out."
	elif [ "$only" = profile ]; then
		echo "   GREEN: the build-out is created, customised and builds its tokens and brand. The starter's suites did not run."
	else
		echo "   GREEN: the starter's suites stay green in a customised build-out."
	fi
}

# stop_after <step>: with --only, every step after the profile except the named one is skipped.
wanted() { [ -z "$only" ] || [ "$only" = "$1" ]; }

# ---- 1. the build-out, the way the simulation makes it ---------------------------------------------------------------------
resource_gate "Conformance preparation" || exit 1
echo "# the current tree becomes a local starter release and a build-out"
build_out_gitconfig "$WORK/gitconfig"
export GIT_CONFIG_GLOBAL="$WORK/gitconfig" GIT_CONFIG_NOSYSTEM=1
build_out_upstream "$ROOT" "$WORK/upstream" "$WORK"
"$WORK/upstream/bin/starter-init.sh" acme-shop git@git.example.invalid:acme-org/acme-shop.git --upstream "$WORK/upstream" --tag v9.9.9 --dir "$OUT" --number 07 >"$LOGS/init.log" 2>&1 \
	|| { tail -n 20 "$LOGS/init.log"; die "starter-init.sh failed (log: $LOGS/init.log)"; }
# A build-out's CI has no starter tag and no upstream remote (#1090): the lock's commit is enough.
git -C "$OUT" tag -d v9.9.9 >/dev/null
git -C "$OUT" remote remove upstream

# Dependencies: the checkout's installed vendor and node_modules are cloned (copy-on-write where the file system has it) and the
# install scripts of CI then verify them against the lockfiles, exactly as a stale cache restore is verified.
clone_dir() {
	if [ "$(uname)" = Darwin ]; then cp -cR "$1" "$2" 2>/dev/null || cp -R "$1" "$2"; else cp -a --reflink=auto "$1" "$2" 2>/dev/null || cp -a "$1" "$2"; fi
}
step deps-backend bash -c '
	set -e
	cp_rc=0
	'"$(declare -f clone_dir)"'
	clone_dir "'"$ROOT"'/backend/vendor" backend/vendor
	.gitea/scripts/install-backend.sh'
step deps-frontend bash -c '
	set -e
	'"$(declare -f clone_dir)"'
	clone_dir "'"$ROOT"'/frontend/node_modules" frontend/node_modules
	.gitea/scripts/install-frontend.sh'
[ "$failed" -eq 0 ] || { summary; exit 1; }

# Check the actual init output before the profile makes customer-owned route changes.
step seed-pages-format bash -c 'cd frontend && corepack yarn biome format libs/project/pages'
[ "$failed" -eq 0 ] || { summary; exit 1; }

# ---- 2. the customisation profile of a real build-out ------------------------------------------------------------------------
echo "# customisation profile"
. "$CONF/contact.sh"
. "$CONF/modules.sh"

profile() {
	set -e
	# languages and names: frontend and backend say the same (SiteLanguagesConfigTest); the build-out has its own SITE_NAME
	# and app.site_name (init set SITE_NAME to the project name already; a real build-out names its website)
	perl -pi -e "s/^(export const SITE_NAME = ).*\$/\$1'Acme Shop';/; s/^(export const SITE_LOCALES[^=]*= ).*\$/\$1\['de', 'en', 'fr', 'it', 'nl'\];/; s/^(export const SITE_DEFAULT_LOCALE[^=]*= ).*\$/\$1'de';/" frontend/libs/project/site.ts
	grep -q "SITE_NAME = 'Acme Shop'" frontend/libs/project/site.ts
	grep -q "SITE_LOCALES: readonly Locale\[\] = \['de', 'en', 'fr', 'it', 'nl'\];" frontend/libs/project/site.ts
	grep -q "SITE_DEFAULT_LOCALE: Locale = 'de';" frontend/libs/project/site.ts
	# the project texts of the removed languages go (the project text check requires exactly the offered ones)
	rm -rf frontend/libs/project/i18n/pl frontend/libs/project/i18n/es
	cat >backend/config/project/services.yaml <<'YAML'
parameters:
    app.default_locale: 'de'
    app.locales: ['de', 'en', 'fr', 'it', 'nl']
    app.site_name: 'Acme Shop'
    app.contact.attachments:
        enabled: true
        max_files: 3
        max_bytes: 10485760
        types: ['pdf']
YAML
	# what the guides name for this file beside it (#3037); the browser journeys run on the other profile
	[ "$CONFORMANCE_PROFILE" != acme-shop ] || cat >>backend/config/project/services.yaml <<'YAML'
    app.contact.require_acknowledgement: true
services:
    App\Core\Site\Infrastructure\Persistence\NavigationSeeder:
        autowire: true
        tags: ['app.seeder']
        arguments:
            $defaults:
                - { labels: { de: 'Anfrage', en: 'Enquiry', fr: 'Demande', it: 'Richiesta', nl: 'Aanvraag' }, type: page, value: contact }
YAML
	# one theme, two brand seeds, labelled brand slots, a non-default glass alpha and three font families
	# (heading and body variable sans, an accent script; each with preload and fallback metrics, docs/extension-points.md "Brand")
	jq '
		.themes |= {basic: .basic}
		| .themes.basic.name = "Acme"
		| .themes.basic.seeds = {primary: "#4b607a", secondary: "#5aabea", tertiary: "#8a6d3b", neutral: "#6b7280"}
		| .themes.basic.texture.tint = "#4b607a"
		| .color.seed.primary = "#4b607a" | .color.seed.secondary = "#5aabea" | .color.seed.tertiary = "#8a6d3b" | .color.seed.neutral = "#6b7280"
		| .color.brand = {orange: "#5aabea", blue: "#1d6fb8"}
		| .color.brandLabels = {orange: "Brand light blue", blue: "Brand deep blue"}
		| .glass.alpha = 0.9
		| .roles.light.primary.tone = 30
		| .layout.logoHeight = 56 | .layout.contentMaxWidth = 1216 | .layout.gutter.max = 32
		| .font.sans = {family: "Inter Variable", fallbacks: ["Inter Fallback", "system-ui", "sans-serif"], source: "Inter (OFL 1.1)"}
		| .font.heading = {family: "Lexend Variable", fallbacks: ["Lexend Fallback", "system-ui", "sans-serif"], source: "Lexend (OFL 1.1)"}
		| .font.accent = {family: "Caveat Variable", fallbacks: ["Caveat Fallback", "cursive"], source: "Caveat (OFL 1.1)"}
		# the token file of a project older than the admin layer (#2070, #2599): the starter values apply to what it lacks
		| .layout.admin |= {formWidth, workspaceWidth, insetMax}
		| .type.scale.dense.styles |= del(.title, .section, .table, .label, .meta, .figure)
		| .roles[] |= with_entries(select(.key | startswith("admin-") | not))
	' design/tokens.default.json >design/tokens.json
	# the brand directory: three self-hosted families (a WOFF2 file and its licence each; the starter's Jost file stands in for the
	# artwork, the tools check the container format and the licence, not the glyphs), logo light and dark, the full favicon set
	brand=frontend/libs/project/brand
	for font in inter lexend caveat; do
		mkdir -p "$brand/fonts/$font"
		cp frontend/assets/fonts/jost/Jost-latin-wght.woff2 "$brand/fonts/$font/${font}-latin-wght.woff2"
		cp frontend/assets/fonts/jost/OFL.txt "$brand/fonts/$font/OFL.txt"
	done
	mkdir -p "$brand/assets/header" "$brand/assets/favicon" "$brand/assets/mail"
	# the pipeline container has no vips: a build-out supplies its own mail PNG in that case (the starter's stands in here)
	cp frontend/apps/public/public/assets/brand/mail/logo.png "$brand/assets/mail/logo.png"
	printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 140"><rect width="600" height="140" rx="24" fill="#1d6fb8"/><circle cx="70" cy="70" r="36" fill="#ffffff"/><rect x="140" y="50" width="380" height="40" rx="12" fill="#ffffff"/></svg>\n' >"$brand/assets/header/logo.svg"
	printf '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 140"><rect width="600" height="140" rx="24" fill="#5aabea"/><circle cx="70" cy="70" r="36" fill="#0b2a3c"/><rect x="140" y="50" width="380" height="40" rx="12" fill="#0b2a3c"/></svg>\n' >"$brand/assets/header/logo-dark.svg"
	cp frontend/apps/public/public/assets/brand/favicon/* "$brand/assets/favicon/"
	jq -n '
		def metrics($family; $size): {family: $family, local: ["Arial"], sizeAdjust: $size, ascentOverride: "90%", descentOverride: "22%", lineGapOverride: "0%"};
		{fonts: [
			{family: "Inter Variable", dir: "inter", preload: true, files: [{file: "inter-latin-wght.woff2", weight: "100 900"}], fallback: metrics("Inter Fallback"; "107%")},
			{family: "Lexend Variable", dir: "lexend", preload: true, files: [{file: "lexend-latin-wght.woff2", weight: "100 900"}], fallback: metrics("Lexend Fallback"; "104%")},
			{family: "Caveat Variable", dir: "caveat", preload: true, files: [{file: "caveat-latin-wght.woff2", weight: "400 700"}], fallback: metrics("Caveat Fallback"; "98%")}
		], logo: {full: {light: "header/logo.svg", dark: "header/logo-dark.svg", width: 600, height: 140}}}
	' >"$brand/brand.json"
	bin/resource-gate.sh "Conformance tokens" -- sh -c 'cd frontend && corepack yarn tokens:build'
	# project texts of every offered language: the contact fields, their options and the project component
	for lang in de en fr it nl; do
		file=frontend/libs/project/i18n/$lang/pages.json
		jq --arg lang "$lang" --slurpfile add "$CONF/translations.json" '. * $add[0][$lang]' "$file" >"$file.new"
		mv "$file.new" "$file"
	done
	customise_contact
	# a contact form extension of its own (six typed fields)
	mkdir -p backend/src/Project/Contact
	cp "$CONF/ProjectContactFields.php" backend/src/Project/Contact/ProjectContactFields.php
	# the project content set: twelve pages in five languages, a handful of images, the home page, an operator record
	set=fixtures/project/acme-shop
	mkdir -p "$set/content" "$set/media"
	for image in start leistungen team geschichte; do cp "fixtures/demo/web-agency/media/$image.jpg" "fixtures/demo/web-agency/media/$image.jpg.json" "$set/media/"; done
	ids="start ueber-uns team geschichte leistungen beratung planung umsetzung wartung karriere referenzen faq"
	for id in $ids; do
		for lang in de en fr it nl; do
			image=''
			case "$id" in start | team | geschichte | leistungen) image=$id ;; esac
			printf -- '---\n{"title":"Acme Shop %s (%s)","slug":"%s","excerpt":"Acme Shop %s in %s.","imageAlt":"Acme Shop %s"}\n---\nText in %s.\n' "$id" "$lang" "$id" "$id" "$lang" "$id" "$lang" >"$set/content/$id.$lang.md"
		done
	done
	jq -n --arg ids "$ids" --slurpfile operator "$CONF/operator.json" '
		def labels($t): {de: $t, en: $t, fr: $t, it: $t, nl: $t};
		def node($id): {id: $id, type: "page", content: $id, labels: labels($id)};
		($ids | split(" ")) as $all
		| {name: "acme-shop", receipt: "project-acme-shop-v1", home: "start", hideSeeded: ["home", "blog"],
		   contents: [$all[] as $id | {id: $id, kind: "page", status: "published", daysAgo: 0, image: (if ($id | IN("start", "team", "geschichte", "leistungen")) then $id else null end)}],
		   header: [node("start"),
		            (node("ueber-uns") + {children: [node("team"), node("geschichte")]}),
		            (node("leistungen") + {children: [node("beratung"), node("planung"), node("umsetzung"), node("wartung")]}),
		            node("karriere"), node("referenzen"), node("faq")],
		   footer: [],
		   operator: $operator[0]}
	' >"$set/set.json"
	# a project home code page that uses a declared media key, with no content set loaded (#1170): the build-out declares its keys in
	# config/project/media-keys.yaml (one that no medium ever releases) and replaces the start page's first element with bx-picture;
	# the header shows no account entry
	printf 'keys:\n  - { key: home-hero, kind: image, required: false, description: Hero image of the home page }\n' >backend/config/project/media-keys.yaml
	perl -pi -e "s/^(\s*account: )true,/\$1false,/" frontend/libs/project/site.ts
	grep -q 'account: false' frontend/libs/project/site.ts
	# light only without an appearance menu (#1162, #1225): the starter's theme, header and footer suites must follow these options;
	# the dark primary, a taller logo, a narrower column and gutter (above, in the tokens) are the other build-out values of that class
	perl -pi -e "s/^(\s*)(logo: 'full',)/\$1\$2\n\$1appearance: false,/" frontend/libs/project/site.ts
	grep -q 'appearance: false' frontend/libs/project/site.ts
	# the pin is the SITE_THEME_OPTIONS hook of shell.ts (app.config.ts is a starter file)
	perl -pi -e "s/^(export const SITE_THEME_OPTIONS[^=]*= )\{\};/\$1\{ scheme: 'light' \};/" frontend/libs/project/shell.ts
	grep -q "SITE_THEME_OPTIONS.*scheme: 'light'" frontend/libs/project/shell.ts
	start=frontend/libs/project/pages/start/start-page/start-page
	perl -0pi -e '
		BEGIN { $n = 0 }
		$n += s~^import \{(?=[^}]*\binjectLocale\b)~import { Picture,~m;
		$n += s{imports: \[\n}{imports: [\n    Picture,\n};
		END {
			if ($n != 2) { warn "Start page: Picture import or component registration anchor missing\n"; exit 1 }
		}
	' "$start".ts
	printf '<bx-picture key="home-hero" [priority]="true" />\n' | cat - "$start".html >"$start".html.new
	mv "$start".html.new "$start".html
	customise_page
	[ "$CONFORMANCE_PROFILE" != acme-shop ] || customise_claim
	# A module of its own uses only build-out paths, so the starter guard stays green.
	customise_modules
	# Encoding the full schema exceeds 128 MB. Match OpenApiTest for this process only.
	if [ "$CONFORMANCE_PROFILE" = german-legal ]; then
		. "$CONF/german-legal.sh"
		customise_german_legal
		customise_header_and_blog
	fi
	mkdir -p docs/project/api
	# Release the container compiler's memory before building the schema under the CLI memory limit.
	(
		cd backend
		php bin/console cache:warmup --env=test --no-debug
		php -d memory_limit=512M bin/console api:openapi:export --env=test --no-debug --output=../docs/project/api/openapi.json
	)
	git add -A
	git commit -qm 'chore: conformance customisation profile'
}
step profile bash -c "$(declare -f customise_contact customise_page customise_claim customise_modules profile); profile"
[ "$failed" -eq 0 ] || { summary; exit 1; }
if [ "$only" = profile ]; then
	summary
	[ "$keep" -eq 1 ] || rm -rf "$WORK"
	exit 0
fi

# ---- 3. the leak checks and the suites -----------------------------------------------------------------------------------
# The PHPUnit test of the leaks lives in the build-out's own test folder (tests/Project) and runs with the rest of PHPUnit as well.
write_leak_test() {
	mkdir -p backend/tests/Project/Conformance
	cat >backend/tests/Project/Conformance/BuildOutLeaksTest.php <<'PHP'
<?php

declare(strict_types=1);

namespace App\Tests\Project\Conformance;

use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Bundle\FrameworkBundle\Test\MailerAssertionsTrait;
use Symfony\Component\Mime\Email;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

/**
 * Build-out conformance (#1146): starter defaults that must not leak into a build-out. Generated by bin/build-out-conformance.sh.
 * A freshly seeded settings row carries no starter theme seeds (#1143); the operator mail
 * rendered from that row uses the build-out's e-mail tokens (text colour; the primary no longer paints the mail, #1366) (#1132, #1140), not a starter colour.
 */
final class BuildOutLeaksTest extends KernelTestCase
{
    use MailerAssertionsTrait;

    public function testAFreshlySeededSettingsRowHasNoStarterThemeSeeds(): void
    {
        $settings = $this->seed();

        self::assertNull($settings->themePrimary, 'The seeder writes a starter primary seed that overrides the build-out brand.');
        self::assertNull($settings->themeSecondary, 'The seeder writes a starter secondary seed that overrides the build-out brand.');
        self::assertNull($settings->themeTertiary, 'The seeder writes a starter tertiary seed that overrides the build-out brand.');
    }

    public function testAnOperatorMailOfASeededRowUsesTheBuildOutTokenPrimary(): void
    {
        $container = self::getContainer();
        $this->seed();
        $brand = ($container->get(SiteBrandReader::class))();
        self::assertNotNull($brand);
        $branding = new BrandingSnapshot($brand->siteName, $brand->defaultLocale, $brand->locales, $brand->themePrimary, $brand->themeSecondary, $brand->themeTertiary);
        $message = MailWorker::queue($container, branding: $branding);
        $dispatcher = $container->get(EventDispatcherInterface::class);
        self::assertInstanceOf(EventDispatcherInterface::class, $dispatcher);
        MailWorker::handler($container, new RecordingTransport([RecordingTransport::ACCEPT], $dispatcher))($message);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());

        $email = self::getMailerMessage();
        self::assertInstanceOf(Email::class, $email);
        $tokens = json_decode((string) file_get_contents(\dirname(__DIR__, 4) . '/design/tokens.email.json'), true, 8, \JSON_THROW_ON_ERROR);
        self::assertIsArray($tokens);
        $primary = $tokens['colors']['primary'] ?? null;
        self::assertSame('#334861', $primary, 'tokens.email.json does not carry the build-out primary of the profile (dark primary role, tone 30).');
        // The mail no longer paints the primary itself (#1366: logo header, no top border, links in the text colour); the build-out
        // tokens reach the mail through the text colour of the layout, which the profile's neutral seed moves away from the starter's.
        $onSurface = $tokens['colors']['on-surface'] ?? null;
        self::assertIsString($onSurface);
        self::assertNotSame('#201b14', $onSurface, 'tokens.email.json still carries the starter text colour.');
        self::assertEmailHtmlBodyContains($email, 'color:' . $onSurface, 'The mail does not use the build-out token text colour.');
        foreach (['#0f766e', '#b45309', '#4f46e5', '#9a4600'] as $starter) {
            self::assertEmailHtmlBodyNotContains($email, $starter, 'A starter colour reaches the build-out mail.');
        }
    }

    private function seed(): Settings
    {
        $container = self::getContainer();
        $em = $container->get(EntityManagerInterface::class);
        self::assertInstanceOf(EntityManagerInterface::class, $em);
        $existing = $em->find(Settings::class, 1);
        if ($existing instanceof Settings) {
            $em->remove($existing);
            $em->flush();
        }
        $seeder = $container->get(SettingsSeeder::class);
        self::assertInstanceOf(SettingsSeeder::class, $seeder);
        $seeder->seed();
        $em->clear();
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);

        return $settings;
    }
}
PHP
	# A project test that needs a starter module in the state the project file configures (#2111): the kernel of the test
	# environment gives the starter's state; the recipe of UPGRADING.md replaces the gate by one built from StarterModules::configured().
	cat >backend/tests/Project/Conformance/ModuleStateTest.php <<'PHP'
<?php

declare(strict_types=1);

namespace App\Tests\Project\Conformance;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\StarterModules;
use Psr\Log\NullLogger;

final class ModuleStateTest extends ApiTestCase
{
    protected static ?bool $alwaysBootKernel = true;

    public function testAProjectTestGetsTheConfiguredStateOfAStarterModuleTheDocumentedWay(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $request = ['json' => ['email' => 'visitor@example.invalid']];
        $container = self::getContainer();
        $container->set(ModuleGate::class, new ModuleGate(StarterModules::configured(), $container->get(ModuleStates::class), new NullLogger()));
        self::assertSame(404, $client->request('POST', '/api/newsletter/subscribe', $request)->getStatusCode(), 'The project file switches the newsletter off.');
    }
}
PHP
	git add -A
	git commit -qm 'chore: conformance leak test'
}
step leak-test-setup bash -c "$(declare -f write_leak_test); set -e; write_leak_test"

critical_suites() { grep -v '^[[:space:]]*#' "$ROOT/bin/tests/critical.txt" | grep -v '^[[:space:]]*$' | tr '\n' ' '; }

# The upgrade path of a build-out whose settings row was seeded the old way (seven languages, starter theme seeds): the commands
# of the starter's upgrade notes bring it in line, and the content set loads on top (dev environment, a throwaway SQLite file).
upgrade_path() {
	set -e
	cd backend
	export APP_ENV=dev APP_DEBUG=0 DB=sqlite LOCK_DSN=flock APP_SECRET=conformance-secret-0123456789ab MAILER_DSN=null://null MAIL_SINK_DSN=null://null
	export DATABASE_URL="sqlite:///$WORK/upgrade.sqlite"
	rm -f "$WORK/upgrade.sqlite"
	php bin/console doctrine:migrations:migrate --no-interaction
	php "$CONF/upgrade-path.php" seed-old
	php bin/console app:seed
	php bin/console app:settings:sync-locales
	php bin/console app:settings:reset-starter-theme
	php "$CONF/upgrade-path.php" synced
	php bin/console app:fixtures acme-shop --force
	php "$CONF/upgrade-path.php" loaded
	# The same build-out set that full CI jobs load must leave a runnable full selection (#1625).
	E2E_CONTENT_SET=acme-shop "$OUT/.gitea/scripts/e2e-smoke-settings.sh" validate
	node "$CONF/e2e-selection.mjs" "$OUT/frontend" full
	if [ "$CONFORMANCE_PROFILE" = german-legal ]; then
		node "$CONF/e2e-selection.mjs" "$OUT/frontend" project
	fi
	# One enabled language (#2136): the prepare step of the content-v4 job must pass where the project offers fewer languages than
	# the fixture knows (the German-legal profile offers 'de' only); the fixture then skips the other default languages and names them.
	if [ "$CONFORMANCE_PROFILE" = german-legal ] && [ -z "${CONFORMANCE_SECOND_LOCALE:-}" ]; then
		export DATABASE_URL="sqlite:///$WORK/content-v4.sqlite"
		rm -f "$WORK/content-v4.sqlite"
		php bin/console doctrine:migrations:migrate --no-interaction
		. "$OUT/docker/php/content-model.sh"
		trap 'APP_CONTENT_MODEL=v3 content_model_apply "$OUT"; php bin/console cache:clear' EXIT
		APP_CONTENT_MODEL=v4 content_model_apply "$OUT"
		php bin/console cache:clear
		set -o pipefail
		php bin/console app:content:fixture | tee "$WORK/content-v4-fixture.out"
		grep -q 'V4 fixture loaded: /de, /de/referenzen\.' "$WORK/content-v4-fixture.out"
		grep -q 'Skipped the default fixture languages: en, fr\.' "$WORK/content-v4-fixture.out"
	fi
}
# Starter modules the build-out switches off (module-services/backend/config/project/modules.yaml, #2111): the starter's own
# backend suite below runs green on them (the test environment pins the starter modules), and outside the test environment
# the application honours the project's file, so the module really is off.
module_off_dev() {
	set -e
	cd backend
	export APP_ENV=dev APP_DEBUG=0 DB=sqlite LOCK_DSN=flock APP_SECRET=conformance-secret-0123456789ab MAILER_DSN=null://null MAIL_SINK_DSN=null://null
	export DATABASE_URL="sqlite:///$WORK/module-off.sqlite"
	php bin/console debug:container --parameter=app.modules --format=json |
		jq -e '."app.modules" | .newsletter.available == false and .statistics.default == false and .contact.available == true' >/dev/null
	php bin/console doctrine:migrations:migrate --no-interaction
	php bin/console app:seed
	php "$CONF/public-data-endpoints.php"
}
export WORK OUT
if wanted module-off-dev; then
	step module-off-dev bash -c "$(declare -f module_off_dev); module_off_dev"
	# This report is a conformance result, so expose it in successful job output as well as the step log.
	if [ "${results[${#results[@]}-1]}" = green ]; then cat "$LOGS/module-off-dev.log"; fi
fi
if wanted upgrade-path; then step upgrade-path bash -c "$(declare -f upgrade_path); upgrade_path"; fi
if wanted backend-tests; then
	step backend-tests env DB=sqlite BACKEND_TEST_TIER=full BACKEND_TEST_PARALLEL=auto bin/check/backend-test.sh
fi
if wanted leak-seeded-settings; then
	step leak-seeded-settings env DB=sqlite bash -c 'cd backend && php vendor/bin/phpunit --testsuite Project'
fi
if wanted jest; then step jest bash -c 'cd frontend && corepack yarn test'; fi
if wanted shell-conformance; then
	step shell-conformance bash -c 'cd frontend && corepack yarn jest apps/public/src/app/layout/shell-conformance.spec.ts --runInBand'
fi
if wanted eslint; then step eslint bash -c 'cd frontend && corepack yarn eslint .'; fi
if wanted test-tools; then step test-tools bash -c 'cd frontend && corepack yarn test:tools'; fi
if wanted build-admin; then step build-admin bash -c 'cd frontend && corepack yarn build:admin'; fi
if wanted build-public; then step build-public bash -c 'cd frontend && corepack yarn build:public'; fi
# Bound the whole suite, including any SSR servers left by the test runner.
ssr_smoke() {
	python3 - "$1" <<'PY'
import os
import signal
import subprocess
import sys

limit = int(sys.argv[1])
process = None
interrupted = None

def stop(signum, frame):
    global interrupted
    interrupted = 128 + signum
    if process is not None:
        sys.exit(interrupted)

signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)
try:
    process = subprocess.Popen(["corepack", "yarn", "ssr:smoke"], cwd="frontend", start_new_session=True)
    if interrupted:
        sys.exit(interrupted)
    sys.exit(process.wait(timeout=limit))
except subprocess.TimeoutExpired:
    print(f"ERROR: ssr-smoke timed out after {limit} s. Stopping the runner and SSR servers.", file=sys.stderr)
    sys.exit(124)
finally:
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    if process is not None:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait()
PY
}
if wanted ssr-smoke; then
	# Outside CI a gate wait is also silent until step prints its result. Respect shorter configured limits.
	smoke_wait=${RESOURCE_GATE_MAX_WAIT:-120}
	if [ "$smoke_wait" -gt 120 ]; then smoke_wait=120; fi
	RESOURCE_GATE_MAX_WAIT=$smoke_wait step ssr-smoke ssr_smoke 300
fi
if wanted ssr-locales; then step ssr-locales bash -c 'cd frontend && corepack yarn ssr:locales'; fi
if wanted site-check; then step site-check node "$CONF/site-check.mjs" "$OUT/frontend"; fi
if wanted critical-shell-suites; then
	# shellcheck disable=SC2046
	step critical-shell-suites env TEST_JOBS=auto STARTER_UPSTREAM_URL='' bash bin/tests/run.sh \
		$(critical_suites) build-out-simulation e2e-capacity resource-wrappers
fi
if wanted starter-guard; then step starter-guard env STARTER_UPSTREAM_URL='' bin/starter-check.sh; fi

summary
if [ "$failed" -eq 0 ] && [ "$keep" -eq 0 ]; then rm -rf "$WORK"; fi
[ "$failed" -eq 0 ]
