import { repositoryView } from "./entry-summary.mjs";
import { listQuality } from "./list-records.mjs";

const select = (value, keys) => !value ? null : Object.fromEntries(keys.filter((key) => value[key] === null || ["string", "number", "boolean"].includes(typeof value[key])).map((key) => [key, value[key]]));
const numbers = (values) => (values ?? []).filter((value) => Number.isSafeInteger(value) && value > 0).slice(0, 100);
export function pullDetail(snapshot, number) {
  const gitea = snapshot?.objects?.gitea, raw = gitea?.pulls?.find((pull) => pull.number === number);
  if (!raw) return null;
  const pull = {
    ...select(raw, ["number", "title", "state", "author", "head_sha", "head_ref", "base_ref", "created_at", "updated_at", "merged_at", "merge_sha", "merged_by", "closed_at", "reviews_current", "reviews_reason", "status_outdated", "status_reason", "size_current"]),
    closes: numbers(raw.closes), refs: numbers(raw.refs),
    reported_check: select(raw.reported_check, ["state", "sha", "command", "ambiguous"]),
    review: select(raw.review, ["state", "reviewer", "at", "commit", "reason", "outdated"]),
    reviews: Array.isArray(raw.reviews) ? raw.reviews.slice(0, 50).map((review) => select(review, ["id", "reviewer", "state", "commit", "at", "dismissed", "stale"])) : null,
    status: raw.status ? { ...select(raw.status, ["state", "required_known", "reason"]), contexts: (raw.status.contexts ?? []).slice(0, 50).map((context) => select(context, ["context", "state"])) } : null,
    size: raw.size ? { ...select(raw.size, ["files", "complete"]), ...Object.fromEntries(["product", "tests", "docs"].map((kind) => [kind, select(raw.size[kind], ["added", "removed"])])) } : null,
    detail_truncated: (raw.closes?.length ?? 0) > 100 || (raw.refs?.length ?? 0) > 100 || (raw.reviews?.length ?? 0) > 50 || (raw.status?.contexts?.length ?? 0) > 50,
  };
  return { revision: snapshot.revision, repository: repositoryView(gitea), quality: listQuality(snapshot, "pulls"), pull };
}
