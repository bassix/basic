#!/bin/bash
# Checks tools, capabilities and mandatory configuration of the developer machine (plan/10-foundation/10-tooling.md, R-10-20, AK-10-06).
# Usage: bin/doctor.sh (`make doctor`); exit 0 only if everything is fine, otherwise 1.
# Output per line:
#   OK   <name> <version> [<capabilities>]
#   MISSING <name>: <command to install or set up>
#   DEVIATION <name>: <actual> instead of <expected> (<hint>)
#   SKIPPED <names>: <reason>
# The tools and tokens of the software factory (tea, codex, ollama, GITEA_TOKEN, GITEA_TOKEN_CODEX) are checked when GITEA_URL is set.
# Without it they are named in one SKIPPED line; a token without the address is a deviation, so that no check goes missing unnoticed.
# Tools are detected only via `command -v` and the call on PATH (no absolute paths); the repository root directory
# comes from BASIC_ROOT (lib/common.sh), the version pins from BASIC_ROOT/.tool-versions (asdf format: php 8.5, nodejs 24).
# Checks nothing that only Docker needs. Never prints the value of a secret: for tokens it only checks whether they are set.
set -u

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"

OK_COUNT=0
MISSING_COUNT=0
DEVIATION_COUNT=0
ESC=$(printf '\033')
TOOL_VERSION=''
PROBE_OUT=''
PROBE_RC=0
PHP_MODULES=''
# 1: this checkout works with a Gitea server and the agents (#1997).
FACTORY=0
[ -z "$(env_value GITEA_URL)$(env_value GITEA_TOKEN)$(env_value GITEA_TOKEN_CODEX)" ] || FACTORY=1

case "${1:-}" in
-h | --help)
	sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'
	exit 0
	;;
'') ;;
*) die_with 2 "unknown option '$1' (usage: bin/doctor.sh)" ;;
esac

report_ok() {
	OK_COUNT=$((OK_COUNT + 1))
	printf 'OK   %s\n' "$*"
}

# report_missing <name> <command>
report_missing() {
	MISSING_COUNT=$((MISSING_COUNT + 1))
	printf 'MISSING %s: %s\n' "$1" "$2"
}

# report_deviation <name> <actual> <expected> <hint>
report_deviation() {
	DEVIATION_COUNT=$((DEVIATION_COUNT + 1))
	printf 'DEVIATION %s: %s instead of %s (%s)\n' "$1" "$2" "$3" "$4"
}

section() {
	printf '\n== %s\n' "$1"
}

# probe <command> [arguments…] sets PROBE_OUT (stdout and stderr without ANSI escapes) and PROBE_RC.
# Stdin is closed so that no tool waits for input.
probe() {
	PROBE_OUT=$("$@" 2>&1 </dev/null)
	PROBE_RC=$?
	PROBE_OUT=$(printf '%s' "$PROBE_OUT" | sed "s/${ESC}\[[0-9;]*[A-Za-z]//g")
}

# first_version <text> prints the first version number (a.b or a.b.c) in the text.
first_version() {
	printf '%s\n' "$1" | grep -oE '[0-9]+\.[0-9]+(\.[0-9]+)*' | head -n 1
}

major() {
	printf '%s' "${1#v}" | cut -d. -f1
}

major_minor() {
	printf '%s' "${1#v}" | cut -d. -f1,2
}

# pinned_version <key> prints the pin from .tool-versions (empty if the file or entry is missing).
pinned_version() {
	[ -f "$BASIC_ROOT/.tool-versions" ] || return 0
	awk -v key="$1" '$1 == key { print $2; exit }' "$BASIC_ROOT/.tool-versions"
}

# detect <name> <command if the tool is missing> [version-argument…] sets TOOL_VERSION.
# Reports MISSING (not on PATH) or DEVIATION (not runnable) and then returns 1.
detect() {
	local name=$1 hint=$2
	shift 2
	TOOL_VERSION=''
	if ! command -v "$name" >/dev/null 2>&1; then
		report_missing "$name" "$hint"
		return 1
	fi
	probe "$name" "$@"
	TOOL_VERSION=$(first_version "$PROBE_OUT")
	if [ "$PROBE_RC" -ne 0 ] && [ -z "$TOOL_VERSION" ]; then
		report_deviation "$name" "not runnable" "runnable" "$hint"
		return 1
	fi
	TOOL_VERSION=${TOOL_VERSION:-unknown}
	return 0
}

