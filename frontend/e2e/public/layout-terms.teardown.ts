/// <reference types="node" />
import { existsSync, readFileSync, rmSync } from 'node:fs';

import { test } from '@playwright/test';

import { sql } from '../helpers/native';

import { LAYOUT_TERMS } from './layout-terms';

// The teardown of project `layout-terms` (#510): the terms switch gets back the value it had before the measurement.
test('restore the terms switch after the layout measurement', () => {
  const { legalTerms = 0 } = existsSync(LAYOUT_TERMS)
    ? (JSON.parse(readFileSync(LAYOUT_TERMS, 'utf8')) as { legalTerms?: number })
    : {};

  sql('UPDATE settings SET legal_terms = ?', legalTerms);
  rmSync(LAYOUT_TERMS, { force: true });
});
