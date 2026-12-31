// Tests for services.mjs (M2 of #441, the Services start page).
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { buildServices, createServicesRoute, defaultProbe, findReleaseIssue, urlHost } from "../services.mjs";
import { createServer } from "node:net";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

describe("buildServices", () => {
  test("native mode, full config", () => {
    const config = {
      services: {
        caddyPort: "8443",
        nginxPort: "8080",
        mailerWebPort: "8025",
        adminerPort: "8081",
        phpmyadminPort: "8082",
        mcrPort: "10290",
        giteaUrl: "https://gitea.example.com",
        giteaOwner: "bassix",
        giteaRepo: "basic",
        ollamaBaseUrl: "http://localhost:11434",
        dozzleUrl: "http://localhost:8888",
        openWebuiUrl: "http://localhost:3000",
        probeHost: "127.0.0.1",
        probeMode: "native",
      },
    };

    const services = buildServices(config);

    const website = services.find((s) => s.id === "website");
    assert.ok(website);
    assert.strictEqual(website.url, "https://localhost:8443/en");
    assert.strictEqual(website.probe, "https://127.0.0.1:8443/en");
    assert.strictEqual(website.probeHost, "localhost:8443");
    assert.strictEqual(website.kind, "stack");
    const styleGuide = services.find((s) => s.id === "styleGuide");
    assert.strictEqual(styleGuide.probe, "https://127.0.0.1:8443/en/styleguide");
    assert.strictEqual(styleGuide.probeHost, "localhost:8443");

    const admin = services.find((s) => s.id === "admin");
    assert.ok(admin);
    assert.strictEqual(admin.url, "https://localhost:8443/admin/");
    assert.strictEqual(admin.probe, "https://127.0.0.1:8443/admin/");
    assert.strictEqual(admin.probeHost, "localhost:8443");
    assert.strictEqual(admin.kind, "stack");

    const mail = services.find((s) => s.id === "mail");
    assert.ok(mail);
    assert.strictEqual(mail.url, "http://localhost:8025/");
    assert.strictEqual(mail.probe, "http://127.0.0.1:8025/");
    assert.strictEqual(mail.probeHost, null);
    assert.strictEqual(mail.kind, "stack");

    const giteaIssues = services.find((s) => s.id === "giteaIssues");
    assert.ok(giteaIssues);
    assert.strictEqual(giteaIssues.url, "https://gitea.example.com/bassix/basic/issues");
    assert.strictEqual(giteaIssues.probe, giteaIssues.url);
    assert.strictEqual(giteaIssues.kind, "repository");

    const giteaMilestones = services.find((s) => s.id === "giteaMilestones");
    assert.ok(giteaMilestones);
    assert.strictEqual(giteaMilestones.url, "https://gitea.example.com/bassix/basic/milestones");
    assert.strictEqual(giteaMilestones.probe, giteaMilestones.url);
    assert.strictEqual(giteaMilestones.kind, "repository");

    const ollama = services.find((s) => s.id === "ollama");
    assert.ok(ollama);
    assert.strictEqual(ollama.url, "http://localhost:11434/api/version");
    assert.strictEqual(ollama.probe, "http://127.0.0.1:11434/api/version");
    assert.strictEqual(ollama.probeHost, null);
    assert.strictEqual(ollama.kind, "models");

    const dozzle = services.find((s) => s.id === "dozzle");
    assert.ok(dozzle);
    assert.strictEqual(dozzle.url, "http://localhost:8888");
    assert.strictEqual(dozzle.probe, "http://127.0.0.1:8888/");
    assert.strictEqual(dozzle.probeHost, null);
    assert.strictEqual(dozzle.kind, "stack");

    const openWebui = services.find((s) => s.id === "openWebui");
    assert.ok(openWebui);
    assert.strictEqual(openWebui.url, "http://localhost:3000");
    assert.strictEqual(openWebui.probe, "http://127.0.0.1:3000/");
    assert.strictEqual(openWebui.probeHost, null);
    assert.strictEqual(openWebui.kind, "models");

    const mcrApi = services.find((s) => s.id === "mcrApi");
    assert.ok(mcrApi);
    assert.strictEqual(mcrApi.url, "https://localhost:8443/mcr/api/health");
    assert.strictEqual(mcrApi.probe, "https://127.0.0.1:8443/mcr/api/health");
    assert.strictEqual(mcrApi.probeHost, "localhost:8443");
    assert.strictEqual(mcrApi.kind, "controlRoom");
    assert.strictEqual(services.find((s) => s.id === "mcrLegacy").probe, "http://127.0.0.1:10290/");
    assert.strictEqual(services.find((s) => s.id === "mcrLegacy").probeHost, "localhost:10290");

    const plan = services.find((s) => s.id === "plan");
    assert.ok(plan);
    assert.strictEqual(plan.url, "https://gitea.example.com/bassix/basic/src/branch/develop/plan/README.md");
    assert.strictEqual(plan.kind, "project");

    const docs = services.find((s) => s.id === "docs");
    assert.ok(docs);
    assert.strictEqual(docs.url, "https://gitea.example.com/bassix/basic/src/branch/develop/docs/");
    assert.strictEqual(docs.kind, "project");

    const snapshot = services.find((s) => s.id === "snapshot");
    assert.ok(snapshot);
    assert.strictEqual(snapshot.group, "controlRoom");
    assert.strictEqual(snapshot.url, "https://localhost:8443/mcr/api/snapshot");
    assert.strictEqual(snapshot.probe, "https://127.0.0.1:8443/mcr/api/snapshot");
    const releaseLadder = services.find((s) => s.id === "releaseLadder");
    assert.ok(releaseLadder);
    assert.strictEqual(releaseLadder.group, "project");
    assert.strictEqual(releaseLadder.url, "https://gitea.example.com/bassix/basic/src/branch/develop/plan/README.md#releases");
    assert.strictEqual(releaseLadder.probe, "https://gitea.example.com/bassix/basic/src/branch/develop/plan/README.md");

    const releaseIssue = services.find((s) => s.id === "releaseIssue");
    assert.strictEqual(releaseIssue, undefined);
  });

  test("docker mode", () => {
    const config = {
      services: {
        caddyPort: "8443",
        nginxPort: "8080",
        mailerWebPort: "8025",
        adminerPort: "8081",
        phpmyadminPort: "8082",
        mcrPort: "10290",
        giteaUrl: "https://gitea.example.com",
        giteaOwner: "bassix",
        giteaRepo: "basic",
        ollamaBaseUrl: "http://localhost:11434",
        dozzleUrl: "http://localhost:8888",
        openWebuiUrl: "http://localhost:3000",
        probeHost: "host.docker.internal",
        probeMode: "docker",
      },
    };

    const services = buildServices(config);

    const website = services.find((s) => s.id === "website");
    assert.ok(website);
    assert.strictEqual(website.url, "https://localhost:8443/en");
    assert.strictEqual(website.probe, "https://caddy:8443/en");
    assert.strictEqual(website.probeHost, "localhost:8443");
    assert.strictEqual(services.find((s) => s.id === "styleGuide").probe, "https://caddy:8443/en/styleguide");

    const admin = services.find((s) => s.id === "admin");
    assert.ok(admin);
    assert.strictEqual(admin.url, "https://localhost:8443/admin/");
    assert.strictEqual(admin.probe, "https://caddy:8443/admin/");
    assert.strictEqual(admin.probeHost, "localhost:8443");

    const mail = services.find((s) => s.id === "mail");
    assert.ok(mail);
    assert.strictEqual(mail.url, "http://localhost:8025/");
    assert.strictEqual(mail.probe, "http://mailer:8025/");
    assert.strictEqual(mail.probeHost, null);

    const adminer = services.find((s) => s.id === "adminer");
    assert.ok(adminer);
    assert.strictEqual(adminer.url, "http://localhost:8081/");
    assert.strictEqual(adminer.probe, "http://adminer:8080/");
    assert.strictEqual(adminer.probeHost, null);

    const phpmyadmin = services.find((s) => s.id === "phpmyadmin");
    assert.ok(phpmyadmin);
    assert.strictEqual(phpmyadmin.url, "http://localhost:8082/");
    assert.strictEqual(phpmyadmin.probe, "http://phpmyadmin:80/");
    assert.strictEqual(phpmyadmin.probeHost, null);

    const ollama = services.find((s) => s.id === "ollama");
    assert.ok(ollama);
    assert.strictEqual(ollama.url, "http://localhost:11434/api/version");
    assert.strictEqual(ollama.probe, "http://host.docker.internal:11434/api/version");
    assert.strictEqual(ollama.probeHost, null);

    const dozzle = services.find((s) => s.id === "dozzle");
    assert.ok(dozzle);
    assert.strictEqual(dozzle.url, "http://localhost:8888");
    assert.strictEqual(dozzle.probe, "http://host.docker.internal:8888/");
    assert.strictEqual(dozzle.probeHost, null);
    assert.strictEqual(services.find((s) => s.id === "snapshot").probe, "https://caddy:8443/mcr/api/snapshot");
    assert.strictEqual(services.find((s) => s.id === "mcrLegacy").probe, "http://127.0.0.1:10290/");
    assert.strictEqual(services.find((s) => s.id === "mcrLegacy").probeHost, "localhost:10290");
  });

  test("releaseIssue option adds releaseIssue entry", () => {
    const config = {
      services: {
        caddyPort: "8443",
        giteaUrl: "https://gitea.example.com",
        giteaOwner: "bassix",
        giteaRepo: "basic",
      },
    };

    const services = buildServices(config, {
      releaseIssue: { number: 423, title: "Release v0.4.0" },
    });

    const releaseIssue = services.find((s) => s.id === "releaseIssue");
    assert.ok(releaseIssue);
    assert.strictEqual(releaseIssue.url, "https://gitea.example.com/bassix/basic/issues/423");
    assert.strictEqual(releaseIssue.group, "repository");

    const giteaIssues = services.find((s) => s.id === "giteaIssues");
    const giteaMilestones = services.find((s) => s.id === "giteaMilestones");
    assert.ok(giteaIssues);
    assert.ok(giteaMilestones);

    const indexRelease = services.findIndex((s) => s.id === "releaseIssue");
    const indexMilestones = services.findIndex((s) => s.id === "giteaMilestones");
    assert.ok(indexRelease < indexMilestones);
  });

  test("without releaseIssue option no releaseIssue entry", () => {
    const config = {
      services: {
        caddyPort: "8443",
        giteaUrl: "https://gitea.example.com",
        giteaOwner: "bassix",
        giteaRepo: "basic",
      },
    };

    const services = buildServices(config);
    const releaseIssue = services.find((s) => s.id === "releaseIssue");
    assert.strictEqual(releaseIssue, undefined);
  });

  test("empty dozzleUrl leaves dozzle out", () => {
    const config = {
      services: {
        caddyPort: "8443",
        dozzleUrl: "",
      },
    };
    const services = buildServices(config);
    const dozzle = services.find((s) => s.id === "dozzle");
    assert.strictEqual(dozzle, undefined);
  });

  test("empty giteaUrl leaves repository and project out", () => {
    const config = {
      services: {
        caddyPort: "8443",
        giteaUrl: "",
      },
    };
    const services = buildServices(config);
    const giteaIssues = services.find((s) => s.id === "giteaIssues");
    const docs = services.find((s) => s.id === "docs");
    assert.strictEqual(giteaIssues, undefined);
    assert.strictEqual(docs, undefined);
  });
});