# check_simple <name> <command if the tool is missing> [version-argument…] (default --version)
check_simple() {
	local name=$1 hint=$2
	shift 2
	[ $# -gt 0 ] || set -- --version
	if detect "$name" "$hint" "$@"; then
		report_ok "$name" "$TOOL_VERSION"
	fi
	return 0
}

has_php_module() {
	printf '%s\n' "$PHP_MODULES" | grep -qix "$1"
}

check_php() {
	local want hint ext caps='' gd_missing='' gd_info problems=0
	want=$(pinned_version php)
	hint="brew install php${want:+@$(major_minor "$want")}"
	detect php "$hint" --version || return 0
	if [ -n "$want" ] && [ "$(major_minor "$TOOL_VERSION")" != "$(major_minor "$want")" ]; then
		report_deviation php "$TOOL_VERSION" "$want" "$hint; pinned in .tool-versions; found: $(command -v php)"
		problems=$((problems + 1))
	fi
	PHP_MODULES=$(php -m 2>/dev/null </dev/null)
	if has_php_module gd; then
		gd_info=$(php -r 'echo json_encode(gd_info());' 2>/dev/null </dev/null)
		printf '%s' "$gd_info" | grep -qF '"WebP Support":true' || gd_missing='WebP'
		printf '%s' "$gd_info" | grep -qF '"AVIF Support":true' || gd_missing="${gd_missing:+$gd_missing and }AVIF"
		if [ -n "$gd_missing" ]; then
			report_deviation php/gd "without $gd_missing" "WebP and AVIF" "brew reinstall php; found: $(command -v php)"
			problems=$((problems + 1))
		else
			caps='gd(webp,avif)'
		fi
	else
		report_missing php/gd "brew reinstall php"
		problems=$((problems + 1))
	fi
	for ext in pdo_sqlite intl mbstring sodium pcntl posix imap; do
		if has_php_module "$ext"; then
			caps="$caps $ext"
		elif [ "$ext" = imap ]; then
			report_missing php/imap "pecl install imap"
			problems=$((problems + 1))
		else
			report_missing "php/$ext" "brew reinstall php"
			problems=$((problems + 1))
		fi
	done
	if [ "$problems" -eq 0 ]; then
		report_ok php "$TOOL_VERSION [${caps# }]"
	fi
}

check_node() {
	local want hint
	want=$(pinned_version nodejs)
	hint="brew install node${want:+@$(major "$want")}"
	if detect node "$hint" --version; then
		if [ -n "$want" ] && [ "$(major "$TOOL_VERSION")" != "$(major "$want")" ]; then
			report_deviation node "$TOOL_VERSION" "$want" "$hint, then brew link --overwrite --force node@$(major "$want"); pinned in .tool-versions; found: $(command -v node)"
		else
			report_ok node "$TOOL_VERSION"
		fi
	fi
	check_simple npm "$hint" --version
}

# vips_pattern <format> prints the line start in `vips --vips-config` (switch "<format> load/save … : true").
vips_pattern() {
	case "$1" in
	webp) printf 'webp load/save' ;;
	jpeg) printf 'jpeg load/save' ;;
	png) printf 'png load/save' ;;
	svg) printf 'svg load' ;;
	esac
}

check_vips() {
	local config fmt missing=''
	detect vips "brew install vips" --version || return 0
	config=$(vips --vips-config 2>/dev/null </dev/null)
	for fmt in webp jpeg png svg; do
		printf '%s\n' "$config" | grep -qiE "^$(vips_pattern "$fmt").*: true" || missing="${missing:+$missing, }$fmt"
	done
	if [ -n "$missing" ]; then
		report_deviation vips "without $missing" "webp, jpeg, png, svg" "brew reinstall vips"
	else
		report_ok vips "$TOOL_VERSION [webp,jpeg,png,svg]"
	fi
}

check_ffmpeg() {
	local encoders enc missing=''
	detect ffmpeg "brew install ffmpeg" -version || return 0
	encoders=$(ffmpeg -hide_banner -encoders 2>/dev/null </dev/null)
	for enc in libx264 aac; do
		printf '%s\n' "$encoders" | grep -qE "^[[:space:]]*[VAS][.A-Z]*[[:space:]]+$enc[[:space:]]" || missing="${missing:+$missing, }$enc"
	done
	if [ -n "$missing" ]; then
		report_deviation ffmpeg "without $missing" "libx264, aac" "brew reinstall ffmpeg"
	else
		report_ok ffmpeg "$TOOL_VERSION [libx264,aac]"
	fi
	check_simple ffprobe "brew install ffmpeg" -version
}

# check_ollama: `ollama --version` names server and client separately; the client (the installed tool) is authoritative.
check_ollama() {
	local version
	if ! command -v ollama >/dev/null 2>&1; then
		report_missing ollama "brew install ollama"
		return 0
	fi
	probe ollama --version
	version=$(printf '%s\n' "$PROBE_OUT" | sed -n 's/.*client version is \([0-9][0-9.]*\).*/\1/p' | head -n 1)
	[ -n "$version" ] || version=$(first_version "$PROBE_OUT")
	if [ -z "$version" ] && [ "$PROBE_RC" -ne 0 ]; then
		report_deviation ollama "not runnable" "runnable" "brew install ollama"
		return 0
	fi
	report_ok ollama "${version:-unknown}"
}

