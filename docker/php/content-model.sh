#!/bin/sh
# Build-time configuration, shared by native, image startup, deployment and E2E.
# The cache volume is writable even when the image root is read-only.
content_model_validate() {
  case "${APP_CONTENT_MODEL-v3}" in
    v3|v4) ;;
    *) echo 'APP_CONTENT_MODEL must be v3 or v4; startup stopped.' >&2; return 1 ;;
  esac
}
content_model_apply() {
  content_model_validate || return 1
  content_model_file="$1/backend/var/cache/content-model.yaml"
  content_model_body='parameters:
    app.content_model: v4'
  if [ -e "$content_model_file" ] && [ "$(cat "$content_model_file")" != "$content_model_body" ]; then
    echo 'Refusing to replace content-model.yaml with unrecognized content.' >&2
    return 1
  fi
  if [ "${APP_CONTENT_MODEL-v3}" = v3 ]; then
    rm -f "$content_model_file"
  elif [ ! -f "$content_model_file" ]; then
    mkdir -p "$(dirname "$content_model_file")"
    printf '%s\n' "$content_model_body" > "$content_model_file"
  fi
}
