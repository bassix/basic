// Tests for LAN reachability (MCR_BIND, MCR_HOSTS) and for the start from a path with spaces and umlauts (#17).
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ConfigError, loadConfig } from "../config.mjs";
import { hostPolicy } from "../http.mjs";
import { isMainModule } from "../main.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dirs = [];
const temp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function configWith(env) {
  const root = temp("mcr-lan-");
  mkdirSync(join(root, "mcr"));
  return loadConfig({ env, mcrDir: join(root, "mcr") });
}

describe("MCR_BIND and MCR_HOSTS (configuration)", () => {
  test("default is 127.0.0.1 without extra host names", () => {
    const config = configWith({});
    assert.equal(config.bind, "127.0.0.1");
    assert.equal(config.publishBind, "127.0.0.1");
    assert.equal(config.lanExposure, false);
    assert.deepEqual([...config.hostNames], []);
  });

  test("wildcard and LAN listeners require an explicit name/IP list", () => {
    for (const bind of ["0.0.0.0", "::", "192.0.2.20"]) {
      assert.throws(() => configWith({ MCR_BIND: bind }), /MCR_HOSTS/);
      const config = configWith({ MCR_BIND: bind, MCR_HOSTS: "192.0.2.20,Mcr.Example.test,[2001:0db8::20]" });
      assert.equal(config.bind, bind);
      assert.equal(config.lanExposure, true);
      assert.deepEqual([...config.hostNames], ["192.0.2.20", "mcr.example.test", "2001:db8::20"]);
    }
  });

  test("invalid binds, URLs, ports and wildcard hosts are rejected", () => {
    for (const bind of ["localhost", "fe80::1%en0", "0.0.0.0,127.0.0.1", "http://0.0.0.0"]) {
      assert.throws(() => configWith({ MCR_BIND: bind }), ConfigError, bind);
      assert.throws(() => configWith({ MCR_PUBLISH_BIND: bind }), ConfigError, bind);
    }
    for (const hosts of ["*", "*.example.test", "0.0.0.0", "::", "0:0:0:0:0:0:0:0", "fe80::1%en0", "http://evil.example", "a b", "evil.example:80"]) {
      assert.throws(() => configWith({ MCR_HOSTS: hosts }), ConfigError, hosts);
    }
  });

  test("Docker publication is loopback by default; LAN publication needs its own explicit hosts", () => {
    const env = { MCR_QA_LOCAL_DOCKER: "1", MCR_BIND: "0.0.0.0", MCR_QA_PROXY_BIND: "127.0.0.1", MCR_QA_NGINX_BIND: "127.0.0.1" };
    const local = configWith(env);
    assert.equal(local.lanExposure, false);
    assert.deepEqual([...local.hostNames], ["nginx", "mcr"]);
    assert.throws(() => configWith({ ...env, MCR_PUBLISH_BIND: "0.0.0.0" }), /MCR_HOSTS/);
    const lan = configWith({ ...env, MCR_PUBLISH_BIND: "0.0.0.0", MCR_HOSTS: "192.0.2.20,mcr" });
    assert.equal(lan.publishBind, "0.0.0.0");
    assert.deepEqual([...lan.hostNames], ["192.0.2.20", "mcr"]);
  });
});

