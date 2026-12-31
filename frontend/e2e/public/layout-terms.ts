/// <reference types="node" />
import { join } from 'node:path';

import { ROOT } from '../helpers/native';

/** Where `layout-terms.setup.ts` keeps the stored terms switch until `layout-terms.teardown.ts` restores it. */
export const LAYOUT_TERMS = join(ROOT, 'frontend', 'tmp', 'e2e', 'layout-terms.json');
