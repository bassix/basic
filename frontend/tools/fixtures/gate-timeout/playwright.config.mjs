export default {
  testDir: '.',
  testMatch: 'timeout.spec.mjs',
  workers: 1,
  retries: 0,
  captureGitInfo: { commit: false, diff: false },
  reporter: 'json',
  outputDir: process.env.GATE_TIMEOUT_MARKER + 'results',
};
