# shellcheck shell=bash
# The alphabets of every value that crosses the deployment boundary (#2069): one definition for bin/deploy.sh (runner),
# bin/deploy-host.sh (host), bin/deploy-receive.sh (the forced command) and bin/deploy-root.sh (the privileged wrapper). Each function returns 0 for an accepted value and
# 1 otherwise and prints nothing; the caller words the refusal. Nothing here executes or expands its argument.

# Character classes below must not follow the locale's collation (macOS bash 3.2).
LC_COLLATE=C

DEPLOY_COMMIT_LENGTH=40
DEPLOY_VERSION_MAX_LENGTH=40

# deploy_commit_ok <value>: a full lowercase hexadecimal commit id.
deploy_commit_ok() {
  [ ${#1} -eq "$DEPLOY_COMMIT_LENGTH" ] || return 1
  case "$1" in *[!0-9a-f]*) return 1 ;; esac
}

DEPLOY_REQUEST_MAX_LENGTH=100

# deploy_request_ok <line>: exactly "hello", "deploy dev <commit>", "deploy stage <commit> <vX.Y.Z>" or "deploy prod <commit> <site-vX.Y.Z>":
# the full commit id, single spaces, nothing before or after. Two tags can name one commit, so a release is asked for by its tag.
DEPLOY_REQUEST_FORMS='hello, deploy dev <full commit id>, deploy stage <full commit id> <vX.Y.Z>, deploy prod <full commit id> <site-vX.Y.Z>'
deploy_request_ok() {
  local commit tag
  [ ${#1} -le "$DEPLOY_REQUEST_MAX_LENGTH" ] || return 1
  case "$1" in
    hello) return 0 ;;
    'deploy dev '*) deploy_commit_ok "${1#deploy dev }"; return $? ;;
    'deploy stage '*) commit=${1#deploy stage } ;;
    'deploy prod '*) commit=${1#deploy prod } ;;
    *) return 1 ;;
  esac
  case "$commit" in *' '*) tag=${commit#* }; commit=${commit%% *} ;; *) return 1 ;; esac
  deploy_commit_ok "$commit" && deploy_version_ok "$tag" || return 1
  case "$1" in
    'deploy prod '*) deploy_project_tag_ok "$tag" ;;
    *) case "$tag" in v*) deploy_release_version_ok "${tag#v}" ;; *) return 1 ;; esac ;;
  esac
}

# deploy_version_ok <value>: starts with a letter or digit, then 0-9 A-Z a-z . _ -; at most 40 characters.
deploy_version_ok() {
  case "$1" in [!0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz]*) return 1 ;; esac
  case "$1" in *[!0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz._-]*) return 1 ;; esac
  [ ${#1} -le "$DEPLOY_VERSION_MAX_LENGTH" ]
}

# deploy_release_version_ok <value>: X.Y.Z, the tag name of a stable release without its leading v.
deploy_release_version_ok() {
  case "$1" in ''|*[!0-9.]*|.*|*.|*..*) return 1 ;; esac
  case "$1" in *.*.*.*) return 1 ;; esac
  case "$1" in *.*.*) ;; *) return 1 ;; esac
}

# deploy_project_tag_ok <value>: site-vX.Y.Z, the tag of a build-out's own release (R-41-40).
deploy_project_tag_ok() {
  case "$1" in site-v*) ;; *) return 1 ;; esac
  deploy_release_version_ok "${1#site-v}"
}

# deploy_base_path_ok <path> <stack>: absolute, ends in /<stack>, only a-z A-Z 0-9 / _ . -, no ./ or ../ component.
deploy_base_path_ok() {
  case "$1" in /*/"$2") ;; *) return 1 ;; esac
  case "$1" in *[!a-zA-Z0-9/_.-]*|*/../*|*/./*|//*) return 1 ;; esac
}

# deploy_https_origin_ok <url>: https:// followed by host and optional port only.
deploy_https_origin_ok() {
  case "$1" in https://*) ;; *) return 1 ;; esac
  case "${1#https://}" in ''|*[!a-zA-Z0-9.:-]*) return 1 ;; esac
}

# deploy_repository_url_ok <url>: a credential-free HTTPS repository URL without shell metacharacters.
deploy_repository_url_ok() {
  local pattern='^https://[a-zA-Z0-9.-]+(:[0-9]+)?/[a-zA-Z0-9._/-]+$'
  [[ "$1" =~ $pattern ]]
}
