import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { createServicesRoute } from "../services.mjs";

const area = (body, id) => body.environments.find((item) => item.id === id);
const environmentService = (body, environmentId, serviceId) =>
  area(body, environmentId).services.find((item) => item.id === serviceId);
const giteaService = (body, id) => body.serviceGroups.find((group) => group.id === "gitea").services.find((service) => service.id === id);

const configWithEnvironments = (services = {}) => ({
  services: {
    caddyPort: "8443",
    mailerWebPort: "18450",
    probeMode: "native",
    probeHost: "127.0.0.1",
    native: {
      publicPort: 15252,
      adminPort: 15253,
      symfonyPort: 15201,
      mailerWebPort: 15250,
    },
    environments: {
      dev: "https://dev.example.test/control/",
      stage: "https://stage.example.test:20210",
      prod: "",
    },
    ...services,
  },
});

describe("services environment route", () => {
  test("always returns five areas and configured native links use custom ports", async () => {
    const { handle } = createServicesRoute({ config: { services: {} }, probeImpl: async () => ({ status: 200 }) });
    const response = await handle();

    assert.deepEqual(response.body.environments.map(({ id }) => id), [
      "local-native", "local-docker", "dev", "stage", "prod",
    ]);

    const configured = createServicesRoute({
      config: configWithEnvironments(),
      probeImpl: async () => ({ status: 200 }),
    });
    const body = (await configured.handle()).body;
    assert.equal(environmentService(body, "local-native", "website").url, "http://localhost:15252/en");
    assert.equal(environmentService(body, "local-native", "admin").url, "http://localhost:15253/admin/");
    assert.equal(environmentService(body, "local-native", "api").url, "http://localhost:15201/api/operator");
    assert.equal(environmentService(body, "local-native", "mail").url, "http://localhost:15250/");
  });

  test("returns checked Gitea links and retains documentation URLs during probe outages", async () => {
    const config = configWithEnvironments({
      giteaUrl: "https://git.example.test",
      giteaOwner: "team",
      giteaRepo: "starter",
    });
    const { handle } = createServicesRoute({ config, probeImpl: async () => ({ status: 503 }) });
    const body = (await handle()).body;
    const group = body.serviceGroups.find(({ id }) => id === "gitea");

    assert.deepEqual(body.environments.map(({ id }) => id), ["local-native", "local-docker", "dev", "stage", "prod"]);
    assert.deepEqual(group.services.map(({ id }) => id), [
      "giteaRepository", "giteaIssues", "giteaPulls", "giteaActions", "giteaMilestones",
      "plan", "docs", "releaseLadder", "apiDocs",
    ]);
    assert.equal(giteaService(body, "apiDocs").url, "https://git.example.test/team/starter/src/branch/develop/docs/api/README.md");
    assert.ok(body.environments.every(({ services }) => services.every(({ url }) => !url?.startsWith("https://git.example.test"))));
    assert.equal(giteaService(body, "giteaIssues").health, "down");
    assert.equal(giteaService(body, "apiDocs").health, "down");
    assert.ok(group.services.every(({ url }) => url?.startsWith("https://git.example.test")));
  });

  test("probes configured Gitea links without credentials or fragments and deduplicates shared targets", async () => {
    const calls = [];
    const config = configWithEnvironments({
      giteaUrl: "https://git.example.test",
      giteaOwner: "team",
      giteaRepo: "starter",
      mcrPort: "10290",
      probeHost: "host.docker.internal",
    });
    const { handle } = createServicesRoute({
      config,
      snapshot: () => ({ objects: { gitea: { issues: [{ kind: "release", state: "open", number: 423 }] } } }),
      probeImpl: async (url, options) => {
        calls.push({ url, ...options });
        return { status: 200 };
      },
    });
    const body = (await handle()).body;
    const group = body.serviceGroups.find(({ id }) => id === "gitea");
    const ladder = group.services.find(({ id }) => id === "releaseLadder");
    const releaseIssue = group.services.find(({ id }) => id === "releaseIssue");
    const localMcr = body.services.find(({ id }) => id === "mcrLegacy");

    assert.equal(ladder.url.endsWith("#releases"), true);
    assert.equal(ladder.probe.endsWith("#releases"), false);
    assert.equal(ladder.health, "up");
    assert.equal(releaseIssue.health, "up");
    assert.equal(localMcr.probe, "http://host.docker.internal:10290/");
    assert.equal(localMcr.health, "up");
    assert.ok(calls.some(({ url }) => url === "https://git.example.test/team/starter/src/branch/develop/plan/README.md"));
    assert.ok(calls.every(({ url }) => !url.includes("#")));
    assert.ok(calls.every(({ url, headers }) => !url.includes("@") && !headers?.authorization));
    assert.equal(calls.filter(({ url }) => url.endsWith("/plan/README.md")).length, 1, "plan and release ladder share one probe");
    assert.equal(calls.find(({ url }) => url === localMcr.probe).hostHeader, "localhost:10290");
  });

  test("omits Gitea links with unsafe configured base URLs", async () => {
    const secrets = ["CANARY_USER", "CANARY_PASSWORD", "CANARY_QUERY", "CANARY_FRAGMENT"];
    for (const giteaUrl of [
      "https://CANARY_USER:CANARY_PASSWORD@git.example.test/team",
      "https://git.example.test/team?token=CANARY_QUERY",
      "https://git.example.test/team#CANARY_FRAGMENT",
      "javascript:CANARY_FRAGMENT",
    ]) {
      const calls = [];
      const { handle } = createServicesRoute({
        config: configWithEnvironments({ giteaUrl, giteaOwner: "team", giteaRepo: "starter" }),
        probeImpl: async (url) => { calls.push(url); return { status: 200 }; },
      });
      const body = (await handle()).body;
      const group = body.serviceGroups.find(({ id }) => id === "gitea");
      const json = JSON.stringify(body);

      for (const secret of secrets) assert.equal(json.includes(secret), false);
      assert.deepEqual(group.services.map(({ id }) => id), ["apiDocs"]);
      assert.equal(group.services[0].url, null);
      assert.equal(group.services[0].health, "unknown");
      assert.equal(calls.some((url) => url.includes("git.example.test")), false);
    }
  });

  test("retains configured links when probes return 404 or reject", async () => {
    const calls = [];
    const { handle } = createServicesRoute({
      config: configWithEnvironments(),
      probeImpl: async (url) => {
        calls.push(url);
        if (url === "https://dev.example.test/control/en") return { status: 200 };
        if (url === "https://stage.example.test:20210/en") return { status: 404 };
        throw new Error("probe failed");
      },
    });
    const body = (await handle()).body;
    const dev = environmentService(body, "dev", "website");
    const stage = environmentService(body, "stage", "website");

    assert.equal(dev.url, "https://dev.example.test/control/en");
    assert.equal(dev.health, "up");
    assert.equal(dev.http_status, 200);
    assert.equal(stage.url, "https://stage.example.test:20210/en");
    assert.equal(stage.health, "down");
    assert.equal(stage.http_status, 404);
    assert.ok(calls.includes(dev.url));
    assert.ok(calls.includes(stage.url));
  });

  test("keeps missing production links unknown and preserves URL and check time through cache recovery", async () => {
    let now = 1_000;
    let status = 404;
    const calls = [];
    const target = "https://dev.example.test/control/en";
    const { handle } = createServicesRoute({
      config: configWithEnvironments(),
      clock: () => now,
      cacheMs: 10_000,
      probeImpl: async (url) => {
        calls.push(url);
        if (url === target) return { status };
        return { status: 200 };
      },
    });

    const first = (await handle()).body;
    const missingProduction = area(first, "prod").services;
    assert.ok(missingProduction.length > 0);
    assert.ok(missingProduction.every((service) => service.url === null));
    assert.ok(missingProduction.every((service) => service.reason));
    assert.ok(missingProduction.every((service) => service.health === "unknown"));
    assert.ok(missingProduction.every((service) => !service.probe));
    assert.equal(first.checked_at, 1_000);
    assert.equal(environmentService(first, "dev", "website").url, target);
    assert.equal(environmentService(first, "dev", "website").health, "down");

    const callCount = calls.length;
    now = 5_000;
    assert.deepEqual((await handle()).body, first);
    assert.equal(calls.length, callCount, "a cache hit does not probe or advance checked_at");

    status = 200;
    now = 11_001;
    const recovered = (await handle()).body;
    assert.equal(recovered.checked_at, 11_001);
    assert.equal(environmentService(recovered, "dev", "website").url, target);
    assert.equal(environmentService(recovered, "dev", "website").health, "up");
    assert.equal(environmentService(recovered, "dev", "website").http_status, 200);
    assert.equal(calls.filter((url) => url === target).length, 2);
  });

  test("does not expose or probe unsafe configured environment URLs", async () => {
    const canaries = ["CANARY_USER", "CANARY_PASSWORD", "CANARY_JS", "CANARY_QUERY"];
    const calls = [];
    const config = configWithEnvironments({
      environments: {
        dev: "https://CANARY_USER:CANARY_PASSWORD@dev.example.test/path",
        stage: "javascript:CANARY_JS",
        prod: "https://prod.example.test/path?access_token=CANARY_QUERY",
      },
      environmentMail: {
        dev: "https://mail-user:mail-password@mail.example.test/?token=mail-query",
      },
    });
    const { handle } = createServicesRoute({
      config,
      probeImpl: async (url) => {
        calls.push(url);
        return { status: 200 };
      },
    });
    const body = (await handle()).body;
    const json = JSON.stringify(body);

    for (const canary of canaries) assert.equal(json.includes(canary), false, `${canary} must not be serialized`);
    assert.equal(json.includes("mail-user"), false);
    assert.equal(json.includes("mail-password"), false);
    assert.equal(json.includes("mail-query"), false);
    assert.equal(calls.some((url) => /dev\.example\.test|stage\.example\.test|prod\.example\.test|mail\.example\.test/.test(url)), false);
    for (const id of ["dev", "stage", "prod"]) {
      const services = area(body, id).services;
      assert.ok(services.every((service) => service.url === null));
      assert.ok(services.every((service) => service.health === "unknown"));
    }
  });

  test("bounds unresponsive probes across flat and environment services and deduplicates URL plus host", async () => {
    const config = configWithEnvironments({
      environmentMail: { dev: "http://127.0.0.1:18450/" },
    });
    const seen = new Set();
    const { handle } = createServicesRoute({
      config,
      timeoutMs: 20,
      probeImpl: (url, { hostHeader, signal }) => new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          seen.add(`${url}|${hostHeader ?? ""}`);
          reject(new Error("aborted"));
        }, { once: true });
      }),
    });
    const started = Date.now();
    const body = (await handle()).body;
    const elapsed = Date.now() - started;
    const allServices = [
      ...body.services,
      ...body.environments.flatMap(({ services }) => services),
      ...body.serviceGroups.flatMap(({ services }) => services),
    ];
    const unique = new Set(allServices
      .filter(({ probe }) => probe)
      .map(({ probe, probeHost }) => `${probe}|${probeHost ?? ""}`));

    assert.ok(elapsed < 500, `bounded probe cycle took ${elapsed} ms`);
    assert.deepEqual(seen, unique, "every distinct probe received an abort, once per URL and host pair");
    assert.ok(allServices.filter(({ probe }) => probe).every(({ health }) => health === "down"));

    const flatMail = body.services.find(({ id }) => id === "mail");
    const nativeMail = environmentService(body, "local-docker", "mail");
    assert.equal(flatMail.probe, nativeMail.probe);
    assert.equal(flatMail.probeHost ?? null, nativeMail.probeHost ?? null);
    assert.equal(seen.has(`${flatMail.probe}|${flatMail.probeHost ?? ""}`), true);
    assert.equal([...seen].filter((key) => key === `${flatMail.probe}|${flatMail.probeHost ?? ""}`).length, 1);
  });
});
