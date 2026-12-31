import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { startService, stopService } from "./helpers/free-port.mjs";

test("only a confirmed collision retries on a new port", async () => {
  const ports = [];
  const allocate = () => 15000 + ports.length;
  const launch = (port, reason = "EADDRINUSE", code = 3) => {
    ports.push(port);
    const script = port === 15000
      ? `console.error("MCR: Port ${port} unavailable (${reason})"); process.exitCode = ${code}`
      : `console.log("MCR: http://127.0.0.1:${port}/")`;
    return spawn(process.execPath, ["-e", script]);
  };
  const service = await startService(launch, Date.now() + 3500, allocate);
  assert.deepEqual(ports, [15000, 15001]);
  assert.equal(service.port, 15001);
  assert.equal((await service.exited).code, 0);

  for (const [reason, code] of [["EACCES", 3], ["EADDRINUSE", 4]]) {
    ports.length = 0;
    await assert.rejects(startService((port) => launch(port, reason, code), Date.now() + 3500, allocate), /MCR exited/);
    assert.deepEqual(ports, [15000]);
  }
});

test("a service ignoring SIGTERM fails shutdown and is reaped", { timeout: 5000 }, async () => {
  const { child, exited } = await startService((port) => spawn(process.execPath, ["-e", `
    process.on("SIGTERM", () => {});
    setTimeout(() => process.exit(1), 3000);
    console.log("MCR: http://127.0.0.1:${port}/");
  `]), Date.now() + 3500, () => 15000);
  await assert.rejects(stopService(child, exited, 50), /MCR did not stop after SIGTERM/);
  assert.deepEqual(await exited, { code: null, signal: "SIGKILL" });
});

test("shutdown requires a clean exit after SIGTERM", async () => {
  for (const action of ["process.exit(0)", "process.exit(1)", 'process.kill(process.pid, "SIGKILL")']) {
    const { child, exited } = await startService((port) => spawn(process.execPath, ["-e", `
      process.on("SIGTERM", () => ${action});
      setTimeout(() => process.exit(2), 3000);
      console.log("MCR: http://127.0.0.1:${port}/");
    `]), Date.now() + 3500, () => 15000);
    if (action === "process.exit(0)") await stopService(child, exited);
    else await assert.rejects(stopService(child, exited), /MCR exited abnormally after SIGTERM/);
  }
});
