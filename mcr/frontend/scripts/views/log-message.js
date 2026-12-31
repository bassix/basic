// Detail of one log message (R-51-17): the header fields and the message rendered from Markdown as DOM text. The
// server has redacted secrets and host paths before; links stay links only with https.
import { fetchLogMessage } from "../lib/api.js";
import { dataList, el } from "../lib/dom.js";
import { formatNumber, formatTime } from "../lib/format.js";
import { parseMarkdown, renderMarkdown } from "../lib/markdown.js";
import { partyOf } from "./signals.js";

function messageNodes({ event, markdown, withheld, truncated, bytes }) {
  const meta = el("dl", { className: "data-list message-meta" });
  dataList(meta, [
    ["Time", formatTime(event.time, true)],
    ["From → to", `${partyOf(event.sender)} (${event.sender}) → ${partyOf(event.recipient)} (${event.recipient})`],
    ["Event", [event.event, event.role, event.verdict].filter(Boolean).join(" · ") || "unknown"],
    ["Issue", event.issue ? `#${event.issue}${event.issue_via === "pr" ? " (via its PR)" : ""}` : "none"],
    ["Model", event.model ?? "unknown"],
    ["Session and turn", `${event.session ?? "unknown"} · ${event.turn ?? "–"}`],
    ["File", `ai-log/${event.file}`],
  ]);
  if (withheld) return [meta, el("p", { className: "warning-text", text: `Message withheld: ${withheld}. Read it in ai-log/${event.file} on this machine.` })];
  const content = markdown.trim() ? el("div", { className: "markdown" }, renderMarkdown(parseMarkdown(markdown))) : el("p", { className: "muted", text: "The message has no text." });
  return [meta, content, ...(truncated ? [el("p", { className: "warning-text", text: `Shown: the first 256 KiB of ${formatNumber(bytes)} bytes.` })] : [])];
}

// createMessageDialog opens a message in the shared detail dialog: first a loading line, then content or the error.
// The answer replaces the loading line only while that opening is still shown (closed or replaced: dropped).
export function createMessageDialog({ openDetail, updateDetail, fetchMessage = fetchLogMessage }) {
  return async function openMessage(id, event) {
    const title = event ? `${partyOf(event.sender)} → ${partyOf(event.recipient)} · ${formatTime(event.time, true)}` : "Log message";
    const opening = openDetail(title, [el("p", { className: "muted", text: "Loading message …" })], { wide: true });
    let nodes;
    try {
      nodes = messageNodes(await fetchMessage(id));
    } catch (error) {
      nodes = [el("p", { className: "warning-text", text: `Message not loaded: ${error.message}` })];
    }
    return updateDetail(opening, title, nodes, { wide: true });
  };
}
