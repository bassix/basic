#!/bin/bash
# Self-test for bin/doctor.sh (plan/10-foundation/10-tooling.md, R-10-20, R-10-16).
# All tools are stubs in a temp directory; PATH consists only of the stub directory, a directory with jq and git
# (only if /usr/bin:/bin does not contain them) and /usr/bin:/bin. This way the machine's real tools (lychee, php …) are never found.
# The repository root directory (.env, .tool-versions, git configuration) is a separate temp directory per case (BASIC_ROOT).
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

DOCTOR="$T_ROOT/bin/doctor.sh"
STUBS="$T_DIR/stubs"
BASE="$T_DIR/base"
ROOT="$T_DIR/root"
SECRET='secret-test-value-4711'
ESC=$(printf '\033')

# write_stub <directory> <name> <script-body>
write_stub() {
	mkdir -p "$1"
	printf '#!/bin/bash\n%s\n' "$3" >"$1/$2"
	chmod +x "$1/$2"
}

# assert_no_line <regex> <description> checks that no line of the output (T_OUT) matches the regular expression.
assert_no_line() {
	if grep -qE -- "$1" "$T_OUT" 2>/dev/null; then
		fail "$2" "Line '$(grep -E -- "$1" "$T_OUT" | head -n 1)' unexpected"
	else
		pass "$2"
	fi
}

# make_stubs <directory> creates all tools with fixed outputs; STUB_* variables control deviations at runtime.
make_stubs() {
	local dir=$1
	write_stub "$dir" php '
case "${1:-}" in
--version | -v) echo "PHP ${STUB_PHP_VERSION:-8.5.12} (cli) (built: Oct 19 2026 17:02:46) (NTS)" ;;
-m)
	echo "[PHP Modules]"
	for m in ${STUB_PHP_MODULES:-Core ctype gd intl mbstring pdo_sqlite sodium pcntl posix imap}; do echo "$m"; done
	echo
	echo "[Zend Modules]"
	;;
-r) printf "{\"GD Version\":\"2.3.3\",\"JPEG Support\":true,\"WebP Support\":%s,\"AVIF Support\":%s}" "${STUB_PHP_WEBP:-true}" "${STUB_PHP_AVIF:-true}" ;;
-d)
	# bin/console app:mail:check: the DSN and the sender must arrive through the environment, never as arguments.
	case "$*" in *"$MAILER_DSN"*|*"${STUB_SECRET:-no-secret-configured}"*) echo "stub: a mail value was passed as an argument" >&2; exit 2 ;; esac
	case "$(ps -o command= -p "$PPID" 2>/dev/null)" in *"${STUB_SECRET:-no-secret-configured}"*) echo "stub: the launcher carries a secret in its arguments" >&2; exit 2 ;; esac
	[ -n "${MAILER_DSN:-}" ] && [ -n "${MAIL_FROM_ADDRESS:-}" ] && [ "${APP_ENV:-}" = prod ] || { echo "stub: mail environment incomplete (APP_ENV=${APP_ENV:-unset})" >&2; exit 2; }
	if [ "${STUB_MAIL_CHECK:-ok}" = ok ]; then
		echo "Mail configuration OK: transport smtp, sender address set, claim timeout 600 s."
	else
		printf "\033[37;41mMail configuration invalid: MAILER_DSN must be an smtp://, smtps:// or sendmail:// DSN (empty and null:// are refused in prod).\033[0m\n"
		exit 1
	fi
	;;
esac'
	write_stub "$dir" env 'case "$*" in *"${STUB_SECRET:-no-secret-configured}"*) echo "stub env: a secret reached the process arguments" >&2; exit 2 ;; esac; exec /usr/bin/env "$@"'
	write_stub "$dir" composer 'echo "Composer version 2.10.3 2026-08-27 13:34:23"'
	write_stub "$dir" node 'echo "v${STUB_NODE_VERSION:-24.22.1}"'
	write_stub "$dir" npm 'echo "11.20.0"'
	write_stub "$dir" symfony 'printf "Symfony CLI version \033[33m5.22.2\033[39m (c) 2021-2026 Fabien Potencier\n"'
	write_stub "$dir" vips '
