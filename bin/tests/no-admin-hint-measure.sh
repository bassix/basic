#!/bin/bash
# Text fills its container (stakeholder rule, #1355, #1411): website, admin and style guide sources carry no reading cap.
# Starter defaults only: build-outs own libs/project and may restore the reading measure there.
# Only the body and lead of blog and news articles, and the author's own image width option, keep the reading measure.
set -u
root=${1:-$(cd "$(dirname "$0")/../../frontend" && pwd)}
[ -d "$root/libs/core/features" ] || { echo "no-admin-hint-measure: features directory not found" >&2; exit 1; }
violations=0
allowed='libs/core/components/rich-text/rich-text.scss libs/core/components/page-head/page-head.scss libs/core/components/blocks/image-block.scss'
while IFS= read -r file; do
	rel=${file#"$root"/}
	case " $allowed " in *" $rel "*) continue ;; esac
	awk -v file="$rel" '
		/max-w-(reading|measure|statement-text)([^[:alnum:]_-]|$)/ {
			printf "%s:%d: forbidden reading measure: %s\n", file, NR, $0; bad = 1
		}
		END { exit bad }
	' "$file" >&2 || violations=1
done < <(find "$root/libs/core" -type f \( -name '*.scss' -o -name '*.ts' -o -name '*.html' \) ! -name '*.spec.ts' ! -path '*/i18n/*' ! -path '*/testing/*' 2>/dev/null | sort)
[ "$violations" -eq 0 ] || exit 1
echo "no-admin-hint-measure: website, admin and style guide sources checked, no forbidden reading measures"
