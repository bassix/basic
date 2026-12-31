import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { buildEnvironments, buildServiceGroups } from "../environment-services.mjs";

const config = (services = {}) => ({ services: { probeHost: "host.docker.internal", ...services } });
const area = (result, id) => result.find((item) => item.id === id);
const service = (result, environment, id) => area(result, environment).services.find((item) => item.id === id);

describe("buildEnvironments", () => {
  test("always returns the five areas and native links use distinct configured ports", () => {
    const result = buildEnvironments(config({ native: { publicPort: 15252, adminPort: 15253, symfonyPort: 15201, mailerWebPort: 15250 } }));
    assert.deepEqual(result.map(({ id }) => id), ["local-native", "local-docker", "dev", "stage", "prod"]);
    assert.equal(service(result, "local-native", "website").url, "http://localhost:15252/en");
    assert.equal(service(result, "local-native", "admin").url, "http://localhost:15253/admin/");
    assert.equal(service(result, "local-native", "api").url, "http://localhost:15201/api/operator");
    assert.equal(service(result, "local-native", "mail").url, "http://localhost:15250/");
    assert.equal(service(result, "local-native", "website").probe, "http://host.docker.internal:15252/en");
    assert.equal(service(result, "local-native", "website").probeHost, "localhost:15252");
    assert.equal(service(result, "local-native", "website").kind, "environment");
  });

  test("applies native defaults but leaves explicitly invalid ports unconfigured", () => {
    const result = buildEnvironments(config({ native: { publicPort: "", adminPort: 0 } }));
    assert.equal(service(result, "local-native", "website").configured, false);
    assert.equal(service(result, "local-native", "website").url, null);
    assert.match(service(result, "local-native", "website").reason, /Port/);
    assert.equal(service(result, "local-native", "api").url, "http://localhost:10201/api/operator");
    assert.equal(service(result, "local-native", "mail").url, "http://localhost:10250/");
  });

  test("copies docker services without mutation and keeps down entries visible", () => {
    const input = [{ id: "website", label: "website", url: "https://localhost:10210/en", probe: "https://caddy:8443/en", probeHost: "localhost:8443", kind: "stack", health: "down" }];
    const original = structuredClone(input);
    const result = buildEnvironments(config(), input);
    assert.deepEqual(input, original);
    assert.equal(area(result, "local-docker").services.find((item) => item.id === "website").health, "down");
    assert.equal(service(result, "local-docker", "website").kind, "environment");
    assert.equal(service(result, "local-docker", "health").probe, "https://caddy:8443/api/health");
  });

  test("builds remote links under configured base paths and validates unsafe bases", () => {
    const bases = { dev: "https://dev.example.test/control/", stage: "https://stage.example.test:20210", prod: "" };
    const result = buildEnvironments(config({ environments: bases }));
    assert.equal(service(result, "dev", "website").url, "https://dev.example.test/control/en");
    assert.equal(service(result, "dev", "health").probe, "https://dev.example.test/control/api/health");
    assert.equal(service(result, "stage", "admin").url, "https://stage.example.test:20210/admin");
    assert.equal(service(result, "prod", "website").configured, false);
    for (const bad of ["javascript:alert(1)", "https://user:pass@example.test", "https://example.test/path?token=x", "https://example.test/path#frag", "not a URL"]) {
      const invalid = buildEnvironments(config({ environments: { dev: bad } }));
      const link = service(invalid, "dev", "website");
      assert.equal(link.configured, false, bad);
      assert.equal(link.url, null, bad);
      assert.ok(link.reason, bad);
    }
  });
});

test("Gitea links stay in their own group while the five environments remain separate", () => {
  const services = { giteaUrl: "https://git.example.test", giteaOwner: "team", giteaRepo: "starter", environments: { dev: "https://dev.example.test", prod: "" } };
  const configuration = config(services);
  const environments = buildEnvironments(config(services));
  const group = buildServiceGroups(configuration, [
    { id: "giteaRepository", group: "repository", url: "https://git.example.test/team/starter" },
    { id: "plan", group: "project", url: "https://git.example.test/team/starter/src/branch/develop/plan/README.md" },
  ])[0];
  assert.equal(service(environments, "dev", "api").url, "https://dev.example.test/api/operator");
  assert.deepEqual(environments.map(({ id }) => id), ["local-native", "local-docker", "dev", "stage", "prod"]);
  assert.ok(environments.every((environment) => environment.services.every(({ url }) => !url?.startsWith("https://git.example.test"))));
  assert.deepEqual(group.services.map(({ id }) => id), ["giteaRepository", "plan", "apiDocs"]);
  assert.equal(group.services[2].url, "https://git.example.test/team/starter/src/branch/develop/docs/api/README.md");
  assert.equal(area(environments, "prod").configured, false);
  assert.match(area(environments, "prod").reason, /not configured/);
  assert.equal(service(environments, "prod", "website").url, null);
});