case "${1:-}" in
--version) echo "vips-8.18.7" ;;
--vips-config)
	echo "enable debug: false"
	echo "JPEG load/save with libjpeg: true"
	echo "JPEG2000 load/save with libopenjp2: true"
	echo "PNG load/save with libpng: true"
	echo "WebP load/save with libwebp: ${STUB_VIPS_WEBP:-true}"
	echo "SVG load with librsvg-2.0: true"
	;;
esac'
	write_stub "$dir" ffmpeg '
case "${1:-}" in
-version) echo "ffmpeg version 9.0.2 Copyright (c) 2000-2026 the FFmpeg developers" ;;
-hide_banner)
	echo "Encoders:"
	for e in ${STUB_FFMPEG_ENCODERS:-libx264 aac}; do echo " V....D $e               stub encoder (codec $e)"; done
	echo " A..... aac_at               aac (AudioToolbox) (codec aac)"
	;;
esac'
	write_stub "$dir" ffprobe 'echo "ffprobe version 9.0.2 Copyright (c) 2007-2026 the FFmpeg developers"'
	write_stub "$dir" gitleaks 'echo "8.30.1"'
	write_stub "$dir" tea 'printf "Version: \033[1m0.16.0\033[0m\tgolang: 1.27.1\n"'
	write_stub "$dir" markdownlint-cli2 'echo "markdownlint-cli2 v0.24.0 (markdownlint v0.42.0)"'
	write_stub "$dir" lychee 'echo "lychee 0.24.2"'
	write_stub "$dir" codex 'echo "codex-cli 0.164.0"'
	write_stub "$dir" ollama 'echo "ollama version is 0.40.9"; echo "Warning: client version is 0.40.10" >&2'
	write_stub "$dir" curl 'echo "curl 8.7.1 (x86_64-apple-darwin25.0) libcurl/8.7.1 (SecureTransport)"'
	write_stub "$dir" make 'echo "GNU Make 3.81"'
}

# make_base: link jq and git only if /usr/bin:/bin does not provide them (Linux CI, older macOS).
make_base() {
	local tool path
	mkdir -p "$BASE"
	for tool in jq git; do
		if ! PATH=/usr/bin:/bin command -v "$tool" >/dev/null 2>&1; then
			path=$(command -v "$tool") || continue
			ln -s "$path" "$BASE/$tool"
		fi
	done
}

# make_root creates a repository root directory with complete configuration.
make_root() {
	rm -rf "$ROOT"
	mkdir -p "$ROOT"
	printf 'php 8.5\nnodejs 24\n' >"$ROOT/.tool-versions"
	printf 'GITEA_USER=basic\nGITEA_URL=https://git.example.org\nGITEA_TOKEN=%s\nGITEA_TOKEN_CODEX=%s\nAPP_ENV=prod\nMAILER_DSN=smtp://mailer:%s@mail.invalid:587\nMAIL_FROM_ADDRESS=noreply@example.com\n' "$SECRET" "${SECRET}-codex" "$SECRET" >"$ROOT/.env"
	mkdir -p "$ROOT/backend/bin" "$ROOT/backend/vendor"
	: >"$ROOT/backend/bin/console"
	GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git init -q "$ROOT" 2>/dev/null
}

# doctor [VAR=value…] runs bin/doctor.sh with an empty environment, restricted PATH and stubs ($STUB_DIR, default $STUBS).
doctor() {
	run env -i HOME="$T_DIR" PATH="${STUB_DIR:-$STUBS}:$BASE:/usr/bin:/bin" BASIC_ROOT="$ROOT" STUB_SECRET="$SECRET" \
		GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 "$@" /bin/bash "$DOCTOR"
}

make_stubs "$STUBS"
make_base

echo "== doctor: everything present"
make_root
doctor
assert_rc 0 "exit 0 when everything is present"
assert_contains "$T_OUT" "OK   php 8.5.12 [gd(webp,avif) pdo_sqlite intl mbstring sodium pcntl posix imap]" "php with version and capabilities"
assert_contains "$T_OUT" "OK   node 24.22.1" "node 24 matches the pin (major comparison)"
assert_contains "$T_OUT" "OK   vips 8.18.7 [webp,jpeg,png,svg]" "vips with formats"
assert_contains "$T_OUT" "OK   ffmpeg 9.0.2 [libx264,aac]" "ffmpeg with encoders"
for tool in composer npm symfony ffprobe gitleaks jq tea git markdownlint-cli2 lychee codex curl make; do
	assert_contains "$T_OUT" "OK   $tool " "OK line for $tool"
