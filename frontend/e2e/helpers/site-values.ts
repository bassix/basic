import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { siteValues } from '../../tools/site-values.mjs';

// The browser tests read these values from the text of libs/project/site.ts and never load the file: a project may put
// a component into a slot there, and Playwright cannot load Angular (issue 3037, tools/e2e-imports.test.mjs).
const values = siteValues(readFileSync(join(__dirname, '../../libs/project/site.ts'), 'utf8'));

export const SITE_NAME: string = values.name;
export const STARTER_PRESENTATION: boolean = values.presentation;
