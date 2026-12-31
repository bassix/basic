# shellcheck shell=bash
# Add the sample module without replacing the build-out's other admin texts or changing its offered languages.
customise_modules() (
	local source="$CONF/module-services" directory lang file existing
	local stage generated admin config
	stage=$(mktemp -d ./module-stage.XXXXXX)
	trap 'rm -rf "$stage"' EXIT
	generated="$stage/module"
	"$CONF/../module-new.sh" openinghours "$generated"
	admin=frontend/libs/project/admin
	config=backend/config/project
	cp -R "$source/backend/." backend/
	mkdir -p content
	cp -R "$source/content/." content/
	cp -R "$source/docs/." docs/
	cp -R "$source/frontend/libs/project/admin/." frontend/libs/project/admin/
	# Keep the original Services fixture and exercise the generator alongside it.
	cp -R "$generated/backend/tests" backend/
	cp -R "$generated/$admin/openinghours" "$admin/"
	sed '$d' "$generated/$admin/index.ts" >"$admin/index.ts"
	sed '1,/^export const PROJECT_ADMIN_MODULES/d' "$source/$admin/index.ts" >>"$admin/index.ts"
	sed '1d' "$generated/$config/modules.yaml" >>"$config/modules.yaml"
	sed "s/\[/['project.services.read', /" "$generated/$config/permissions.yaml" >"$config/permissions.yaml"
	for directory in frontend/libs/project/i18n/*; do
		[ -d "$directory" ] || continue
		lang=${directory##*/}
		file="$directory/admin.json"
		existing=$file
		[ -f "$existing" ] || existing=/dev/null
		jq -s 'reduce .[] as $catalogue ({}; . * $catalogue)' \
			"$existing" "$source/$file" "$generated/$file" >"$file.new"
		mv "$file.new" "$file"
	done
)
