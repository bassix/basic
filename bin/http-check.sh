#!/usr/bin/env bash
# Runs the whole API collection docs/api/http against a stack with JetBrains' HTTP client in Docker (AK-32-09):
#   bin/http-check.sh dev|stage|local [private env file]
# The order matters: the login opens the session, the user files share one account, the mail sink delivers the links.
# Credentials come from http-client.private.env.json (ignored by Git, template beside it).
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
image=jetbrains/intellij-http-client@sha256:a29af2209137868ad8119c645469ce6d6a95fce2a9a4e42e5a26ff7f1ffab6c4
model=${HTTP_CONTENT_MODEL:-v3}
case "$model" in v3 | v4) ;; *) echo 'HTTP_CONTENT_MODEL must be v3 or v4' >&2; exit 2 ;; esac
target=${1:-}
private=${2:-$root/docs/api/http/http-client.private.env.json}
case "$target" in local | dev | stage) ;; *) echo 'Usage: bin/http-check.sh local|dev|stage [private env file]' >&2; exit 2 ;; esac
[ -r "$private" ] || { echo "Missing $private: copy http-client.private.env.json.dist and fill it in" >&2; exit 2; }
files=(
  public/health.http public/telemetry.http public/site.http public/greeting.http public/discovery.http public/operator.http public/legal.http
  public/forms-token.http public/media.http public/comments.http
  auth/session.http auth/customer-session.http auth/customer-devices.http auth/customer-details.http auth/customer-addresses.http auth/customer-contacts.http auth/customer-registration.http auth/customer-credentials.http auth/login.http public/contact.http public/contact-attachments.http public/newsletter.http auth/me.http auth/me-change-password.http auth/confirm-password.http auth/devices.http auth/password-forgot.http
  admin/users.http admin/customer-actions.http admin/customer-addresses.http admin/customer-registrations.http admin/users-invitations.http admin/users-invite.http
  auth/invitations-accept.http auth/invitations-check.http auth/password-reset.http
  auth/me-email.http
  auth/account-data.http auth/customer-data.http auth/addresses.http
  admin/users-profiles.http admin/users-sessions.http admin/users-revoke-invitation.http admin/users-deactivate.http admin/users-delete.http
  admin/operator.http admin/operator-rules.http admin/operator-mail-warnings.http admin/legal-preview.http admin/legal-documents.http admin/legal-history.http admin/legal-revisions-id.http admin/legal-drafts.http admin/legal-revisions-publish.http admin/legal-revisions-preview.http admin/legal-placeholders.http
  admin/mail-previews.http admin/mail-account.http
  admin/mail-account-verify-smtp.http admin/mail-account-test-recipients.http
  admin/mail-account-test-mail.http admin/mail-account-test-mail-id.http admin/mail-deliverability.http
  admin/settings-identity.http admin/settings-security.http admin/settings-content.http admin/module-settings.http admin/navigation.http
  admin/contact-requests.http admin/contact-requests-id.http admin/contact-requests-release.http admin/contact-attachments.http
  admin/contact-replies.http admin/contact-reply-preview.http
  admin/blog.http admin/pages.http admin/content.http admin/content-languages.http admin/block-types.http public/blog.http admin/pages-cleanup.http admin/blog-cleanup.http
  admin/media.http admin/media-summary.http admin/insights-summary.http admin/schedule.http admin/newsletter-subscribers.http admin/newsletter-campaigns.http
  auth/login-budget.http public/contact-budget.http
  auth/logout.http
)
if [ "$model" = v4 ]; then
  files=(public/health.http public/site.http auth/session.http auth/login.http admin/editor-pages-v4.http public/content-v4-posts.http public/content-v4-categories.http public/content-v4-tags.http public/content-v4-feed.http public/content-v4-sitemap.http auth/logout.http)
fi
docker_mode=()
docker_host=()
if [ "$target" = local ]; then
  docker_mode=(--docker-mode)
  # Native services listen on the host; explicit mapping also works with custom Docker DNS servers.
  docker_host=(--add-host=host.docker.internal:host-gateway)
fi
reports=$(mktemp -d) || exit 1
# Replace this process as before; the supervising shell preserves the client/tee exit codes.
exec bash -c '
  set -uo pipefail
  summary=$1
  reports=$2
  shift 2
  log=""
  trap '\''rm -f "$log"; rm -rf "$reports"'\'' EXIT
  log=$(mktemp) || exit 1
  "$@" 2>&1 | tee "$log"
  statuses=("${PIPESTATUS[@]}")
  python3 "$summary" "$reports" < "$log"
  summary_status=$?
  [ "$summary_status" -eq 0 ] || exit "$summary_status"
  [ "${statuses[0]}" -eq 0 ] || exit "${statuses[0]}"
  exit "${statuses[1]}"
' bash "$root/bin/lib/http-check-summary.py" "$reports" \
  docker run --rm ${docker_host[@]+"${docker_host[@]}"} -v "$root/docs/api/http:/workdir" -v "$private:/private.env.json:ro" -v "$reports:/reports" "$image" \
  --insecure --connect-timeout=20000 --socket-timeout=60000 -e "$target" -v http-client.env.json -p /private.env.json --no-progress -L BASIC --report=/reports ${docker_mode[@]+"${docker_mode[@]}"} "${files[@]}"
