import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type * as layoutHelper from '../../../e2e/helpers/layout';
import type { TokenBase } from '../basics/types';

const DEFAULTS = JSON.parse(
  readFileSync(join(__dirname, '../../../../design/tokens.default.json'), 'utf8'),
) as TokenBase;

const project = mkdtempSync(join(tmpdir(), 'project-tokens-'));

/** The layout measurement of the browser tests, read against the token file of a project (`design/tokens.json`). */
function measurementFor(admin: Partial<TokenBase['layout']['admin']>): typeof layoutHelper {
  mkdirSync(join(project, 'design'), { recursive: true });
  writeFileSync(
    join(project, 'design/tokens.json'),
    JSON.stringify({ ...DEFAULTS, layout: { ...DEFAULTS.layout, admin } }),
  );
  jest.resetModules();
  jest.doMock('@playwright/test', () => ({}));
  jest.doMock('../../../e2e/helpers/native', () => ({ ROOT: project }));

  return jest.requireActual('../../../e2e/helpers/layout');
}

afterAll(() => rmSync(project, { recursive: true, force: true }));

describe('layout measurement of a project token file', () => {
  it('measures the starter admin layer where the file of a build-out does not state it (issue 2599)', () => {
    const { formWidth, workspaceWidth, insetMax } = DEFAULTS.layout.admin;
    const { expectedFor, sidebarWidth } = measurementFor({ formWidth, workspaceWidth, insetMax });

    expect(expectedFor(390).adminGutter).toBe(16);
    expect(expectedFor(1440).adminGutter).toBe(24);
    expect(sidebarWidth(1024, 16)).toBe(64);
    expect(sidebarWidth(1440, 16)).toBe(256);
  });

  it('measures the values a file states', () => {
    const { expectedFor } = measurementFor({
      ...DEFAULTS.layout.admin,
      gutter: { compact: 12, default: 32 },
    });

    expect(expectedFor(390).adminGutter).toBe(12);
    expect(expectedFor(1440).adminGutter).toBe(32);
  });
});
