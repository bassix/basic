// DOM construction shared by all views. Runtime data enters the page only through textContent and attributes, never
// as HTML (R-51-14); static markup comes from the repository's own blocks.

// el creates an element: options.className, options.text (textContent), options.attrs; children are appended.
export function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined && options.text !== null) node.textContent = String(options.text);
  for (const [name, value] of Object.entries(options.attrs ?? {})) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

// setText replaces the text of the element with the ID; a missing element is no error (views share renderers).
export function setText(id, text) {
  const node = document.getElementById(id);
  if (node) node.textContent = text;
}

export const muted = (text) => el("span", { className: "muted", text });

// dataList renders [label, value] pairs as the div/dt/dd rows of a `.data-list`.
export function dataList(node, entries) {
  node.replaceChildren(...entries.map(([label, value]) => el("div", {}, [el("dt", { text: label }), el("dd", { text: value })])));
}

// keepScroll preserves scroll position and focus of a container across a redraw.
export function keepScroll(container, render) {
  const top = container.scrollTop;
  const focusedKey = container.contains(document.activeElement) ? document.activeElement?.dataset?.key : null;
  render();
  container.scrollTop = top;
  if (focusedKey) container.querySelector(`[data-key="${CSS.escape(focusedKey)}"]`)?.focus();
}

// selectChip marks one chip of a group as selected (class and aria-pressed).
export function selectChip(chips, selected) {
  for (const chip of chips) {
    chip.classList.toggle("selected", chip === selected);
    chip.setAttribute("aria-pressed", String(chip === selected));
  }
}
