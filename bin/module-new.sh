#!/usr/bin/env bash
# Generate a standalone module tree. Never overwrite an existing project.
set -euo pipefail
export LC_ALL=C
if [[ $# != 2 || ! $1 =~ ^[a-z][a-z0-9]{0,23}$ || $2 == -* ]]; then
	echo 'Usage: bin/module-new.sh <name> <new directory>' >&2
	exit 2
fi
name=$1
out=$2
template="$(dirname "$0")/module-template"
context=$(printf '%s' "$name" | awk '{print toupper(substr($0,1,1)) substr($0,2)}')
mkdir "$out"
admin="$out/frontend/libs/project/admin"
config="$out/backend/config/project"
mkdir -p "$config" "$admin/$name"
render() {
	sed -e "s/openinghours/$name/g" -e "s/OpeningHours/$context/g" "$template/$1" >"$2"
}
render availability.http "$out/$name.http"
render modules.yaml "$config/modules.yaml"
render permissions.yaml "$config/permissions.yaml"
mkdir -p "$out/backend/tests/Project/$context"
render OpeningHoursTest.php "$out/backend/tests/Project/$context/${context}Test.php"
render index.ts "$admin/index.ts"
render openinghours/module.spec.ts "$admin/$name/module.spec.ts"
for page in status settings; do
	mkdir "$admin/$name/$page"
	render "openinghours/$page/$page.ts" "$admin/$name/$page/$page.ts"
done
for lang in en de es fr it nl pl; do
	dir="$out/frontend/libs/project/i18n/$lang"
	mkdir -p "$dir"
	jq -e --arg key "$name" --arg lang "$lang" '{($key): .[$lang]}' "$template/texts.json" >"$dir/admin.json"
done
