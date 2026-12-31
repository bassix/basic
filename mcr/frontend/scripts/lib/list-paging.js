import { el } from "./dom.js";

const sizes = [10, 20, 40, 60, 80, 100];
const validPage = value => Number.isSafeInteger(value) && value >= 1 && value <= 1_000_000;

export function pagingPreferences(id) {
  const key = "mcr.paging." + id;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch { /* Storage is optional. */ }
  let size = sizes.includes(saved?.size) ? saved.size : 20;
  let page = size === saved?.size && validPage(saved.page) ? saved.page : 1;
  return {
    get value() { return { page, size }; },
    remember(next) {
      if (!validPage(next.page) || !sizes.includes(next.size) || (next.page === page && next.size === size)) return;
      ({ page, size } = next);
      try { localStorage.setItem(key, JSON.stringify({ page, size })); } catch { /* Keep in-memory navigation. */ }
    },
  };
}

export function paginator(label, onChange) {
  const size = el("select", { attrs: { "aria-label": "Items per page" } }, sizes.map(value => el("option", { attrs: { value }, text: String(value) })));
  const input = el("input", { attrs: { type: "number", min: 1, max: 1, step: 1, required: "", inputmode: "numeric", "aria-label": "Go to page" } });
  const count = el("span");
  const range = el("span", { className: "paging-range", attrs: { role: "status" } });
  const feedback = el("span", { className: "paging-error", attrs: { role: "status" } });
  const previous = el("button", { className: "button soft", text: "‹", attrs: { type: "button", "aria-label": "Previous page", title: "Previous page" } });
  const next = el("button", { className: "button soft", text: "›", attrs: { type: "button", "aria-label": "Next page", title: "Next page" } });
  const node = el("nav", { className: "query-pagination", attrs: { "aria-label": label } }, [
    el("label", { className: "paging-field" }, ["Items per page", size]), range,
    el("div", { className: "paging-actions" }, [previous, el("label", { className: "paging-field" }, ["Page", input, count]), next]), feedback,
  ]);
  let current = 1, pages = 1;
  function clearError() {
    input.removeAttribute("aria-invalid");
    feedback.textContent = "";
  }
  function go(page) {
    if (!validPage(page) || page > pages) {
      input.setAttribute("aria-invalid", "true");
      feedback.textContent = `Enter a page from 1 to ${pages}.`;
      return;
    }
    clearError();
    if (page !== current) onChange({ page });
  }
  size.addEventListener("change", () => { clearError(); onChange({ size: Number(size.value) }); });
  input.addEventListener("change", () => go(input.valueAsNumber));
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); go(input.valueAsNumber); }
  });
  previous.addEventListener("click", () => go(current - 1));
  next.addEventListener("click", () => go(current + 1));
  let lastQueryPage;
  return { node, sync(query, result) {
    current = query.page;
    pages = Math.max(1, result?.pages ?? current);
    if (query.page !== lastQueryPage || size.value !== String(query.size)) {
      input.value = String(current);
      clearError();
    }
    lastQueryPage = current;
    size.value = String(query.size);
    input.max = String(pages);
    input.setAttribute("aria-valuetext", `Page ${current} of ${pages}`);
    count.textContent = "of " + pages;
    previous.disabled = !result?.available || current <= 1;
    next.disabled = !result?.available || current >= pages;
    const total = result?.matching;
    range.textContent = !result?.available ? "–" : total ? `${(result.page - 1) * result.size + 1}–${Math.min(result.page * result.size, total)} of ${total}` : "0 of 0";
  } };
}
