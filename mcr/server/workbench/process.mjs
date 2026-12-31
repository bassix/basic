// One agent run as its own process group (R-54-04, R-54-05): no shell, the prompt on stdin, a time limit and an output
// limit; cancel, time limit and oversized output end the whole group (SIGTERM, SIGKILL after 5 s). Only the last
// `tailBytes` of the output are kept, filtered while streaming (output.mjs).
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { createOutputTail } from "./output.mjs";

const KILL_GRACE_MS = 5000;

// startProcess returns { done, cancel, output }: `done` resolves with { code, reason, output, bytes } where reason is
// null for a normal end, otherwise "cancelled", "timeout", "output limit" or "not startable"; output() is the live tail.
export function startProcess({ command, args, cwd, env, input, timeoutMs, maxBytes, tailBytes, spawnImpl = spawn }) {
  const child = spawnImpl(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true, windowsHide: true });
  const tail = createOutputTail(tailBytes);
  // One decoder per stream: a character split across two chunks stays whole.
  const decoders = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
  let bytes = 0;
  let reason = null;
  let grace = null;
  const killGroup = (signal) => {
    try {
      process.kill(-child.pid, signal);
    } catch {
      // Group already empty.
    }
  };
  const stop = (why) => {
    if (reason) return;
    reason = why;
    killGroup("SIGTERM");
    grace = setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS);
    grace.unref?.();
  };
  const timer = setTimeout(() => stop("timeout"), timeoutMs);
  const collect = (stream) => (chunk) => {
    bytes += chunk.length;
    if (bytes > maxBytes) return stop("output limit");
    tail.push(decoders[stream].write(chunk), stream);
  };
  child.stdout?.on("data", collect("stdout"));
  child.stderr?.on("data", collect("stderr"));
  child.stdin?.on("error", () => {});
  child.stdin?.end(input);
  const done = new Promise((resolve) => {
    const finish = (code) => {
      clearTimeout(timer);
      clearTimeout(grace);
      // Leftover child processes of the agent end with it.
      killGroup("SIGKILL");
      tail.end();
      resolve({ code, reason, output: tail.text(), bytes });
    };
    child.on("error", () => {
      reason ??= "not startable";
      finish(null);
    });
    child.on("close", (code) => finish(code));
  });
  return { done, cancel: () => stop("cancelled"), output: () => tail.text() };
}