describe("timeouts and labels", () => {
  const config = {
    services: { website: { port: "8080" }, admin: { port: "8081" }, caddyPort: "8443", mailerWebPort: "8025", probeHost: "127.0.0.1", probeMode: "native" },
    gitea: { url: "", owner: "", repo: "" },
    ollamaBaseUrl: "http://127.0.0.1:11434",
  };

  test("a probe that never settles is down after the timeout and the cycle ends after one timeout", async () => {
    const probeImpl = () => new Promise(() => {});
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 50, cacheMs: 10000 });
    const started = Date.now();
    const res = await handle();
    const elapsed = Date.now() - started;
    const probed = [...res.body.services, ...res.body.environments.flatMap((environment) => environment.services)].filter((s) => s.probe);
    assert.ok(probed.length >= 3, "the config yields several probed services");
    assert.ok(probed.every((s) => s.health === "down"));
    assert.ok(elapsed < 50 * 3, `cycle took ${elapsed} ms for ${probed.length} unresponsive probes`);
  });

  test("defaultProbe gives up on a socket that accepts and never answers", async () => {
    const sockets = new Set();
    const server = createServer((socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const started = Date.now();
    await assert.rejects(defaultProbe(`http://127.0.0.1:${port}/`, { hostHeader: null, timeoutMs: 100 }), /timeout/);
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 1000, `defaultProbe took ${elapsed} ms`);
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });

  test("defaultProbe reports the status of an answering server", async () => {
    const { createServer: createHttpServer } = await import("node:http");
    const server = createHttpServer((req, res) => { res.statusCode = 204; res.end(); });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const result = await defaultProbe(`http://127.0.0.1:${port}/`, { hostHeader: "localhost:8443", timeoutMs: 1000 });
    assert.strictEqual(result.status, 204);
    await new Promise((resolve) => server.close(resolve));
  });

  test("defaultProbe sends an unauthenticated GET and does not follow redirects", async () => {
    const { createServer: createHttpServer } = await import("node:http");
    const requests = [];
    const server = createHttpServer((req, res) => {
      requests.push({ method: req.method, authorization: req.headers.authorization, url: req.url });
      res.writeHead(302, { location: "/login" });
      res.end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();

    const result = await defaultProbe(`http://127.0.0.1:${port}/public`, { timeoutMs: 1000 });

    assert.equal(result.status, 302);
    assert.deepEqual(requests, [{ method: "GET", authorization: undefined, url: "/public" }]);
    await new Promise((resolve) => server.close(resolve));
  });

  test("every generated service has a label in all seven catalogues", () => {
    const full = {
      services: {
        caddyPort: "8443", mailerWebPort: "8025", adminerPort: "8082", phpmyadminPort: "8083",
        probeHost: "127.0.0.1", probeMode: "native", giteaUrl: "https://git.example.test", giteaOwner: "bassix", giteaRepo: "basic",
        ollamaBaseUrl: "http://127.0.0.1:11434", openWebuiUrl: "http://127.0.0.1:3000", dozzleUrl: "http://127.0.0.1:8888", mcrPort: "10290",
      },
    };
    const services = buildServices(full, { releaseIssue: { number: 1, title: "Release" } });
    assert.deepEqual(services.map(service => service.id), [
      "website", "admin", "styleGuide", "mail", "adminer", "phpmyadmin", "dozzle", "giteaRepository", "giteaIssues", "giteaPulls", "giteaActions",
      "releaseIssue", "giteaMilestones", "openWebui", "ollama", "mcrApi", "mcrLegacy", "snapshot", "plan", "docs", "releaseLadder",
    ], "the label test must exercise every expected service, not a silently shortened catalogue");
    const ids = services.map(service => service.label);
    const root = fileURLToPath(new URL("../../frontend/locales/", import.meta.url));
    for (const lang of ["de", "en", "es", "fr", "it", "nl", "pl"]) {
      const catalogue = JSON.parse(readFileSync(`${root}${lang}.json`, "utf8"));
      const labels = catalogue.services?.labels ?? catalogue.mcr?.services?.labels ?? {};
      for (const id of ids) {
        assert.ok(typeof labels[id] === "string" && labels[id].length > 0, `${lang}: label for ${id}`);
      }
    }
  });
});

describe("findReleaseIssue", () => {
  test("returns the highest open release issue", () => {
    const snapshot = {
      objects: {
        gitea: {
          issues: [
            { number: 212, title: "Release v0.1.0", state: "closed", kind: "release" },
            { number: 423, title: "Release v0.4.0", state: "open", kind: "release" },
            { number: 441, title: "Services", state: "open", kind: "feature" },
          ],
        },
      },
    };
    const result = findReleaseIssue(snapshot);
    assert.deepStrictEqual(result, { number: 423, title: "Release v0.4.0" });
  });

  test("returns null for null snapshot", () => {
    const result = findReleaseIssue(null);
    assert.strictEqual(result, null);
  });

  test("returns null for empty snapshot", () => {
    const result = findReleaseIssue({});
    assert.strictEqual(result, null);
  });

  test("returns null when issues is not an array", () => {
    const snapshot = { objects: { gitea: { issues: "x" } } };
    const result = findReleaseIssue(snapshot);
    assert.strictEqual(result, null);
  });

  test("returns null when no open release issue exists", () => {
    const snapshot = {
      objects: {
        gitea: {
          issues: [
            { number: 212, title: "Release v0.1.0", state: "closed", kind: "release" },
            { number: 441, title: "Services", state: "open", kind: "feature" },
          ],
        },
      },
    };
    const result = findReleaseIssue(snapshot);
    assert.strictEqual(result, null);
  });
});

describe("IPv6 probe host", () => {
  test("urlHost brackets IPv6 literals only", () => {
    assert.strictEqual(urlHost("::1"), "[::1]");
    assert.strictEqual(urlHost("[::1]"), "[::1]");
    assert.strictEqual(urlHost("127.0.0.1"), "127.0.0.1");
    assert.strictEqual(urlHost("host.docker.internal"), "host.docker.internal");
  });

  test("probe addresses with an IPv6 probe host are valid URLs", () => {
    const config = {
      services: { website: { port: "8080" }, admin: { port: "8081" }, caddyPort: "8443", mailerWebPort: "8025", probeHost: "::1", probeMode: "native", ollamaBaseUrl: "http://localhost:11434" },
    };
    const services = buildServices(config);
    for (const service of services.filter((s) => s.probe)) {
      assert.doesNotThrow(() => new URL(service.probe), `${service.id}: ${service.probe}`);
    }
    assert.strictEqual(services.find((s) => s.id === "website").probe, "https://[::1]:8443/en");
    assert.strictEqual(services.find((s) => s.id === "mail").probe, "http://[::1]:8025/");
    assert.strictEqual(services.find((s) => s.id === "ollama").probe, "http://[::1]:11434/api/version");
  });
});

describe("createServicesRoute", () => {
  test("200 is up", async () => {
    let calls = [];
    const probeImpl = async (url, { hostHeader }) => {
      calls.push({ url, hostHeader });
      return { status: 200 };
    };
    const config = {
      services: {
        caddyPort: "8443",
        mailerWebPort: "8025",
        probeMode: "native",
      },
    };
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 2000, cacheMs: 10000, clock: () => 0 });
    const res = await handle();
    assert.strictEqual(res.status, 200);
    const website = res.body.services.find((s) => s.id === "website");
    const admin = res.body.services.find((s) => s.id === "admin");
    const mail = res.body.services.find((s) => s.id === "mail");
    assert.strictEqual(website.health, "up");
    assert.strictEqual(admin.health, "up");
    assert.strictEqual(mail.health, "up");
    assert.strictEqual(calls.length, 11, "four stack, six native and one API health endpoint share one deduplicated cycle");
    const websiteCall = calls.find((c) => c.url === "https://127.0.0.1:8443/en");
    const adminCall = calls.find((c) => c.url === "https://127.0.0.1:8443/admin/");
    const mailCall = calls.find((c) => c.url === "http://127.0.0.1:8025/");
    assert.strictEqual(websiteCall.hostHeader, "localhost:8443");
    assert.strictEqual(adminCall.hostHeader, "localhost:8443");
    assert.strictEqual(mailCall.hostHeader, null);
  });

  test("a private Gitea page behind a login wall is unknown, a missing stack page stays down (#1289)", async () => {
    const probeImpl = async (url) => ({ status: url.startsWith("https://gitea.example.com") ? 404 : 502 });
    const config = { services: { caddyPort: "8443", mailerWebPort: "8025", probeMode: "native", giteaUrl: "https://gitea.example.com", giteaOwner: "bassix", giteaRepo: "basic" } };
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 2000, cacheMs: 10000, clock: () => 0 });
    const { services } = (await handle()).body;
    assert.deepEqual(services.filter((s) => s.kind === "repository").map((s) => s.health), services.filter((s) => s.kind === "repository").map(() => "unknown"));
    assert.equal(services.find((s) => s.id === "website").health, "down");
    const guarded = await createServicesRoute({ config, probeImpl: async () => ({ status: 401 }), timeoutMs: 2000, cacheMs: 10000, clock: () => 0 }).handle();
    assert.equal(guarded.body.services.find((s) => s.id === "website").health, "unknown", "401 is a login wall for any service kind");
  });

  test("thrown error is down", async () => {
    let calls = [];
    const probeImpl = async () => {
      calls.push(1);
      throw new Error("network error");
    };
    const config = {
      services: {
        caddyPort: "8443",
        mailerWebPort: "8025",
        probeMode: "native",
      },
    };
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 2000, cacheMs: 10000, clock: () => 0 });
    const res = await handle();
    const website = res.body.services.find((s) => s.id === "website");
    const mail = res.body.services.find((s) => s.id === "mail");
    assert.strictEqual(website.health, "down");
    assert.strictEqual(mail.health, "down");
    assert.strictEqual(calls.length, 11, "four stack, six native and one API health endpoint share one deduplicated cycle");
  });

  test("503 is down", async () => {
    let calls = [];
    const probeImpl = async () => {
      calls.push(1);
      return { status: 503 };
    };
    const config = {
      services: {
        caddyPort: "8443",
        mailerWebPort: "8025",
        probeMode: "native",
      },
    };
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 2000, cacheMs: 10000, clock: () => 0 });
    const res = await handle();
    const website = res.body.services.find((s) => s.id === "website");
    const mail = res.body.services.find((s) => s.id === "mail");
    assert.strictEqual(website.health, "down");
    assert.strictEqual(mail.health, "down");
    assert.strictEqual(calls.length, 11, "four stack, six native and one API health endpoint share one deduplicated cycle");
  });

  test("configured style guide is checked while unconfigured docs remain unknown", async () => {
    const probeImpl = async () => {
      throw new Error("should not be called");
    };
    const config = {
      services: {
        caddyPort: "8443",
        mailerWebPort: "8025",
        probeMode: "native",
      },
    };
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 2000, cacheMs: 10000, clock: () => 0 });
    const res = await handle();
    const styleGuide = res.body.services.find((s) => s.id === "styleGuide");
    assert.strictEqual(styleGuide.health, "down");
    const apiDocs = res.body.serviceGroups[0].services.find((s) => s.id === "apiDocs");
    assert.strictEqual(apiDocs.health, "unknown");
  });

  test("cache: second call within cacheMs does not probe again", async () => {
    let calls = [];
    const probeImpl = async () => {
      calls.push(1);
      return { status: 200 };
    };
    const config = {
      services: {
        caddyPort: "8443",
        mailerWebPort: "8025",
        probeMode: "native",
      },
    };
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 2000, cacheMs: 10000, clock: () => 0 });
    await handle();
    await handle();
    assert.strictEqual(calls.length, 11, "four stack, six native and one API health endpoint share one deduplicated cycle");
  });

  test("cache: after cacheMs it probes again", async () => {
    let calls = [];
    const probeImpl = async () => {
      calls.push(1);
      return { status: 200 };
    };
    const config = {
      services: {
        caddyPort: "8443",
        mailerWebPort: "8025",
        probeMode: "native",
      },
    };
    const fakeClock = { current: 0 };
    const { handle } = createServicesRoute({
      config,
      probeImpl,
      timeoutMs: 2000,
      cacheMs: 10000,
      clock: () => fakeClock.current,
    });
    await handle();
    fakeClock.current = 10001;
    await handle();
    assert.strictEqual(calls.length, 22, "a new cycle checks the same eleven endpoints again");
  });

  test("staggered clients within deadline", async () => {
    let calls = [];
    let mailUp = true;
    const probeImpl = async (url) => {
      calls.push(url);
      if (url === "http://127.0.0.1:8025/") {
        return { status: mailUp ? 200 : 503 };
      }
      return { status: 200 };
    };
    const config = {
      services: {
        caddyPort: "8443",
        mailerWebPort: "8025",
        probeMode: "native",
      },
    };
    const fakeClock = { current: 0 };
    const { handle } = createServicesRoute({
      config,
      probeImpl,
      timeoutMs: 2000,
      cacheMs: 10000,
      clock: () => fakeClock.current,
    });

    // Client A at t = 0 (mail up)
    await handle();
    const mailA = fakeClock.current;
    const bodyA = (await handle()).body;
    const mailHealthA = bodyA.services.find((s) => s.id === "mail").health;
    assert.strictEqual(mailHealthA, "up");

    // At t = 6 s set mail down
    fakeClock.current = 6000;
    mailUp = false;

    // Client B at t = 15 s (cache of A expired at 10 s)
    fakeClock.current = 15000;
    const bodyB = (await handle()).body;
    const mailHealthB = bodyB.services.find((s) => s.id === "mail").health;
    assert.strictEqual(mailHealthB, "down");
  });

  test("edge decides when Caddy is down", async () => {
    let calls = [];
    const probeImpl = async (url) => {
      calls.push(url);
      if (url.startsWith("https://")) {
        throw new Error("Caddy down");
      }
      return { status: 200 };
    };
    const config = {
      services: {
        caddyPort: "8443",
        mailerWebPort: "8025",
        probeMode: "native",
      },
    };
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 2000, cacheMs: 10000, clock: () => 0 });
    const res = await handle();
    const website = res.body.services.find((s) => s.id === "website");
    const admin = res.body.services.find((s) => s.id === "admin");
    const mail = res.body.services.find((s) => s.id === "mail");
    assert.strictEqual(website.health, "down");
    assert.strictEqual(admin.health, "down");
    assert.strictEqual(mail.health, "up");
  });

  test("concurrent calls share one cycle", async () => {
    let calls = [];
    const probeImpl = async () => {
      calls.push(1);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { status: 200 };
    };
    const config = {
      services: {
        caddyPort: "8443",
        mailerWebPort: "8025",
        probeMode: "native",
      },
    };
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 2000, cacheMs: 10000, clock: () => 0 });
    const [res1, res2, res3] = await Promise.all([handle(), handle(), handle()]);
    assert.strictEqual(calls.length, 11, "four stack, six native and one API health endpoint share one deduplicated cycle");
    assert.deepStrictEqual(res1, res2);
    assert.deepStrictEqual(res2, res3);
  });

  test("release tile follows snapshot", async () => {
    const probeImpl = async () => ({ status: 200 });
    const config = {
      services: {
        caddyPort: "8443",
        giteaUrl: "https://gitea.example.com",
        giteaOwner: "bassix",
        giteaRepo: "basic",
        probeMode: "native",
      },
    };

    const snapshotWithRelease = () => ({
      objects: {
        gitea: {
          issues: [
            { number: 423, title: "Release v0.4.0", state: "open", kind: "release" },
          ],
        },
      },
    });

    const { handle: handle1 } = createServicesRoute({
      config,
      probeImpl,
      timeoutMs: 2000,
      cacheMs: 10000,
      clock: () => 0,
      snapshot: snapshotWithRelease,
    });
    const res1 = await handle1();
    const release1 = res1.body.services.find((s) => s.id === "releaseIssue");
    assert.ok(release1);
    assert.strictEqual(release1.url, "https://gitea.example.com/bassix/basic/issues/423");

    const snapshotNull = () => null;
    const { handle: handle2 } = createServicesRoute({
      config,
      probeImpl,
      timeoutMs: 2000,
      cacheMs: 10000,
      clock: () => 0,
      snapshot: snapshotNull,
    });
    const res2 = await handle2();
    const release2 = res2.body.services.find((s) => s.id === "releaseIssue");
    assert.strictEqual(release2, undefined);
  });

  test("the response never contains credentials", async () => {
    const probeImpl = async () => ({ status: 200 });
    const config = {
      services: {
        caddyPort: "8443",
        mailerWebPort: "8025",
        probeMode: "native",
      },
    };
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 2000, cacheMs: 10000, clock: () => 0 });
    const res = await handle();
    const json = JSON.stringify(res.body);
    const credentialRegex = /https?:\/\/[^/\s"]*@/;
    assert.strictEqual(credentialRegex.test(json), false);
  });
});

