# shellcheck shell=bash
# A pristine build-out has the release's API schema. Seed its already exported contract before dependencies exist.
seed_build_out_openapi() {
	local source_root=${1:-.} target=docs/project/api/openapi.json
	mkdir -p "$(dirname "$target")" || return 1
	cp "$source_root/docs/api/openapi.json" "$target"
}
