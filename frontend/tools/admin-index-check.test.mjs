// Regression tests of the admin index check (`yarn test:tools`).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { NONCE, checkIndex } from './admin-index-check.mjs';

const n = `nonce="${NONCE}"`;
const good = `<html><head><style ${n}>@layer theme;</style><base href="/admin/">
<link rel="stylesheet" href="styles-ABCDEFGH.css" ${n} media="print"></head>
<body><bx-admin-root ngcspnonce="${NONCE}"></bx-admin-root><script src="main-ABCDEFGH.js" type="module" ${n}></script>
<script ${n}>document.querySelectorAll('link').forEach(function(l){l.media='all'})</script></body></html>`;

describe('checkIndex', () => {
  it('passes an index whose every script and style carries the nonce placeholder', () => {
    assert.deepEqual(checkIndex(good), []);
  });

  it('finds a script without nonce, an inline handler and a wrong base', () => {
    const bad = good
      .replace(`<script ${n}>`, '<script>')
      .replace('media="print"', `media="print" onload="this.media='all'"`)
      .replace('/admin/', '/');

    assert.deepEqual(checkIndex(bad), [
      'base href is not /admin/',
      'without nonce: <script>',
      'an inline event handler (on...=) needs unsafe-inline',
    ]);
  });

  it('requires the nonce on the root element for the styles Angular adds at runtime', () => {
    assert.deepEqual(checkIndex(good.replace(`ngcspnonce="${NONCE}"`, '')), [
      `the root element has no ngCspNonce="${NONCE}"`,
    ]);
  });
});
