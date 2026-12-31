import { basename } from 'node:path';

// A runtime skip normally leaves Playwright green. Check the suite too, so a
// missing file or an unstarted journey cannot pass.
export default class CustomerReporter {
  onBegin(_config, suite) {
    this.suite = suite;
  }

  onEnd() {
    const missing = new Set(['customer-people.spec.ts', 'customer-cookies.spec.ts']);
    const problems = [];
    for (const test of this.suite.allTests()) {
      const file = basename(test.location.file);
      missing.delete(file);
      if (!file.startsWith('customer-') || file === 'customer-account.spec.ts')
        problems.push(`unexpected file ${file}`);
      if (
        test.results.some(result => result.status === 'skipped') ||
        test.results.at(-1)?.status !== 'passed'
      )
        problems.push(`incomplete journey in ${file} line ${test.location.line}`);
    }
    for (const file of missing) problems.push(`missing ${file}`);
    if (problems.length) {
      console.error('Customer area:', problems.join(', '));
      return { status: 'failed' };
    }
  }
}
