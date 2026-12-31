import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const styles = name => readFileSync(new URL("../../frontend/styles/" + name + ".css", import.meta.url), "utf8");
const themes = styles("foundation/themes");
const dashboard = styles("patterns/dashboard");
const mix = (base, tint, fraction) => base.map((v, i) => v + (tint[i] - v) * fraction);
const linear = rgb => rgb.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const dot = ([r, g, b], [x, y, z]) => r * x + g * y + b * z;
function contrast(a, b) {
  const [lo, hi] = [a, b].map(rgb => dot(linear(rgb), [0.2126, 0.7152, 0.0722]) + 0.05).sort((x, y) => x - y);
  return hi / lo;
}

// Machado et al. (2009), full severity, applied in linear sRGB before D65 Lab conversion.
const vision = {
  standard: null,
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
};
function lab(color, matrix) {
  const rgb = linear(color);
  const sample = matrix ? matrix.map(row => Math.max(0, Math.min(1, dot(row, rgb)))) : rgb;
  const f = t => t > (6 / 29) ** 3 ? Math.cbrt(t) : t * (29 / 6) ** 2 / 3 + 4 / 29;
  const x = f(dot(sample, [0.4124564, 0.3575761, 0.1804375]) / 0.95047);
  const y = f(dot(sample, [0.2126729, 0.7151522, 0.072175]));
  const z = f(dot(sample, [0.0193339, 0.119192, 0.9503041]) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

// CIEDE2000 with unit parametric factors. Hue angles are in degrees.
function distance([l1, a1, b1], [l2, a2, b2]) {
  const rad = Math.PI / 180;
  const cos = d => Math.cos(d * rad);
  const weight = c => Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7));
  const scale = 1.5 - weight((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2) / 2;
  const c1 = Math.hypot(a1 * scale, b1), c2 = Math.hypot(a2 * scale, b2);
  const hue = (a, b) => (Math.atan2(b, a * scale) / rad + 360) % 360;
  const h1 = hue(a1, b1), h2 = hue(a2, b2);
  const wrap = Math.abs(h2 - h1) > 180;
  const dh = !c1 || !c2 ? 0 : h2 - h1 + (wrap ? (h2 > h1 ? -360 : 360) : 0);
  const h = !c1 || !c2 ? h1 + h2 : ((h1 + h2) / 2 + (wrap ? 180 : 0)) % 360;
  const c = (c1 + c2) / 2;
  const t = 1 - 0.17 * cos(h - 30) + 0.24 * cos(2 * h) + 0.32 * cos(3 * h + 6) - 0.20 * cos(4 * h - 63);
  const offset = ((l1 + l2) / 2 - 50) ** 2;
  const L = (l2 - l1) / (1 + 0.015 * offset / Math.sqrt(20 + offset));
  const C = (c2 - c1) / (1 + 0.045 * c);
  const H = 2 * Math.sqrt(c1 * c2) * Math.sin(dh * rad / 2) / (1 + 0.015 * c * t);
  const rotation = -2 * weight(c) * Math.sin(60 * rad * Math.exp(-(((h - 275) / 25) ** 2)));
  return Math.sqrt(L * L + C * C + H * H + rotation * C * H);
}

test("totals use series tints over alternating rows and an opaque sticky first column", () => {
  for (const slot of [1, 2, 3, 4]) {
    assert.ok(dashboard.includes(`.totals-series-${slot} { --group-color: var(--color-series-${slot});`));
  }
  assert.match(dashboard, /\.totals-sum\s*\{\s*--group-color: var\(--color-text\)/);
  assert.match(dashboard, /\.token-totals tbody tr:nth-child\(even\)\s*\{\s*--row-surface: color-mix/);
  assert.match(dashboard, /\.token-totals .live-table :is\(th, td\):first-child\s*\{[^}]*position: sticky;[^}]*background: var\(--row-surface, var\(--color-surface\)\)/);
});

test("CIEDE2000 matches the first Sharma reference pair", () => {
  assert.equal(distance([50, 2.6772, -79.7751], [50, 0, -82.7485]).toFixed(4), "2.0425");
});

for (const theme of ["dark", "light"]) {
  const css = themes.split('[data-theme="' + theme + '"] {')[1].split("}")[0];
  const color = key => css.split("--color-" + key + ": #")[1].slice(0, 6).match(/../g).map(hex => parseInt(hex, 16) / 255);
  const surface = color("surface"), text = color("text");
  const series = [1, 2, 3, 4].map(i => color("series-" + i));
  test(theme + " agy marks remain distinguishable", t => {
    const ratio = contrast(series[3], surface);
    t.diagnostic("Card contrast " + ratio.toFixed(2));
    assert.ok(ratio >= 3);
    for (const [mode, matrix] of Object.entries(vision)) {
      const differences = series.slice(0, 3).map(other => distance(lab(series[3], matrix), lab(other, matrix)));
      t.diagnostic(mode + " " + differences.map(d => d.toFixed(2)).join(", "));
      assert.ok(Math.min(...differences) >= (matrix ? 10 : 20));
    }
  });

  test(theme + " totals text meets AA on both row surfaces across all groups", t => {
    const stripe = Number(dashboard.match(/color-mix\(in srgb, var\(--color-text\) (\d+)%/)[1]) / 100;
    const tint = Number(dashboard.match(/color-mix\(in srgb, var\(--group-color\) (\d+)%/)[1]) / 100;
    assert.ok(stripe > 0 && tint > 0);
    const ratios = [surface, mix(surface, text, stripe)].flatMap(row =>
      [...series, text, row].map(group => contrast(text, mix(row, group, tint))));
    t.diagnostic("Minimum text contrast " + Math.min(...ratios).toFixed(2));
    assert.ok(Math.min(...ratios) >= 4.5);
  });
}
