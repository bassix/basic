// Charts of the dashboard (issue #46) as inline SVG without a library: columns per day, a progress ring and a
// sparkline. Geometry (pure functions, testable without a DOM) is separate from drawing. Colors come only from CSS
// classes (series-1 … series-4, series-success, series-danger, series-neutral); text keeps the text colors. Every
// column chart has a legend for two or more series, a hover tooltip per day and a table view, so no value depends on
// color or hover alone.
import { el } from "./dom.js";
import { dayLabel, formatCompact, formatNumber } from "./format.js";

const SVG = "http://www.w3.org/2000/svg";
const HEIGHT = 180;
const PAD = { top: 12, right: 22, bottom: 22, left: 40 };
const MAX_BAR = 24;
const GAP = 2;

// niceMax rounds the axis maximum up to 1, 2 or 5 times a power of ten, so the ticks are clean numbers.
export function niceMax(value) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].map((step) => step * power).find((step) => step >= value);
}

// columnPath draws a column growing from the baseline; `rounded` gives it the 4 px rounded data end.
export function columnPath(x, y, width, height, rounded) {
  const r = rounded ? Math.min(4, width / 2, height) : 0;
  return `M${x},${y + height}V${y + r}${r ? `Q${x},${y} ${x + r},${y}` : ""}H${x + width - r}${r ? `Q${x + width},${y} ${x + width},${y + r}` : ""}V${y + height}Z`;
}

// columnLayout computes all marks of a column chart: per day the rectangles of the series (stacked with a 2 px gap,
// or grouped side by side), the axis maximum and the scale. Returns null when every value is zero, unless `hasValues`
// or a series' cached values carry measured data that still belongs in the tooltip and table.
export function columnLayout({ days, series, width, grouped = false, hasValues = false }) {
  if (days.length === 0) return null;
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const valueAt = (s, i) => s.values[i] ?? 0;
  const totals = days.map((_, i) => (grouped ? Math.max(0, ...series.map((s) => valueAt(s, i))) : series.reduce((sum, s) => sum + valueAt(s, i), 0)));
  const highest = Math.max(0, ...totals);
  const extra = hasValues || series.some((s) => Array.isArray(s.cached) && s.cached.some((v) => Number.isFinite(v) && v > 0));
  if (highest === 0 && !extra) return null;
  const max = niceMax(highest);
  const band = plotW / days.length;
  const y = (value) => PAD.top + plotH - (value / max) * plotH;
  const barW = Math.min(MAX_BAR, band * 0.6);
  const groupGap = Math.min(GAP, band * 0.2 / series.length);
  const groupW = Math.min(MAX_BAR, (band * 0.7 - groupGap * (series.length - 1)) / series.length);
  const columns = days.map((day, i) => {
    const marks = [];
    if (grouped) {
      const start = PAD.left + i * band + (band - (groupW * series.length + groupGap * (series.length - 1))) / 2;
      series.forEach((s, index) => {
        const value = valueAt(s, i);
        if (value > 0) marks.push({ className: s.className, x: start + index * (groupW + groupGap), y: y(value), width: groupW, height: Math.max(1, y(0) - y(value)), rounded: true });
      });
    } else {
      const x = PAD.left + i * band + (band - barW) / 2;
      const top = series.map((s) => valueAt(s, i) > 0).lastIndexOf(true);
      let base = 0;
      series.forEach((s, index) => {
        const value = valueAt(s, i);
        if (value <= 0) return;
        // Every segment above the first starts 2 px lower: the surface gap between stacked segments.
        const gap = base > 0 ? GAP : 0;
        marks.push({ className: s.className, x, y: y(base + value), width: barW, height: Math.max(1, y(base) - y(base + value) - gap), rounded: index === top });
        base += value;
      });
    }
    return { day, index: i, center: PAD.left + i * band + band / 2, hit: { x: PAD.left + i * band, width: band }, marks };
  });
  return { max, ticks: highest === 0 ? [0] : [0, max / 2, max], y, columns, labelEvery: Math.ceil(44 / band), plot: { top: PAD.top, height: plotH, left: PAD.left, right: width - PAD.right } };
}

function svg(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}

function svgText(text, attrs) {
  const node = svg("text", attrs);
  node.textContent = text;
  return node;
}

const key = (className) => el("span", { className: `chart-key ${className}` });

function legend(series) {
  return el("ul", { className: "chart-legend" }, series.map((s) => el("li", {}, [key(s.className), document.createTextNode(s.label)])));
}

function tableView(caption, days, series, format, note) {
  const head = el("tr", {}, [el("th", { text: "Day" }), ...series.map((s) => el("th", { text: s.label })), el("th", { text: "Note" })]);
  const rows = days.map((day, index) => el("tr", {}, [el("td", { text: dayLabel(day) }), ...series.map((s) => el("td", { text: format(s.values[index], index, s) })), el("td", { text: note(index) ?? "–" })]));
  return el("details", { className: "chart-table" }, [el("summary", { text: "Table view" }), el("table", { className: "live-table" }, [el("caption", { className: "sr-only", text: caption }), head, ...rows])]);
}