describe("Host check with LAN binding (DNS rebinding)", () => {
  const port = 10290;

  test("loopback binding stays strict: no LAN address, no listed name", () => {
    const allowed = hostPolicy({ port, bind: "127.0.0.1", names: ["mcr.example.test"] });
    assert.equal(allowed(`127.0.0.1:${port}`), true);
    assert.equal(allowed(`localhost:${port}`), true);
    for (const host of [`192.0.2.20:${port}`, `mcr.example.test:${port}`]) assert.equal(allowed(host), false, host);
  });

  test("a loopback binding other than 127.0.0.1 answers its own literal", () => {
    assert.equal(hostPolicy({ port, bind: "::1" })(`[::1]:${port}`), true);
    assert.equal(hostPolicy({ port, bind: "0.0.0.0" })(`0.0.0.0:${port}`), false);
  });

  test("wildcard listening accepts only explicit names/IPs and exact ports", () => {
    const allowed = hostPolicy({ port, bind: "0.0.0.0", names: ["192.0.2.20", "mcr.example.test"] });
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `192.0.2.20:${port}`, `mcr.example.test:${port}`]) {
      assert.equal(allowed(host), true, host);
    }
    const foreign = ["evil.example:10290", "198.51.100.20:10290", "192.0.2.20:80", "192.0.2.20", "0.0.0.0:10290", "[2001:db8::20]:10290", "mcr.example.test.evil.example:10290", "192.0.2.20.nip.io:10290"];
    for (const host of foreign) assert.equal(allowed(host), false, host);
  });

  test("a bound address does not authorize its Host; an IPv6 literal needs its own list entry", () => {
    const one = hostPolicy({ port, bind: "192.0.2.20" });
    assert.equal(one(`192.0.2.20:${port}`), false);
    const all = hostPolicy({ port, bind: "::", names: ["2001:db8::20"] });
    assert.equal(all(`[2001:db8::20]:${port}`), true);
    assert.equal(all(`[fe80::1%en0]:${port}`), false);
  });

  test("interface discovery cannot silently authorize new DHCP/VPN addresses", () => {
    const allowed = hostPolicy({ port, bind: "0.0.0.0", names: ["192.0.2.20"], interfaces: () => { throw new Error("Interface discovery is forbidden"); } });
    assert.equal(allowed(`192.0.2.20:${port}`), true);
    assert.equal(allowed(`198.51.100.20:${port}`), false);
  });
});

describe("Start from a path with spaces and umlauts (#17)", () => {
  test("isMainModule compares real file paths, not URLs", () => {
    const dir = join(temp("mcr-start-"), "Pfad mit Ümlaut");
    mkdirSync(dir);
    const file = join(dir, "main.mjs");
    cpSync(join(here, "..", "main.mjs"), file);
    const link = join(dirname(dir), "link.mjs");
    symlinkSync(file, link);
    const url = pathToFileURL(file).href;
    assert.notEqual(url, `file://${file}`, "the URL is percent-encoded");
    assert.equal(isMainModule(url, file), true);
    assert.equal(isMainModule(url, link), true);
    assert.equal(isMainModule(url, join(dir, "other.mjs")), false);
    assert.equal(isMainModule(url, undefined), false);
  });

  test("the service starts from a copy below a path with a space and an umlaut", async () => {
    const root = join(temp("mcr-start-"), "Projekt mit Ä ö");
    cpSync(join(here, "..", ".."), join(root, "mcr"), { recursive: true, filter: (src) => !src.includes(`${join("mcr", "var")}`) && !src.endsWith(`${join("server", "test")}`) });
    const reservation = createServer();
    await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
    const port = reservation.address().port;
    await new Promise((resolve) => reservation.close(resolve));
    const service = spawn(process.execPath, [join(root, "mcr", "server", "main.mjs")], {
      env: { PATH: process.env.PATH, MCR_PROJECT_ROOT: root, MCR_DATA_DIR: join(root, "var"), MCR_PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const exited = new Promise((resolve) => service.on("exit", resolve));
    try {
      const output = await new Promise((resolve) => {
        let text = "";
        const timer = setTimeout(() => resolve(text), 10_000);
        service.stdout.on("data", (chunk) => {
          text += chunk;
          if (text.includes("MCR: http://")) {
            clearTimeout(timer);
            resolve(text);
          }
        });
        exited.then(() => {
          clearTimeout(timer);
          resolve(text);
        });
      });
      assert.ok(output.includes(`MCR: http://127.0.0.1:${port}/`));
    } finally {
      service.kill("SIGTERM");
      await exited;
    }
  });
});
