import { createServer } from "node:net";

export async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// The reservation ends before main.mjs binds. Another service could answer
// health probes until our own child announces its listener.
export async function startService(launch, deadline, allocate = freePort) {
  for (let attempt = 1; ; attempt++) {
    const port = await allocate();
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("MCR startup timed out");
    const child = launch(port);
    let stdout = "";
    let stderr = "";
    const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
    let timer;
    try {
      const ready = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.stdout.setEncoding("utf8").on("data", (chunk) => {
          stdout = (stdout + chunk).slice(-2000);
          if (stdout.includes(`MCR: http://127.0.0.1:${port}/`)) resolve(true);
        });
        child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr = (stderr + chunk).slice(-2000); });
        // close follows exit and the last stderr chunk.
        child.once("close", () => resolve(false));
        timer = setTimeout(() => reject(new Error("MCR startup timed out")), remaining);
      });
      if (ready) return { child, port, exited, diagnostics: () => stderr || stdout };
      const collision = `MCR: Port ${port} unavailable (EADDRINUSE)`;
      if (attempt >= 3 || child.exitCode !== 3 || !stderr.split("\n").includes(collision)) {
        throw new Error(`MCR exited (${child.exitCode ?? child.signalCode}): ${stderr || stdout}`);
      }
    } catch (error) {
      if (child.exitCode === null && child.signalCode === null && child.kill("SIGKILL")) await exited;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function stopService(child, exited, timeoutMs = 9000) {
  if (child.exitCode !== null || child.signalCode !== null) throw new Error("MCR exited before SIGTERM");
  child.kill("SIGTERM");
  let timer;
  try {
    const { code, signal } = await Promise.race([exited, new Promise((_, reject) => {
      timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("MCR did not stop after SIGTERM"));
      }, timeoutMs);
    })]);
    if (code !== 0 || signal !== null) throw new Error(`MCR exited abnormally after SIGTERM (${code ?? signal})`);
  } finally {
    clearTimeout(timer);
  }
}
