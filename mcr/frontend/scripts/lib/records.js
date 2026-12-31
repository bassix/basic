// Record tables: header entries "Label|kind" set the column width rule (num, state, count, time, mono, wide, chips,
// text); below 900 px every row becomes a card with the column labels (patterns/live-data.css).
import { el } from "./dom.js";

// labelRecords prepares a table for the responsive record layout: the first row is the header, every cell gets the
// label of its column (shown in front of the value when rows become cards) and the class of its kind.
export function labelRecords(table, kinds = []) {
  const [head, ...rows] = table.rows;
  if (!head) return;
  table.classList.add("records");
  head.classList.add("records-head");
  const labels = [...head.cells].map((cell) => cell.textContent);
  [...head.cells].forEach((cell, index) => cell.classList.add(`col-${kinds[index] ?? "text"}`));
  for (const row of rows) {
    [...row.cells].forEach((cell, index) => {
      if (cell.colSpan > 1) return;
      cell.dataset.label = labels[index] ?? "";
      cell.classList.add(`col-${kinds[index] ?? "text"}`);
    });
  }
}

// cell wraps text, numbers or a node into a table cell; null becomes "–".
export const cell = (content) => el("td", {}, [typeof content === "string" || typeof content === "number" ? document.createTextNode(String(content)) : content ?? document.createTextNode("–")]);
export const row = (cells, key) => el("tr", key ? { attrs: { "data-key": key } } : {}, cells.map(cell));

// recordTable fills the table with the ID: header, rows (from `row`) or one full-width line with `empty`.
export function recordTable(id, header, rows, empty) {
  const node = document.getElementById(id);
  if (!node) return;
  const columns = header.map((entry) => {
    const [label, kind = "text"] = entry.split("|");
    return { label, kind };
  });
  const head = el("tr", {}, columns.map((column) => el("th", { text: column.label, attrs: { scope: "col" } })));
  const body = rows.length > 0 ? rows : [el("tr", {}, [el("td", { text: empty, attrs: { colspan: String(columns.length) } })])];
  node.replaceChildren(head, ...body);
  labelRecords(node, columns.map((column) => column.kind));
}

// chips renders a list (documents, labels) as wrapping chips; the full value stays in the title.
export function chips(values, shorten = (value) => value) {
  if (!values || values.length === 0) return el("span", { text: "–" });
  return el("ul", { className: "chip-list" }, values.map((value) => el("li", { className: "badge neutral", text: shorten(value), attrs: { title: value } })));
}