done
assert_contains "$T_OUT" "OK   tea 0.16.0" "tea: ANSI escapes removed, version detected"
assert_contains "$T_OUT" "OK   symfony 5.22.2" "symfony: ANSI escapes removed, version detected"
assert_contains "$T_OUT" "OK   ollama 0.40.10" "ollama: client version"
assert_contains "$T_OUT" "OK   .env present" ".env present"
assert_contains "$T_OUT" "OK   GITEA_TOKEN set" "GITEA_TOKEN set"
assert_contains "$T_OUT" "OK   GITEA_TOKEN_CODEX set" "GITEA_TOKEN_CODEX set"
assert_not_contains "$T_OUT" "core.hooksPath" "no hook configuration is checked"
assert_contains "$T_OUT" "OK   app:mail:check transport smtp, sender address set, claim timeout 600 s." "mail configuration checked with the backend command"
assert_contains "$T_OUT" "OPTIONAL newsletter: sign-up is hidden without a ready, unpaused SMTP account or while sending is held; mail settings: /admin/email/settings" "newsletter availability explained without making it mandatory"
assert_no_line "^MISSING " "no MISSING line"
assert_no_line "^DEVIATION " "no DEVIATION line"
assert_not_contains "$T_OUT" "$SECRET" "no secret value in the output"
assert_not_contains "$T_ERR" "$SECRET" "no secret value in stderr"
assert_not_contains "$T_OUT" "$ESC" "no ANSI escapes in the output"
assert_contains "$T_OUT" "Summary: 23 OK, 0 MISSING, 0 DEVIATION" "summary"

echo "== doctor: missing tool"
make_root
STUB_DIR="$T_DIR/stubs-without-lychee"
make_stubs "$STUB_DIR"
rm -f "$STUB_DIR/lychee"
doctor
assert_rc 1 "exit 1 when lychee is missing"
assert_contains "$T_OUT" "MISSING lychee: brew install lychee" "Homebrew command for lychee"
assert_contains "$T_OUT" "OK   markdownlint-cli2 " "remaining tools are still checked"
assert_contains "$T_OUT" "Summary: 22 OK, 1 MISSING, 0 DEVIATION" "summary counts MISSING"
rm -f "$STUB_DIR/ffprobe" "$STUB_DIR/symfony"
doctor
assert_contains "$T_OUT" "MISSING ffprobe: brew install ffmpeg" "Homebrew command for ffprobe"
assert_contains "$T_OUT" "OPTIONAL symfony:" "Symfony CLI is optional with PHP fallback"
assert_contains "$T_OUT" "OPTIONAL smtp4dev:" "mail sink availability is optional"
unset STUB_DIR

echo "== doctor: PHP capabilities"
make_root
doctor STUB_PHP_AVIF=false
assert_rc 1 "exit 1 when PHP lacks AVIF"
assert_contains "$T_OUT" "DEVIATION php/gd: without AVIF instead of WebP and AVIF" "gd without AVIF"
assert_not_contains "$T_OUT" "OK   php " "no OK line for php with a missing capability"
doctor STUB_PHP_AVIF=false STUB_PHP_WEBP=false
assert_contains "$T_OUT" "DEVIATION php/gd: without WebP and AVIF instead of WebP and AVIF" "gd without WebP and AVIF"
doctor "STUB_PHP_MODULES=Core gd intl mbstring pdo_sqlite sodium pcntl posix"
assert_rc 1 "exit 1 when imap is missing"
assert_contains "$T_OUT" "MISSING php/imap: pecl install imap" "PECL command for imap"
doctor "STUB_PHP_MODULES=Core intl mbstring pdo_sqlite sodium pcntl posix imap"
assert_contains "$T_OUT" "MISSING php/gd: brew reinstall php" "gd missing entirely"
doctor STUB_PHP_VERSION=8.4.9
assert_contains "$T_OUT" "DEVIATION php: 8.4.9 instead of 8.5 (brew install php@8.5" "PHP 8.4 instead of 8.5"
doctor STUB_PHP_VERSION=8.5.0
assert_rc 0 "patch version changes nothing (major.minor comparison)"

