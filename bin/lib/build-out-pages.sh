# shellcheck shell=bash
# Seed customer-owned pages with the same component ownership required by the starter's ESLint rule.
# Called from the root of the newly cloned build-out, or with a pristine source root in the seed contract test.
seed_build_out_pages() {
	local source_root=${1:-.} pages=frontend/libs/project/pages f target
	for f in "$source_root"/frontend/libs/core/pages-default/start/*; do
		case "$f" in *.spec.ts | */index.ts) continue ;; esac
		case "$f" in */statement-art.*) target=statement-art ;; *) target=start-page ;; esac
		mkdir -p "$pages/start/$target" || return 1
		cp "$f" "$pages/start/$target/" || return 1
	done
	perl -pi -e 's{from \x27\./statement-art\x27}{from \x27../statement-art/statement-art\x27}' \
		"$pages/start/start-page/start-page.ts" || return 1
	perl -0pi -e '
		$n += s{import\(.\@basic/pages-default/start.\)\.then\(module => module\.StartPage\)}
			{import(\x27./start/start-page/start-page\x27).then(module => module.StartPage)};
		END { exit($n == 1 ? 0 : 1) }
	' "$pages/routes.ts" || return 1
}