// bindTooltip shows the values of one day next to its column; the hit target is the whole day column.
function bindTooltip(hit, tooltip, { day, index, center }, series, format, width, note) {
  const values = series.map((s) => `${s.label} ${format(s.values[index], index, s)}`);
  const extra = note(index);
  hit.append(svg("title", {}, [document.createTextNode(`${dayLabel(day)}: ${values.join(" · ")}${extra ? ` (${extra})` : ""}`)]));
  hit.addEventListener("pointerenter", () => {
    tooltip.replaceChildren(el("strong", { text: dayLabel(day) }), ...series.map((s) => el("span", {}, [key(s.className), document.createTextNode(`${s.label}: ${format(s.values[index], index, s)}`)])), ...(extra ? [el("em", { text: extra })] : []));
    const left = (center / width) * 100;
    tooltip.classList.toggle("flip", left > 60);
    tooltip.style.setProperty("--x", `${left}%`);
    tooltip.hidden = false;
  });
  hit.addEventListener("pointerleave", () => (tooltip.hidden = true));
}

// columnChart renders columns per day into `figure` (a <figure>). `series` is [{ label, className, values }] in fixed
// order. Stacked (default) for parts of one whole; `grouped` for measures that do not add up (opened and closed).
// `note(index)` qualifies a day (e.g. incomplete data) in tooltip, hover title and table; `format(value, index)` may
// mark such values; `empty` replaces the sentence for a period without values.
export function columnChart(figure, { title, days, series, format = formatNumber, width = 0, grouped = false, hasValues = false, note = () => null, empty = "No values in this period." }) {
  const w = Math.max(280, Math.round(width || figure.clientWidth || 560));
  const layout = columnLayout({ days, series, width: w, grouped, hasValues });
  if (!layout) {
    // No value in the whole period: a sentence instead of an empty axis with fractional ticks.
    figure.replaceChildren(el("p", { className: "empty", text: empty }));
    return;
  }
  const root = svg("svg", { viewBox: `0 0 ${w} ${HEIGHT}`, width: "100%", height: HEIGHT, role: "img", "aria-label": title, class: "chart" });
  for (const tick of layout.ticks) {
    root.append(svg("line", { x1: layout.plot.left, x2: layout.plot.right, y1: layout.y(tick), y2: layout.y(tick), class: tick === 0 ? "chart-axis" : "chart-gridline" }));
    root.append(svgText(formatCompact(tick), { x: layout.plot.left - 6, y: layout.y(tick) + 3, "text-anchor": "end", class: "chart-tick" }));
  }
  const tooltip = el("div", { className: "chart-tooltip" });
  tooltip.hidden = true;
  for (const column of layout.columns) {
    for (const mark of column.marks) root.append(svg("path", { d: columnPath(mark.x, mark.y, mark.width, mark.height, mark.rounded), class: `chart-bar ${mark.className}` }));
    if ((days.length - 1 - column.index) % layout.labelEvery === 0) root.append(svgText(dayLabel(column.day), { x: column.center, y: HEIGHT - 6, "text-anchor": "middle", class: "chart-tick" }));
    const hit = svg("rect", { x: column.hit.x, y: layout.plot.top, width: column.hit.width, height: layout.plot.height, class: "chart-hit" });
    bindTooltip(hit, tooltip, column, series, format, w, note);
    root.append(hit);
  }
  // An open table view stays open across redraws (polling, resize).
  const table = tableView(title, days, series, format, note);
  table.open = Boolean(figure.querySelector?.("details.chart-table")?.open);
  figure.replaceChildren(el("div", { className: "chart-plot" }, [root, tooltip]), ...(series.length > 1 ? [legend(series)] : []), table);
}

// ring renders a progress ring from 0 to 1; null or 0 shows only the track. The value itself is written next to it.
export function ring(fraction, label) {
  const r = 26;
  const length = 2 * Math.PI * r;
  const root = svg("svg", { viewBox: "0 0 64 64", width: 64, height: 64, class: "chart-ring", role: "img", "aria-label": label });
  root.append(svg("circle", { cx: 32, cy: 32, r, class: "ring-track" }));
  if (fraction !== null && fraction > 0) root.append(svg("circle", { cx: 32, cy: 32, r, class: "ring-value", "stroke-dasharray": `${Math.min(1, fraction) * length} ${length}`, transform: "rotate(-90 32 32)" }));
  return root;
}

// sparkline renders a small 2 px line of the values with an end dot; fewer than two values render nothing.
export function sparkline(values, label) {
  const points = values.filter((v) => Number.isFinite(v));
  if (points.length < 2) return el("span");
  const w = 96;
  const h = 24;
  const max = Math.max(...points, 1);
  const step = (w - 8) / (values.length - 1);
  const yOf = (v) => (h - 4 - (v / max) * (h - 8)).toFixed(1);
  const d = values.map((v, i) => !Number.isFinite(v) ? "" : `${Number.isFinite(values[i - 1]) ? "L" : "M"}${(4 + i * step).toFixed(1)},${yOf(v)}`).join("");
  const root = svg("svg", { viewBox: `0 0 ${w} ${h}`, width: w, height: h, class: "sparkline", role: "img", "aria-label": label });
  root.append(svg("path", { d, class: "sparkline-line" }));
  if (Number.isFinite(values.at(-1))) root.append(svg("circle", { cx: w - 4, cy: yOf(values.at(-1)), r: 3, class: "sparkline-end" }));
  return root;
}
