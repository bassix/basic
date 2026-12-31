import { test as base } from '../helpers/browser';
import { requireModules } from '../helpers/modules';
import { manifest } from '../playwright.gate.config';

import {
  GATE_CLEANUP_TIMEOUT_MS,
  type GateCleanup,
  gateCleanupLedger,
  withGateFinalizer,
} from './fixtures';

export const test = base.extend<{ gateCleanup: GateCleanup }>({
  gateCleanup: [
    async ({ request }, use, testInfo) => {
      const entry = manifest.find(
        entry => entry.status === 'implemented' && entry.title === testInfo.title,
      );
      if (entry?.module) {
        const api = process.env['E2E_API_URL'] ?? 'http://127.0.0.1:10201';
        await requireModules(request, testInfo, [entry.module], api);
      }

      const ledger = gateCleanupLedger();
      try {
        await use(ledger.defer);
      } finally {
        await withGateFinalizer(
          () => ledger.run(),
          () => {
            if (
              testInfo.timeout !== entry?.budgetMs ||
              testInfo.expectedStatus !== 'passed' ||
              testInfo.status === 'skipped'
            ) {
              // A failure annotation must not turn this teardown refusal into an expected failure.
              testInfo.expectedStatus = 'passed';
              throw new Error('Gate runtime contract changed: budget or expected passing status');
            }
          },
        );
      }
    },
    { timeout: GATE_CLEANUP_TIMEOUT_MS, auto: true },
  ],
});

// Anonymous scopes keep source selectors intact and expose budgets in Playwright --list output.
export function gateCase(id: string, define: () => void): void {
  const entry = manifest.find(entry => entry.status === 'implemented' && entry.ids.includes(id));
  if (!entry) throw new Error('Gate test has no manifest budget');
  test.describe(() => {
    test.describe.configure({ timeout: entry.budgetMs });
    define();
  });
}
