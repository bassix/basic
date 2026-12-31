// Pull requests as table rows and as the detail dialog (overview, evidence, signal stream): head, effective review,
// checks at the head, reported make check, merge, size by kind (K-20 to K-33, K-64).
import { el } from "../lib/dom.js";
import { formatNumber, formatTime, shortSha } from "../lib/format.js";
import { giteaLink } from "../lib/gitea.js";
import { cell } from "../lib/records.js";
import { pullStateTag, stateTag } from "../lib/states.js";
import { fetchPullDetail } from "../lib/api.js";

export const PR_HEADER = ["PR|num", "Title|wide", "State|state", "Head|mono", "Effective review|state", "Checks at head|state", "Local checks (reported)|text", "Merge|mono"];

const reviewTag = (review, suffix = "") => stateTag(review?.outdated ? "unknown" : review?.state ?? "unknown", { label: review?.outdated ? review.reason ?? "review refresh pending" : review?.state === "unknown" || !review ? review?.reason ?? "reviews not collected" : undefined, suffix });

function checkText(reported) {
  if (!reported) return "not reported";
  return `${reported.command ?? "make check"}: ${reported.state === "not_stated" ? "mentioned; result not stated in PR description" : reported.state}${reported.ambiguous ? " · mixed attempts; resolution ambiguous" : ""}${reported.sha ? ` at ${reported.sha.slice(0, 8)}` : "; SHA not named in PR description"} (reported)`;
}

// checkTag: the reported make check as a tag; "reported" stays in the text, because nothing verified it.
const checkTag = (reported) => (reported ? stateTag(reported.state, { label: checkText(reported) }) : stateTag("unknown", { label: "not reported" }));

// sizeText: changed lines by kind from the PR files; product code counts against the guideline of 300.
function sizeText(pull) {
  const size = pull.size;
  if (!size) return "not fetched yet";
  const part = (p) => `+${formatNumber(p.added)} / −${formatNumber(p.removed)}`;
  return `product ${part(size.product)} · tests ${part(size.tests)} · docs ${part(size.docs)} · ${formatNumber(size.files)} files${size.complete ? "" : " (first page only)"}${pull.size_current ? "" : " · before the latest change"}`;
}

// issuePullTag: the PR of an issue as a tag (the snapshot assigns it: closing first, "(refs)" when it only references).
export function issuePullTag(issue) {
  const pull = issue.pull;
  if (!pull) return el("span", { className: "muted", text: "none" });
  return pullStateTag(pull.state, { label: `#${pull.number} ${pull.state === "closed" ? "closed" : pull.state}${pull.link === "refs" ? " (refs)" : ""}` });
}

// pullRow renders one PR; the number opens the detail dialog.
export function pullRow(gitea, pull, onOpen) {
  const open = el("button", { className: "text-button", text: `#${pull.number}`, attrs: { type: "button", "data-pr": String(pull.number), "data-key": `pr-${pull.number}` } });
  open.addEventListener("click", () => onOpen(pull));
  const review = reviewTag(pull.review, `${pull.review?.reviewer ? ` · ${pull.review.reviewer}` : ""}${pull.review?.outdated ? " · not current" : ""}`);
  const checks = pull.state !== "open" ? el("span", { text: "–" }) : pull.status ? stateTag(pull.status.state, { suffix: pull.status_outdated ? ` · previous observation: ${pull.status_reason}` : "" }) : el("span", { text: pull.status_reason ?? "Head status pending for the next cycle" });
  const merge = pull.state === "merged" ? `${shortSha(pull.merge_sha)} · ${formatTime(pull.merged_at)}` : "–";
  return el("tr", {}, [open, el("span", {}, [giteaLink(gitea, `pulls/${pull.number}`, pull.title)]), pullStateTag(pull.state), el("span", { className: "mono", text: `${shortSha(pull.head_sha)} · ${pull.head_ref ?? "?"} → ${pull.base_ref ?? "?"}` }), review, checks, checkTag(pull.reported_check), el("span", { text: merge })].map(cell));
}