echo "== doctor: node version"
make_root
doctor STUB_NODE_VERSION=22.11.0
assert_rc 1 "exit 1 when node 22 instead of 24"
assert_contains "$T_OUT" "DEVIATION node: 22.11.0 instead of 24 (brew install node@24" "node 22 instead of 24"
assert_contains "$T_OUT" "OK   npm 11.20.0" "npm stays OK independently"
printf 'php 8.5\nnodejs 22\n' >"$ROOT/.tool-versions"
doctor STUB_NODE_VERSION=22.11.0
assert_rc 0 "pin from .tool-versions of BASIC_ROOT applies (nodejs 22)"

echo "== doctor: vips and ffmpeg"
make_root
doctor STUB_VIPS_WEBP=false
assert_rc 1 "exit 1 when vips lacks webp"
assert_contains "$T_OUT" "DEVIATION vips: without webp instead of webp, jpeg, png, svg" "vips without WebP (JPEG2000 does not count as jpeg)"
doctor "STUB_FFMPEG_ENCODERS=aac"
assert_rc 1 "exit 1 when ffmpeg lacks libx264"
assert_contains "$T_OUT" "DEVIATION ffmpeg: without libx264 instead of libx264, aac" "ffmpeg without libx264"
doctor "STUB_FFMPEG_ENCODERS=libx264"
assert_contains "$T_OUT" "DEVIATION ffmpeg: without aac instead of libx264, aac" "aac_at does not replace the aac encoder"

echo "== doctor: configuration"
for driver in true false; do
	make_root
	git -C "$ROOT" config --local merge.ours.driver "$driver"
	doctor
	assert_rc 1 "$driver: persistent merge driver is a deviation"
	assert_contains "$T_OUT" 'DEVIATION merge.ours.driver: set in repository configuration' "$driver: repository merge driver is reported"
	assert_contains "$T_OUT" 'git config --unset merge.ours.driver' "$driver: doctor gives the removal command"
	assert_eq "$driver" "$(git -C "$ROOT" config --local --get merge.ours.driver)" "$driver: doctor leaves configuration unchanged"
done
make_root
printf 'GITEA_URL=https://git.example.org\nGITEA_TOKEN=%s\nGITEA_TOKEN_CODEX=\nAPP_ENV=prod\nMAILER_DSN=smtp://mailer:1025\nMAIL_FROM_ADDRESS=noreply@example.com\n' "$SECRET" >"$ROOT/.env"
doctor
assert_rc 1 "exit 1 when GITEA_TOKEN_CODEX is empty"
assert_contains "$T_OUT" "MISSING GITEA_TOKEN_CODEX:" "empty token is reported"
assert_contains "$T_OUT" "OK   GITEA_TOKEN set" "set token stays OK"
assert_not_contains "$T_OUT" "$SECRET" "token value never printed"
doctor GITEA_TOKEN_CODEX="${SECRET}-env"
assert_rc 0 "token from the environment suffices"
assert_not_contains "$T_OUT" "$SECRET" "token value from the environment never printed"
rm -f "$ROOT/.env"
doctor
assert_rc 1 "exit 1 without .env"
assert_contains "$T_OUT" "MISSING .env: make setup creates it" "missing .env"
make_root
rm -f "$ROOT/.tool-versions"
doctor
assert_rc 1 "exit 1 without .tool-versions"
assert_contains "$T_OUT" "MISSING .tool-versions:" "missing .tool-versions"

make_root
printf 'GITEA_URL=https://git.example.org\nGITEA_TOKEN=%s\nGITEA_TOKEN_CODEX=%s\n' "$SECRET" "$SECRET" >"$ROOT/.env"
doctor
assert_rc 1 "exit 1 when GITEA_TOKEN and GITEA_TOKEN_CODEX are equal"
assert_contains "$T_OUT" "DEVIATION GITEA_TOKEN/GITEA_TOKEN_CODEX: same value" "token mix-up is reported"
assert_not_contains "$T_OUT" "$SECRET" "token mix-up names no value"