check_tools() {
	section "Tools and capabilities (R-10-20)"
	check_php
	check_simple composer "brew install composer" --version
	check_node
	if command -v symfony >/dev/null 2>&1; then
		check_simple symfony "brew install symfony-cli/tap/symfony-cli" version
	else
		echo "OPTIONAL symfony: brew install symfony-cli/tap/symfony-cli (dev-native uses php -S)"
	fi
	if command -v smtp4dev >/dev/null 2>&1; then
		echo "OPTIONAL smtp4dev: available"
	else
		echo 'OPTIONAL smtp4dev: dotnet tool install --global Rnwood.Smtp4dev; or make up ARGS="--mode minimal"'
	fi
	check_vips
	check_ffmpeg
	check_simple gitleaks "brew install gitleaks" version
	check_simple jq "brew install jq" --version
	[ "$FACTORY" = 0 ] || check_simple tea "brew install tea" --version
	check_simple git "brew install git" --version
}

check_extra_tools() {
	section "Check and agent tools (design alignment #2)"
	check_simple markdownlint-cli2 "brew install markdownlint-cli2" --help
	check_simple lychee "brew install lychee" --version
	if [ "$FACTORY" = 1 ]; then
		check_simple codex "brew install --cask codex" --version
		check_ollama
	fi
	check_simple curl "brew install curl" --version
	check_simple make "xcode-select --install" --version
}

check_config() {
	local key pin_php pin_node base
	section "Configuration"
	if command -v git >/dev/null 2>&1 && git -C "$BASIC_ROOT" config --local --get-all merge.ours.driver >/dev/null 2>&1; then
		report_deviation merge.ours.driver 'set in repository configuration (can silently discard project changes)' \
			'unset outside starter updates' 'git config --unset merge.ours.driver'
	fi
	pin_php=$(pinned_version php)
	pin_node=$(pinned_version nodejs)
	if [ -n "$pin_php" ] && [ -n "$pin_node" ]; then
		report_ok .tool-versions "php $pin_php, nodejs $pin_node"
	else
		report_missing .tool-versions "create the file in the repository root with the lines 'php 8.5' and 'nodejs 24'"
	fi
	if [ -f "$BASIC_ROOT/.env" ]; then
		report_ok .env present
	else
		report_missing .env "make setup creates it for your own computer (on a server: docs/go-live.md)"
	fi
	if [ "$FACTORY" = 0 ]; then
		echo "SKIPPED tea, codex, ollama, GITEA_TOKEN, GITEA_TOKEN_CODEX: GITEA_URL is empty; they are optional and serve only the software factory (docs/setup/git-gitea.md)"
	elif [ -z "$(env_value GITEA_URL)" ]; then
		report_deviation GITEA_URL "empty although a Gitea token is set" "the address of the Gitea server" "enter it in .env; there is no default since v3.12.0"
	fi
	for key in GITEA_TOKEN GITEA_TOKEN_CODEX; do
		[ "$FACTORY" = 1 ] || break
		if [ -n "$(env_value "$key")" ]; then
			report_ok "$key" set
		else
			report_missing "$key" "enter a value in .env (not empty; for setup see docs/tooling.md)"
		fi
	done
	# Production serves https: mail links and the CSP origin come from APP_PUBLIC_BASE_URL. Plain http is accepted only for
	# a loopback host (the native development stack).
	base=$(env_value APP_PUBLIC_BASE_URL)
	if [ -n "$base" ]; then
		case "$base" in
		https://*) report_ok APP_PUBLIC_BASE_URL "https" ;;
		http://localhost | http://localhost[:/]* | http://127.0.0.1 | http://127.0.0.1[:/]* | 'http://[::1]' | 'http://[::1]'[:/]*) report_ok APP_PUBLIC_BASE_URL "http on a loopback host (development only)" ;;
		*) report_deviation APP_PUBLIC_BASE_URL "a non-https address" "an https:// address" "production serves https; plain http is for localhost only" ;;
		esac
	fi
	# Token mix-up: working identity (claude-bot) and reviewer (codex-bot) need different tokens; comparison only.
	if [ -n "$(env_value GITEA_TOKEN)" ] && [ "$(env_value GITEA_TOKEN)" = "$(env_value GITEA_TOKEN_CODEX)" ]; then
		report_deviation "GITEA_TOKEN/GITEA_TOKEN_CODEX" "same value" "different tokens" "enter claude-bot and codex-bot, docs/tooling.md"
	fi
}

