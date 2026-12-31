import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Ask Playwright for the same projects without its demo exclusion. The tag is supplied by the configuration;
// neither this reporter nor CI carries a second inventory of demo journeys. --list starts no servers or browsers.
export default class BuildOutReporter {
  constructor({ tag }) {
    this.tag = tag;
  }

  onBegin(config) {
    const output = execFileSync(
      process.execPath,
      [
        require.resolve('@playwright/test/cli'),
        ...process.argv.slice(2),
        '-c',
        config.configFile,
        '--list',
        '--no-deps',
        '--reporter=json',
        '--grep-invert',
        '(?!)',
      ],
      {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, E2E_LIST_STARTER_DEMO: '1' },
      },
    );
    const journeys = [];
    const walk = (node, parents = []) => {
      const titles = [...parents, node.title].filter(Boolean);
      for (const spec of node.specs ?? []) {
        // Playwright's JSON reporter omits the leading @ from tags.
        if (!spec.tags.includes(this.tag.slice(1))) continue;
        for (const test of spec.tests) {
          journeys.push(`[${test.projectName}] ${[...titles, spec.title].join(' › ')}`);
        }
      }
      for (const child of node.suites ?? []) walk(child, titles);
    };
    for (const node of JSON.parse(output).suites ?? []) walk(node);
    console.error(`Build-out: skipped ${journeys.length} starter-demo journeys (${this.tag}):`);
    for (const journey of journeys) console.error(`  - ${journey}`);
  }
}