describe("probe deadline closes the connection", () => {
  test("defaultProbe ends a trickling peer at the deadline and the socket closes", async () => {
    const sockets = new Set();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => {}); // the peer closing first is the expected outcome
      socket.write("HTTP/1.1 200 OK\r\n");
      const drip = setInterval(() => { if (socket.writable && !socket.destroyed) socket.write("X-Drip: y\r\n"); }, 20);
      socket.on("close", () => clearInterval(drip));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const started = Date.now();
    await assert.rejects(defaultProbe(`http://127.0.0.1:${port}/`, { hostHeader: null, timeoutMs: 150 }), /timeout/);
    assert.ok(Date.now() - started < 1000, "the probe gives up at the deadline although bytes keep arriving");
    const closedInTime = await new Promise((resolve) => {
      const check = setInterval(() => { if (sockets.size === 0) { clearInterval(check); resolve(true); } }, 20);
      setTimeout(() => { clearInterval(check); resolve(sockets.size === 0); }, 1000);
    });
    assert.strictEqual(closedInTime, true, "the server side sees the connection closed within the deadline");
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });

  test("the route aborts a probe that misses the deadline", async () => {
    const seen = [];
    const probeImpl = (url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => { seen.push(url); reject(new Error("aborted")); });
    });
    const config = {
      services: { website: { port: "8080" }, admin: { port: "8081" }, caddyPort: "8443", mailerWebPort: "8025", probeHost: "127.0.0.1", probeMode: "native" },
    };
    const { handle } = createServicesRoute({ config, probeImpl, timeoutMs: 30, cacheMs: 10000 });
    const res = await handle();
    const probed = [...res.body.services, ...res.body.environments.flatMap((environment) => environment.services)].filter((s) => s.probe);
    assert.ok(probed.length >= 3);
    assert.ok(probed.every((s) => s.health === "down"));
    assert.strictEqual(seen.length, new Set(probed.map((s) => s.probe + "|" + (s.probeHost ?? ""))).size, "every distinct probe received the abort");
  });
});
