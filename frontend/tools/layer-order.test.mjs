import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkInlineProperties, checkLayerOrder } from './layer-order.mjs';

const statement = '@layer theme, base, components, utilities;';
const base = '@layer base { body { margin: 0; } }';
const style = css => `<html><head><style>${css}</style></head></html>`;

it('rejects missing, deferred and late registrations for inline Tailwind reads', () => {
  const read = '.cell { border-style: var(--tw-border-style); }';
  const registration =
    '@property --tw-border-style { syntax: "*"; inherits: false; initial-value: solid; }';
  assert.throws(() => checkInlineProperties(style(read)), /--tw-border-style before/);
  assert.throws(
    () => checkInlineProperties(`<link rel="stylesheet" href="registry.css">${style(read)}`),
    /before/,
  );
  assert.throws(() => checkInlineProperties(style(read + registration)), /before/);
  assert.throws(
    () => checkInlineProperties(style(`@media print { ${registration} }${read}`)),
    /before/,
  );
  assert.throws(
    () => checkInlineProperties(`<style media="print">${registration}</style>${style(read)}`),
    /before/,
  );
  assert.deepEqual(checkInlineProperties(`<style>${registration}</style>${style(read)}`), {
    registered: 1,
    reads: 1,
  });
});

describe('rendered CSS layer order', () => {
  it('accepts the statement before the base block, including minified whitespace', () => {
    assert.doesNotThrow(() => checkLayerOrder(style(`${statement}${base}`)));
    assert.doesNotThrow(() =>
      checkLayerOrder(style(`@layer theme,base,\ncomponents, utilities;${base}`)),
    );
  });

  it('rejects a missing statement', () => {
    assert.throws(() => checkLayerOrder(style(base)), /missing @layer theme/);
  });

  it('rejects the statement after the base block', () => {
    assert.throws(() => checkLayerOrder(style(`${base}${statement}`)), /must precede/);
  });

  it('rejects an earlier layer block even when base comes later', () => {
    assert.throws(
      () => checkLayerOrder(style(`@layer theme {}${statement}${base}`)),
      /must precede/,
    );
  });

  it('checks separate style elements in document order', () => {
    assert.doesNotThrow(() => checkLayerOrder(`<style>${statement}</style><style>${base}</style>`));
    assert.throws(
      () => checkLayerOrder(`<style>${base}</style><style>${statement}</style>`),
      /must precede/,
    );
  });

  it('ignores statements in comments or outside style elements', () => {
    assert.throws(
      () => checkLayerOrder(style(`/* ${statement} */${base}`)),
      /missing @layer theme/,
    );
    assert.throws(
      () => checkLayerOrder(`<script>${statement}</script>${style(base)}`),
      /missing @layer theme/,
    );
  });

  it('rejects missing inline base CSS', () => {
    assert.throws(() => checkLayerOrder(style(statement)), /missing an @layer base block/);
  });
});