make_root
doctor APP_PUBLIC_BASE_URL=https://example.org
assert_contains "$T_OUT" "OK   APP_PUBLIC_BASE_URL https" "an https base URL is accepted"
doctor APP_PUBLIC_BASE_URL=http://localhost:10252
assert_contains "$T_OUT" "OK   APP_PUBLIC_BASE_URL http on a loopback host" "http on localhost is accepted for development"
doctor APP_PUBLIC_BASE_URL=http://example.org
assert_rc 1 "exit 1 for a non-https public base URL"
assert_contains "$T_OUT" "DEVIATION APP_PUBLIC_BASE_URL: a non-https address instead of an https:// address" "http on a real host is a deviation"
doctor APP_PUBLIC_BASE_URL=http://localhost.evil.invalid
assert_contains "$T_OUT" "DEVIATION APP_PUBLIC_BASE_URL" "a host that only starts with localhost is a deviation"

echo "== doctor: without the software factory (#1997)"
make_root
grep -v '^GITEA_' "$ROOT/.env" >"$ROOT/.env.new" && mv "$ROOT/.env.new" "$ROOT/.env"
STUB_DIR="$T_DIR/stubs-without-factory"
make_stubs "$STUB_DIR"
rm -f "$STUB_DIR/tea" "$STUB_DIR/codex" "$STUB_DIR/ollama"
doctor
assert_rc 0 "without GITEA_URL and tokens the tools of the factory are optional"
assert_eq 1 "$(grep -c '^SKIPPED ' "$T_OUT")" "one line says what was skipped"
assert_contains "$T_OUT" "SKIPPED tea, codex, ollama, GITEA_TOKEN, GITEA_TOKEN_CODEX: GITEA_URL is empty" "the line names the tools and the reason"
doctor GITEA_URL=https://git.example.org
assert_rc 1 "with GITEA_URL the same machine is not ready for the factory"
for missing in tea codex ollama GITEA_TOKEN GITEA_TOKEN_CODEX; do assert_contains "$T_OUT" "MISSING $missing:" "with GITEA_URL $missing is required"; done
unset STUB_DIR
doctor GITEA_TOKEN="$SECRET" GITEA_TOKEN_CODEX="${SECRET}-codex"
assert_rc 1 "a token without GITEA_URL is not accepted in silence"
assert_contains "$T_OUT" "DEVIATION GITEA_URL: empty although a Gitea token is set" "the missing address is named"
assert_not_contains "$T_OUT" "SKIPPED " "a configured factory is never skipped"

echo "== doctor: mail configuration"
make_root
doctor STUB_MAIL_CHECK=fail
assert_rc 1 "exit 1 when app:mail:check rejects the configuration"
assert_contains "$T_OUT" "DEVIATION app:mail:check: MAILER_DSN must be an smtp://, smtps:// or sendmail:// DSN" "the deviation names the variable"
assert_contains "$T_OUT" "fix the variable in .env" "the deviation carries a hint"
assert_not_contains "$T_OUT" "$SECRET" "the DSN credential never reaches the output"
assert_not_contains "$T_ERR" "$SECRET" "the DSN credential never reaches stderr"
assert_not_contains "$T_OUT" "$ESC" "the command's colours are stripped"
rm -rf "$ROOT/backend/vendor"
doctor
assert_rc 1 "exit 1 without the installed backend"
assert_contains "$T_OUT" "MISSING app:mail:check: cd backend && composer install" "missing vendor names the install command"
rm -rf "$ROOT/backend"
doctor
assert_rc 0 "a checkout without backend/ skips the mail check"
assert_contains "$T_OUT" "OPTIONAL app:mail:check: backend/ is not checked out" "absent backend is explicit"

