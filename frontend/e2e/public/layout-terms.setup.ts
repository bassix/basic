/// <reference types="node" />
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { test } from '@playwright/test';

import { sql } from '../helpers/native';

import { LAYOUT_TERMS } from './layout-terms';

// The terms exist only while they are switched on (#510). The layout measurement switches them on once for its whole
// run (project `layout-terms`, before `layout`) and back to the stored value once after it (project `layout-terms-off`,
// its teardown), never per worker, so no worker measures a page that another one has just switched off.

test('switch the terms on for the layout measurement', () => {
  const stored = sql('SELECT legal_terms FROM settings')[0]?.['legal_terms'] ?? 0;

  mkdirSync(dirname(LAYOUT_TERMS), { recursive: true });
  writeFileSync(LAYOUT_TERMS, JSON.stringify({ legalTerms: Number(stored) }));
  sql('UPDATE settings SET legal_terms = 1');
});
