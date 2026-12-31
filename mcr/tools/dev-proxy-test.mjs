// Real isolated nginx -> MCR regression. Own synthetic accounts and explicitly configured listeners only.
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { isIP } from "node:net";
import { tmpdir, type as osType } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const port = Number(process.env.MCR_PROXY_NODE_PORT ?? 10323), proxyPort = Number(process.env.MCR_PROXY_TEST_PORT ?? 10324);
const lan = process.env.MCR_PROXY_TEST_LAN === "1", host = process.env.MCR_PROXY_TEST_HOST ?? "127.0.0.1";
const peer = process.env.MCR_PROXY_TEST_SSH;
assert([port, proxyPort].every(value => Number.isInteger(value) && value > 1024 && value < 65536) && port !== proxyPort);
assert(isIP(host) === 4 && (!lan || !host.startsWith("127.") && host !== "0.0.0.0"), "LAN proof requires an explicit IPv4 host");
assert(!peer || /^[a-zA-Z0-9_.-]+@[a-zA-Z0-9_.-]+$/.test(peer), "Invalid test peer");
const output = resolve(process.env.MCR_PROXY_EVIDENCE_DIR ?? ".cache/mcr-proxy-test");
mkdirSync(output, { recursive: true, mode: 0o700 });
const report = { at: new Date().toISOString(), synthetic: true, lan, checks: [], second_host: null };
const check = (name, ok) => { report.checks.push({ name, ok: Boolean(ok) }); assert(ok, name); };
const directory = mkdtempSync(join(tmpdir(), "mcr-proxy-test-"));
const name = `mcr-759-proxy-${process.pid}`;
const password = ["NOT-A-REAL", "PROXY-CANARY", "759"].join("-");
const rows = ["local-native", "local-docker", "dev", "stage"].map((environment, index) => ({ id: `qa${index}`, environment, label: `Synthetic ${environment}`, username: `qa${index}@example.test`, role: "Test", password }));
let child, container = null;
const cidFile = join(directory, "container.cid");
report.phase = "ports";
const docker = args => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 }).trim();
const call = (targetPort, path, { hostname = `127.0.0.1:${targetPort}`, method = "GET", origin, guard, body } = {}) => new Promise((done, reject) => {
  const req = request({ host: "127.0.0.1", port: targetPort, path, method, headers: { Host: hostname, ...(origin ? { Origin: origin } : {}), ...(guard ? { "X-MCR-Request": guard } : {}) } }, res => {
    let text = ""; res.on("data", part => { text += part; });
    res.on("end", () => done({ status: res.statusCode, headers: res.headers, text }));
  });
  req.setTimeout(3000, () => req.destroy(Error("Preview request timeout"))); req.on("error", reject); req.end(body);
});
async function ready(targetPort, path) {
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    try { if ((await call(targetPort, path)).status === 200) return; } catch { /* Own preview startup only. */ }
    await delay(150);
  }
  throw Error("Preview did not start");
}
async function stopChild() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(done => child.once("exit", done)); child.kill("SIGTERM");
  await Promise.race([exited, delay(3000)]);
  if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await Promise.race([exited, delay(1000)]); }
}
try {
  for (const value of [port, proxyPort]) {
    // Fail on a listener; never stop/reuse another process's service.
    let listener = "";
    try { listener = execFileSync("lsof", [`-iTCP:${value}`, "-sTCP:LISTEN"], { encoding: "utf8" }); } catch (error) { if (error.status !== 1) throw error; }
    assert(!listener, "Preview port is occupied");
  }
  report.phase = "native-start";
  mkdirSync(join(directory, "state"), { mode: 0o700 });
  writeFileSync(join(directory, ".accounts.json"), JSON.stringify({ version: 1, accounts: rows }), { mode: 0o600 });
  const env = [
    `MCR_PORT=${port}`, `MCR_BIND=${lan ? "0.0.0.0" : "127.0.0.1"}`, `MCR_HOSTS=${host},mcr.proxy.test,host.docker.internal`, `MCR_DATA_DIR=${join(directory, "state")}`,
    "MCR_SOURCE_INTERVAL=3600", "MCR_PROBE_MODE=native", "MCR_PROBE_HOST=127.0.0.1", `MCR_DEV_BASE_URL=http://127.0.0.1:${port}/`, `MCR_STAGE_BASE_URL=http://127.0.0.1:${port}/`,
    ...["CADDY_PORT", "NGINX_PORT", "MAILER_WEB_PORT", "ADMINER_PORT", "PHPMYADMIN_PORT", "NATIVE_PUBLIC_PORT", "NATIVE_ADMIN_PORT", "SYMFONY_PORT", "NATIVE_MAILER_WEB_PORT", "PUBLIC_DEV_PORT", "ADMIN_DEV_PORT", "SSR_PORT"].map(key => `${key}=${port}`),
  ];
  writeFileSync(join(directory, ".env"), env.join("\n") + "\n", { mode: 0o600 });
  child = spawn(process.execPath, [join(root, "mcr/server/main.mjs")], { cwd: root, env: { PATH: process.env.PATH, TZ: "UTC", MCR_PROJECT_ROOT: directory }, stdio: "ignore" });
  child.on("error", () => {});
  await ready(port, "/api/health");
  report.phase = "nginx-image";
  const image = /^FROM ([^\s]+)/m.exec(readFileSync(join(root, "docker/nginx/Dockerfile"), "utf8"))[1];
  try { docker(["image", "inspect", image]); } catch { docker(["pull", image]); }
  const config = `worker_processes 1; pid /tmp/nginx.pid; error_log stderr warn;
events { worker_connections 1024; }
http { include /etc/nginx/mime.types; access_log off;
client_body_temp_path /tmp/client_temp; proxy_temp_path /tmp/proxy_temp;
fastcgi_temp_path /tmp/fastcgi_temp; uwsgi_temp_path /tmp/uwsgi_temp; scgi_temp_path /tmp/scgi_temp;
limit_conn_zone $binary_remote_addr zone=per_ip_dev:1m;
server { listen 8080; server_name _; set $forwarded_proto $scheme; set $client_addr $remote_addr; set $forwarded_port $server_port;
include /tmp/mcr-dev.inc; } }\n`;
  writeFileSync(join(directory, "nginx.conf"), config);
  const template = process.env.MCR_PROXY_TEMPLATE ? resolve(process.env.MCR_PROXY_TEMPLATE) : join(root, "docker/nginx/mcr-dev.inc.template");
  const args = ["run", "--detach", "--cidfile", cidFile, "--name", name, "--label", "basic.issue=759", "--add-host", "host.docker.internal:host-gateway", "--user", "101:101", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--memory=128m", "--pids-limit=100", "--tmpfs", "/tmp:rw,nosuid,noexec,size=32m", "--publish", `${lan ? "0.0.0.0" : "127.0.0.1"}:${proxyPort}:8080`,
    "--env", "NGINX_ENVSUBST_OUTPUT_DIR=/tmp", "--env", "NGINX_ENVSUBST_FILTER=^EDGE_", "--env", `EDGE_MCR_UPSTREAM=host.docker.internal:${port}`, "--env", `EDGE_MCR_PORT=${port}`,
    "--mount", `type=bind,src=${join(directory, "nginx.conf")},dst=/etc/nginx/nginx.conf,readonly`,
    "--mount", `type=bind,src=${template},dst=/etc/nginx/templates/mcr-dev.inc.template,readonly`,
    "--mount", `type=bind,src=${join(root, "docker/nginx/security-headers.inc")},dst=/etc/nginx/conf.d/security-headers.inc,readonly`, image];
  report.phase = "nginx-start";
  try { container = docker(args); }
  finally {
    // A failed start can still create a container. Only a CID created in our
    // private directory is eligible for cleanup; never remove a name collision.
    if (existsSync(cidFile)) {
      const id = readFileSync(cidFile, "utf8").trim();
      if (/^[a-f0-9]{64}$/.test(id)) container = id;
    }
  }
  await ready(proxyPort, "/mcr/api/health");
  report.phase = "contracts";
  for (const authority of [`localhost:${proxyPort}`, `127.0.0.1:${proxyPort}`, ...(lan ? [`${host}:${proxyPort}`, `mcr.proxy.test:${proxyPort}`] : [])]) {
    for (const path of ["/mcr/", "/mcr/scripts/views/qa-accounts.js", "/mcr/api/health"]) {
      const value = await call(proxyPort, path, { hostname: authority });
      check(`allowed-assets-${authority}-${path}`, value.status === 200 && !value.text.includes(password));
    }
    const value = await call(proxyPort, "/mcr/api/qa-accounts", { hostname: authority });
    check(`metadata-${authority}`, value.status === 200 && JSON.parse(value.text).accounts.length === 4 && !value.text.includes(password) && value.headers["cache-control"] === "no-store, private");
    for (const origin of ["http://foreign.example", `http://${authority}0`, `http://${authority.split(":")[0]}:${port}`]) {
      const denied = await call(proxyPort, "/mcr/api/qa-accounts/qa2/reveal", { hostname: authority, method: "POST", origin, guard: "1" });
      check(`foreign-origin-${authority}-${origin}`, denied.status === 403 && !denied.text.includes(password));
    }
    const revealed = await call(proxyPort, "/mcr/api/qa-accounts/qa2/reveal", { hostname: authority, method: "POST", origin: `http://${authority}`, guard: "1" });
    check(`explicit-reveal-${authority}`, revealed.status === 200 && JSON.parse(revealed.text).password === password && revealed.headers["cache-control"] === "no-store, private");
    const missing = await call(proxyPort, "/mcr/api/qa-accounts/qa2/reveal", { hostname: authority, method: "POST", origin: `http://${authority}` });
    check(`missing-guard-${authority}`, missing.status === 403 && !missing.text.includes(password));
    const body = await call(proxyPort, "/mcr/api/qa-accounts/qa2/reveal", { hostname: authority, method: "POST", origin: `http://${authority}`, guard: "1", body: "{}" });
    check(`body-refused-${authority}`, body.status === 413 && !body.text.includes(password));
  }
  for (const hostname of [`unknown.example:${proxyPort}`, `198.51.100.99:${proxyPort}`, `localhost.:${proxyPort}`, `mcr.proxy.test.:${proxyPort}`]) for (const path of ["/mcr/", "/mcr/api/qa-accounts", "/mcr/api/qa-accounts/qa2/reveal"]) {
    const value = await call(proxyPort, path, { hostname, method: path.endsWith("/reveal") ? "POST" : "GET", origin: `http://${hostname}`, guard: "1" });
    check(`unknown-host-${hostname}-${path}`, value.status === 421 && !value.text.includes(password));
  }
  const direct = await call(port, "/api/qa-accounts/qa2/reveal", { hostname: `${host}:${port}`, method: "POST", origin: `http://${host}:${port}`, guard: "1" });
  check("direct-node-unchanged", direct.status === 200 && JSON.parse(direct.text).password === password);
  if (peer && lan) {
    const script = `import json,subprocess,platform\nchecks=[]\ndef call(path,host,origin=None,guard=None,method='GET'):\n args=['curl','-sS','--max-time','10','--http1.1','-i','-X',method,'-H','Host: '+host]\n if origin:args+=['-H','Origin: '+origin]\n if guard:args+=['-H','X-MCR-Request: '+guard]\n args+=['http://${host}:${proxyPort}'+path]\n raw=subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=12).stdout\n header,body=raw.split(b'\\r\\n\\r\\n',1)\n return int(header.split(b' ')[1]),header.lower(),body\ndef check(name,ok):\n checks.append({'name':name,'ok':bool(ok)})\n assert ok,name\nsecret=${JSON.stringify(password)}\nauthority='${host}:${proxyPort}'\nstatus,headers,body=call('/mcr/api/qa-accounts',authority)\ncheck('lan-metadata',status==200 and len(json.loads(body)['accounts'])==4 and secret.encode() not in body)\nstatus,headers,body=call('/mcr/api/qa-accounts/qa2/reveal',authority,'http://'+authority,'1','POST')\ncheck('lan-explicit-reveal',status==200 and json.loads(body)['password']==secret and b'no-store, private' in headers)\nstatus,headers,body=call('/mcr/api/qa-accounts','unknown.example:${proxyPort}')\ncheck('lan-unknown-host',status==421 and secret.encode() not in body)\nfor label,origin in [('foreign','http://foreign.example'),('upstream','http://${host}:${port}')]:\n status,headers,body=call('/mcr/api/qa-accounts/qa2/reveal',authority,origin,'1','POST')\n check('lan-'+label+'-origin',status==403 and secret.encode() not in body)\nprint(json.dumps({'system':platform.system(),'checks':checks}))\n`;
    report.second_host = JSON.parse(execFileSync("ssh", ["-A", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", peer, "python3 -"], { input: script, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 60000 }));
    check("second-host-curl-proof", report.second_host.system !== osType() && report.second_host.checks.every(item => item.ok));
  }
  report.success = true;
} catch (error) {
  report.success = false; report.failure_code = error.code; report.failure_status = error.status; report.native_exit = child?.exitCode; report.error = error instanceof assert.AssertionError ? error.message : "Isolated proxy test failed";
  process.exitCode = 1;
} finally {
  if (container) {
    if (!report.success) {
      const logs = spawnSync("docker", ["logs", "--tail", "15", container], { encoding: "utf8", timeout: 10000 });
      report.nginx_diagnostic = `${logs.stdout ?? ""}${logs.stderr ?? ""}`.split(password).join("[synthetic]").slice(-4000);
      try { report.container_state = JSON.parse(docker(["inspect", "--format", "{{json .State}}", container])); } catch { /* Preserve the fixed failure. */ }
    }
    try { docker(["rm", "--force", container]); } catch { report.cleanup_failed = true; process.exitCode = 1; }
  }
  await stopChild(); rmSync(directory, { recursive: true, force: true });
  writeFileSync(join(output, "evidence.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ success: report.success, checks: report.checks.length, failed: report.checks.filter(item => !item.ok).map(item => item.name), second_host: report.second_host, phase: report.phase, failure_code: report.failure_code, failure_status: report.failure_status, native_exit: report.native_exit, error: report.error, cleanup_failed: report.cleanup_failed }));
}