function detailNodes(gitea, pull) {
  const reviews = Array.isArray(pull.reviews) ? pull.reviews : null;
  const fields = [
    ["Author", pull.author ?? "unknown"],
    ["Head (Gitea)", `${pull.head_sha ?? "unknown"} · ${pull.head_ref ?? "?"}`],
    ["Base", pull.base_ref ?? "unknown"],
    ["Closes", pull.closes.length ? pull.closes.map((n) => `#${n}`).join(", ") : "no issue named (Closes #n)"],
    ["References", pull.refs.length ? pull.refs.map((n) => `#${n}`).join(", ") : "–"],
    ["Opened", formatTime(pull.created_at)],
    ["Merged", pull.state === "merged" ? `${pull.merge_sha} · ${formatTime(pull.merged_at)} · ${pull.merged_by ?? "?"}` : "–"],
    ["Local checks (reported)", checkText(pull.reported_check)],
    ["Size", sizeText(pull)],
  ];
  const historyItem = (r) => `${formatTime(r.at)} · ${r.reviewer ?? "?"} · ${r.state} at ${shortSha(r.commit)}${r.commit === pull.head_sha ? " (current head)" : " (earlier head)"}${r.dismissed ? " · dismissed" : ""}${r.stale ? " · stale" : ""}`;
  const nodes = [
    el("p", {}, [pullStateTag(pull.state), document.createTextNode(" "), reviewTag(pull.review, pull.review?.outdated ? " · not current (PR changed, new reviews pending)" : "")]),
    el("dl", { className: "data-list" }, fields.map(([label, value]) => el("div", {}, [el("dt", { text: label }), el("dd", { text: value })]))),
    el("h3", { text: "Review history" }),
    reviews === null ? el("p", { text: pull.reviews_reason ?? "Reviews pending for the next cycle" }) : reviews.length === 0 ? el("p", { text: "No reviews." }) : el("ul", {}, reviews.map((r) => el("li", { text: historyItem(r) }))),
  ];
  if (pull.detail_truncated || pull.reviews_current === false) nodes.push(el("p", { className: "warning-text", text: pull.detail_truncated ? "Selected detail is bounded; open Gitea for the complete history and references." : pull.reviews_reason ?? "Review detail is incomplete or awaiting refresh." }));
  if (pull.state === "open") {
    const contexts = pull.status?.contexts ?? null;
    nodes.push(el("h3", { text: "Status contexts at the head" }), contexts === null ? el("p", { text: pull.status_reason ?? "Head status pending for the next cycle" }) : contexts.length === 0 ? el("p", { text: "No contexts: no evidence." }) : el("ul", {}, contexts.map((c) => el("li", { text: `${c.context}: ${c.state}` }))));
  }
  nodes.push(el("p", {}, [giteaLink(gitea, `pulls/${pull.number}`, "Open in Gitea ↗")]));
  return nodes;
}

// createPullDetail opens the dialog of a PR, by object or by number (signal stream), from the latest snapshot.
export function createPullDetail({ openDetail, updateDetail, fetchDetail = fetchPullDetail }) {
  let gitea = null;
  const open = (pull) => openDetail(`PR #${pull.number} · ${pull.title}`, detailNodes(gitea, pull));
  return {
    update(state) {
      gitea = state.snapshot?.objects?.gitea ?? null;
    },
    open,
    async openNumber(number, { fresh = false } = {}) {
      const pull = gitea?.pulls?.find((p) => p.number === number);
      if (pull && !fresh) return open(pull);
      if (!updateDetail || !Number.isSafeInteger(number) || number < 1) return;
      const opening = openDetail(`PR #${number}`, [el("p", { className: "muted", text: "Loading selected evidence…" })]);
      try {
        const detail = await fetchDetail(number);
        if (detail.pull?.number !== number) throw new Error("Invalid detail");
        const nodes = [el("p", { className: "muted", text: `Current collected revision ${detail.revision}${detail.quality.complete ? "" : "; source data is incomplete"}` }), ...detailNodes(detail.repository, detail.pull)];
        return updateDetail(opening, `PR #${number} · ${detail.pull.title}`, nodes);
      } catch {
        return updateDetail(opening, `PR #${number}`, [el("p", { className: "warning-text", text: "Selected PR evidence is unavailable. Its source may be incomplete; refresh or open Gitea." })]);
      }
    },
  };
}