# launch_mail_check exports the mail configuration of .env for exactly one php process and replaces itself with it.
# APP_ENV is always prod: .env configures the Compose stack, whose php and worker run prod whatever .env says, so an
# empty or null:// MAILER_DSN is a deviation there (R-95-54).
launch_mail_check() {
	local key
	export DB=sqlite APP_DEBUG=0 APP_ENV=prod DOCKER_MODE=prod
	for key in APP_SECRET SECRETS_KEY MAILER_DSN MAIL_FROM_ADDRESS MAIL_BOUNCE_ADDRESS MAIL_PUBLIC_REPLY_ADDRESS MAIL_CLAIM_TIMEOUT; do
		export "$key=$(env_value "$key")"
	done
	exec php -d display_errors=stderr "$BASIC_ROOT/backend/bin/console" app:mail:check --environment-only --no-interaction --no-ansi
}

# check_mail validates MAILER_DSN, the MAIL_* address roles and MAIL_CLAIM_TIMEOUT of .env with the backend's own
# command (R-95-54, R-31-14). The values travel only through the environment of that process; the command names the
# offending variable and never prints a value. Only the command's notices and verdict are shown because the first run of a fresh prod
# cache may print log records before it.
check_mail() {
	local message
	section "Mail configuration"
	echo 'OPTIONAL newsletter: sign-up is hidden without a ready, unpaused SMTP account or while sending is held; mail settings: /admin/email/settings'
	if [ ! -f "$BASIC_ROOT/backend/bin/console" ]; then
		echo "OPTIONAL app:mail:check: backend/ is not checked out"
		return
	fi
	if [ ! -d "$BASIC_ROOT/backend/vendor" ]; then
		report_missing app:mail:check "cd backend && composer install (the mail configuration check needs the installed backend)"
		return
	fi
	# probe runs the launcher in a command substitution, so the exports stay in that subshell; no value ever becomes a
	# process argument (shell builtins only, then exec).
	probe launch_mail_check
	printf '%s\n' "$PROBE_OUT" | grep '^Mail configuration notice: ' || true
	message=$(printf '%s\n' "$PROBE_OUT" | grep -m1 '^Mail configuration OK: ' || true)
	if [ "$PROBE_RC" -eq 0 ] && [ -n "$message" ]; then
		report_ok app:mail:check "${message#Mail configuration OK: }"
	else
		message=$(printf '%s\n' "$PROBE_OUT" | grep -m1 '^Mail configuration invalid: ' || printf 'app:mail:check exited with %s' "$PROBE_RC")
		report_deviation app:mail:check "${message#Mail configuration invalid: }" "a valid mail configuration" "fix the variable in .env, see docs/docker.md and .env.dist"
	fi
}

# check_email_tokens validates design/tokens.email.json with the rule shared with yarn tokens:build and the mail runtime
# (frontend/tools/tokens/email-rules.mjs); a missing or invalid file fails every mail as mail_tokens_invalid.
check_email_tokens() {
	local file="$BASIC_ROOT/design/tokens.email.json" rules="$BASIC_ROOT/frontend/tools/tokens/email-rules.mjs"
	section "E-mail tokens"
	if [ ! -f "$rules" ] || ! command -v node >/dev/null 2>&1; then
		echo "OPTIONAL e-mail tokens: node or the token tools are not available"
		return
	fi
	if [ ! -f "$file" ]; then
		report_missing design/tokens.email.json "cd frontend && yarn tokens:build (mails fail as mail_tokens_invalid without it)"
		return
	fi
	probe node --input-type=module -e 'import { readFileSync } from "node:fs"; import { pathToFileURL } from "node:url"; const { emailTokenProblem } = await import(pathToFileURL(process.argv[1]).href); let p; try { p = emailTokenProblem(JSON.parse(readFileSync(process.argv[2], "utf8"))); } catch { p = "not valid JSON"; } if (p) { console.log(p); process.exit(1); }' "$rules" "$file"
	if [ "$PROBE_RC" -eq 0 ]; then
		report_ok design/tokens.email.json "valid"
	else
		report_deviation design/tokens.email.json "$PROBE_OUT" "a valid e-mail token set" "cd frontend && yarn tokens:build"
	fi
}

printf 'Checking developer machine for %s\n' "$BASIC_ROOT"
check_tools
check_extra_tools
check_config
check_mail
check_email_tokens

printf '\nSummary: %s OK, %s MISSING, %s DEVIATION\n' "$OK_COUNT" "$MISSING_COUNT" "$DEVIATION_COUNT"
if [ "$MISSING_COUNT" -eq 0 ] && [ "$DEVIATION_COUNT" -eq 0 ]; then
	echo "All tools, capabilities and mandatory settings are fine."
	exit 0
fi
echo "Follow-up needed: work through the MISSING and DEVIATION lines above, then run make doctor again."
exit 1
