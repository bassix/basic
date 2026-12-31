// Statistics source (R-51-09, catalog Q-STATS): `bin/ai-log-stats.sh --no-gitea` only if the script exists in the observed
// state, without tokens in the environment, with a time limit and only when the ai-log signature has changed.
import { lstatSync } from "node:fs";
import { realInside } from "./files.mjs";
import { minimalEnv, runFixed } from "./run-fixed.mjs";
import { createWorkJail } from "../jail.mjs";

const SCRIPT = "bin/ai-log-stats.sh";
const MAX_LINES = 400;

export function createStatsAdapter({ root, tmpDir, timeoutMs = 120000, intervalS = 300 }) {
  const jail = createWorkJail(tmpDir);
  let lastSignature = null;
  let lastData = null;
  return {
    id: "stats",
    dependsOn: "ailog",
    outsideBudget: true,
    intervalS,
    async run({ signal, dependency } = {}) {
      // Real path of the script within the real project root, even with a linked bin/ (review #14).
      const script = realInside(root, SCRIPT);
      if (script === null || !lstatSync(script).isFile()) return { unavailable: `${SCRIPT} missing in the observed state (arrives with #4)` };
      const signature = dependency?.signature ?? null;
      if (signature && signature === lastSignature && lastData) return { data: lastData };
      // The script writes only under TMPDIR/HOME; the storage limit is checked right before the start.
      const work = jail.check();
      const output = await runFixed("bash", [script, "--no-gitea"], {
        cwd: root,
        timeoutMs,
        signal,
        env: minimalEnv({ HOME: work, TMPDIR: work, AI_LOG_STATS_ROOT: work, BASIC_ROOT: root }),
        maxBuffer: 1024 * 1024,
      });
      const lines = output.split("\n").slice(0, MAX_LINES);
      lastSignature = signature;
      lastData = { lines, truncated: output.split("\n").length > MAX_LINES };
      return { data: lastData };
    },
  };
}
