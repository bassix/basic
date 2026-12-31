// The jobs of the full native end-to-end run (#1838). A job runs one group with `E2E_GROUP=<name>`; without it
// (local `yarn e2e`, a build-out) every project runs in one process, in the order its dependencies give.
//
// Why groups and not `--shard`: Playwright's `--shard` splits only the primary cases and runs every
// dependency project in full in every shard, so the serial `admin` project (and `website` behind `contact`)
// ran in all three shards and three shards bought almost nothing (run 4806: 29.1, 19.3 and 36.7 minutes of
// a 40 minute limit). A group is a set of whole projects: a project runs in exactly one group, so every
// case runs once in a full run, and its dependencies stay inside its group.
//
// Why the cross-group dependencies could go: they were ordering on one shared database, not data. `contact`
// waited for `website` and `admin` for `contact` so that the abuse budgets and the stored operator and
// settings rows of one journey do not meet another; `layout-terms` waited for `admin` because A11 switches
// the terms itself; `layout-admin` read the data of the admin journeys. Every group runs on its own stack
// with its own database, so those collisions cannot happen across groups. The admin journeys create their
// own accounts, reset the limits (resetLimits) and, where they need a contact request, send one
// (admin.spec.ts, layout-admin.spec.ts), so none of them needs a set-up of another project. Within a group
// the site setup prepares the inbox and outbox after `website`. Its dependent `contact` counts all requests
// and clears the mailbox. Its teardown `layout-admin` runs after contact even on failure (#2641).
// In the layout group `layout-shift` follows `layout`.
//
// A project missing here runs in no job: frontend/tools/e2e-projects.test.mjs fails on it.
export const E2E_GROUPS = {
  // The serial journeys of the real backend: A1 to A15 and every journey that signs in as an operator.
  admin: ['admin'],
  // The website, the contact flow and the admin pages measured at 1440 px.
  site: ['website', 'project', 'layout-admin-setup', 'contact', 'layout-admin'],
  // The public layout measurement on the production SSR build; the terms switch is its set-up and teardown.
  layout: ['layout-terms', 'layout-terms-off', 'layout', 'layout-shift'],
  // The v4 content model (#1889): the project exists only with E2E_CONTENT_MODEL=v4 and a stack switched to v4 with its
  // development fixture (.gitea/scripts/e2e-content-v4.sh); without the switch the group lists no case.
  'content-v4': ['content-v4'],
};

/**
 * File name of the blob report of a job. Playwright hashes the config path and the CLI arguments into the default name
 * (report.zip), and E2E_GROUP changes neither, so the three jobs would write the same name and the report job, which
 * downloads them into one folder, would keep only one (#1838). A group names its own file.
 */
export function blobFileName(group) {
  return `report-${group || 'all'}.zip`;
}