echo "== doctor: mail configuration with the real backend (R-95-54)"
# The rules live in the backend (MailConfiguration); these cases run the real app:mail:check through bin/doctor.sh when
# PHP 8.5 and the installed backend are available (locally), and are skipped otherwise.
REAL_PHP=$(PATH=${PATH#"$T_ROOT/bin/tests/stubs:"} command -v php || true)
if [ -n "$REAL_PHP" ] && [ -f "$T_ROOT/backend/vendor/autoload.php" ] && "$REAL_PHP" -r 'exit(PHP_VERSION_ID >= 80500 ? 0 : 1);' 2>/dev/null; then
	REAL="$T_DIR/real"
	make_stubs "$REAL"
	ln -sf "$REAL_PHP" "$REAL/php"
	# mail_case <description> <expected line> <.env lines…>: every case keeps a DSN password that must never be printed.
	mail_case() {
		local description=$1 expected=$2
		shift 2
		make_root
		rm -rf "$ROOT/backend"
		ln -s "$T_ROOT/backend" "$ROOT/backend"
		{
			printf 'GITEA_URL=https://git.example.org\nGITEA_TOKEN=%s\nGITEA_TOKEN_CODEX=%s-codex\nAPP_ENV=prod\nAPP_SECRET=doctor-test-secret\n' "$SECRET" "$SECRET"
			printf 'MAILER_DSN=smtp://mailer:%s@mail.example.org:587\nMAIL_FROM_ADDRESS=noreply@company.test\n' "$SECRET"
			printf 'MAIL_BOUNCE_ADDRESS=\nMAIL_PUBLIC_REPLY_ADDRESS=\nMAIL_CLAIM_TIMEOUT=600\nSECRETS_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\n'
			printf '%s\n' "$@"
		} >"$ROOT/.env"
		STUB_DIR="$REAL" doctor
		assert_contains "$T_OUT" "$expected" "$description"
		assert_not_contains "$T_OUT" "$SECRET" "$description: the DSN password never reaches the output"
		assert_not_contains "$T_ERR" "$SECRET" "$description: the DSN password never reaches stderr"
	}
	mail_case "a valid configuration passes" "OK   app:mail:check transport smtp, sender address set, claim timeout 600 s."
	mail_case "example sender stops production" "DEVIATION app:mail:check: MAIL_FROM_ADDRESS" "DOCKER_MODE=dev" "MAIL_FROM_ADDRESS=noreply@example.com"
	mail_case "test sender gives a notice" "Mail configuration notice: MAIL_FROM_ADDRESS"
	mail_case "an empty MAILER_DSN is a deviation" "DEVIATION app:mail:check: MAILER_DSN must be" "MAILER_DSN="
	mail_case "a null:// MAILER_DSN is a deviation" "DEVIATION app:mail:check: MAILER_DSN must be" "MAILER_DSN=null://null"
	mail_case "null:// is a deviation even with APP_ENV=dev in .env (the stack runs prod)" "DEVIATION app:mail:check: MAILER_DSN must be" "APP_ENV=dev" "MAILER_DSN=null://null"
	mail_case "a sender that is no address is a deviation" "DEVIATION app:mail:check: MAIL_FROM_ADDRESS must be" "MAIL_FROM_ADDRESS=noreply"
	mail_case "an invalid bounce address is a deviation" "DEVIATION app:mail:check: MAIL_BOUNCE_ADDRESS must be" "MAIL_BOUNCE_ADDRESS=bounce@"
	mail_case "an invalid public reply address is a deviation" "DEVIATION app:mail:check: MAIL_PUBLIC_REPLY_ADDRESS must be" "MAIL_PUBLIC_REPLY_ADDRESS=a@example.com, b@example.com"
	mail_case "a SECRETS_KEY that is not 32 bytes of Base64 is a deviation" "DEVIATION app:mail:check: SECRETS_KEY must be 32 bytes Base64" "SECRETS_KEY=short"
	for timeout in 0 -5 ten; do
		mail_case "MAIL_CLAIM_TIMEOUT=$timeout is a deviation" "DEVIATION app:mail:check: MAIL_CLAIM_TIMEOUT must be a positive number of seconds" "MAIL_CLAIM_TIMEOUT=$timeout"
	done
else
	echo "  SKIP real backend: PHP 8.5 or backend/vendor is not available (the rules are covered by MailConfigurationTest)"
fi

echo "== doctor: usage"
run /bin/bash "$DOCTOR" --unknown
assert_rc 2 "unknown option: exit 2"
run /bin/bash "$DOCTOR" --help
assert_rc 0 "--help: exit 0"
assert_contains "$T_OUT" "Usage: bin/doctor.sh" "--help names the usage"

finish
