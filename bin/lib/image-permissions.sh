# shellcheck shell=bash
image_checkout_advice() {
  echo 'From the checkout root, clone the committed sources into a private directory:' >&2
  echo "  build_dir=\$(mktemp -d) && (umask 022 && git clone --no-local . \"\$build_dir/source\")" >&2
}

# Check mode bits even when the builder is root. Keep the sources in step with
# COPY in the application Dockerfiles and the exclusions in .dockerignore.
image_permissions() (
  cd "$1" || exit 1
  set -o pipefail
  local path count=0 private_dir=0
  local mode=${2:-prod} dev=0 selected=0 dependencies=0
  local php=0 node=0 nginx=0 worker=0 caddy=0
  local -a sources=() inputs=()
  if [ "$#" -gt 1 ]; then shift 2; else shift; fi
  case "$mode" in
    minimal) exit 0 ;;
    dev|e2e) dev=1 ;;
  esac

  # Only positional arguments select services. Leave the caller's Compose arguments intact.
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --build-arg|--builder|--memory|-m|--progress|--ssh|--provenance|--sbom)
        if [ "$#" -gt 1 ]; then shift; fi ;;
      --with-dependencies|--with-dependencies=true) dependencies=1 ;;
      -*) ;;
      *)
        selected=1
        case "$1" in
          php) php=1 ;;
          node|mcr) node=1 ;;
          nginx) nginx=1 ;;
          worker|media-worker) worker=1 ;;
          caddy) caddy=1 ;;
        esac ;;
    esac
    shift
  done
  if [ "$mode" = supervisor ]; then
    inputs=(docker/supervisor/{supervisor,notify}.py)
  elif [ "$selected" = 0 ]; then
    nginx=1
  elif [ "$dependencies" = 1 ]; then
    if [ "$worker" = 1 ]; then php=1; fi
    if [ "$caddy" = 1 ]; then nginx=1; fi
  fi
  if [ "$nginx" = 1 ]; then
    # nginx uses both service images as additional build contexts.
    php=1
    node=1
    inputs+=(docker/nginx/default.conf docker/nginx/*.inc docker/nginx/edge-trust.inc.template)
  fi
  if [ "$php" = 1 ]; then
    inputs+=(bin/lib/{env-value,fs-probe,media-lock,mail-lock}.sh docker/php/content-model.sh docker/php/conf.d/app.ini)
    if [ "$dev" = 0 ]; then
      # .dockerignore includes these defaults. Never suggest disclosing a private copy.
      if [ -e backend/.env ]; then
        path=$(find backend/.env -prune ! -perm -0004 -print) || exit 1
        if [ -n "$path" ]; then
          echo 'Image build refused. Keep backend/.env private. Build from a clean checkout with readable, secret-free defaults and supply credentials at runtime.' >&2
          image_checkout_advice
          exit 1
        fi
      fi
      inputs+=(backend content fixtures/demo fixtures/project docker/php/conf.d/opcache-prod.ini)
    fi
  fi
  # Both production images compile the frontend. Development uses separate stages.
  if [ "$dev" = 0 ] && { [ "$php" = 1 ] || [ "$node" = 1 ]; }; then
    inputs+=(frontend design docs/handbook bin/lib/cpu-count.sh)
  elif [ "$node" = 1 ]; then
    inputs+=(docker/node/start-dev-supervisor.mjs bin/lib/cpu-count.sh)
  fi
  [ "${#inputs[@]}" -gt 0 ] || exit 0
  for path in "${inputs[@]}"; do
    [ ! -e "$path" ] || sources+=("$path")
  done
  # Missing inputs are diagnosed by COPY itself.
  [ "${#sources[@]}" -gt 0 ] || exit 0
  find "${sources[@]}" \
    \( -name node_modules -o -name vendor -o -name var -o -name .DS_Store -o -name .archive \
       -o -path 'backend/config/secrets/*.decrypt.private.php' \
       -o -path frontend/dist -o -path frontend/.angular -o -name '.env*' \) -prune -o \
    \( \( -type f ! -perm -0004 \) -o \( -type d ! -perm -0005 \) \) -print0 |
    {
      while IFS= read -r -d '' path; do
        if [ "$count" = 0 ]; then
          echo 'Image build refused. The container user needs read access to sources and search access to directories.' >&2
          echo 'Use umask 022 before cloning. Only change permissions on files you have verified are public.' >&2
        fi
        # Opening a directory could expose ignored files below it.
        if [ -d "$path" ]; then
          printf '  directory: %q\n' "$path" >&2
          private_dir=1
        else
          printf '  chmod o+rX %q\n' "$path" >&2
        fi
        count=$((count + 1))
        # Drain the rest so a broken pipe cannot hide a traversal error.
        if [ "$count" = 5 ]; then cat >/dev/null; break; fi
      done
      if [ "$private_dir" = 1 ]; then
        echo 'Keep private directories closed. For a deployment, extract a fresh release with umask 022.' >&2
        image_checkout_advice
      fi
      [ "$count" = 0 ]
    }
)
