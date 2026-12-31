import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { nextSilentHistory, serviceOverview, silentServices } from "../../frontend/scripts/lib/service-overview.js";

const svc = (id, overrides = {}) => ({
  id,
  label: overrides.label ?? id,
  url: `https://example.test/${id}`,
  health: "up",
  http_status: 200,
  reason: null,
  note: null,
  ...overrides,
});

const env = (id, label, services, extra = {}) => ({
  id,
  label,
  configured: true,
  reason: null,
  services,
  ...extra,
});

const envById = (result, id) => result.environments.find((item) => item.id === id);

function realState({ stageMail = null, stageDown = false } = {}) {
  const down = (id, url, label = id) => svc(id, { label, url, health: "down", http_status: null });
  const up = (id, url, label = id) => svc(id, { label, url, health: "up", http_status: 200 });
  const off404 = (id, url, label = id) => svc(id, { label, url, health: "down", http_status: 404 });

  const stageServices = stageDown
    ? [
        down("website", "https://stage.example.test/en", "Website"),
        down("admin", "https://stage.example.test/admin", "Admin"),
        down("styleGuide", "https://stage.example.test/en/styleguide", "Style guide"),
        down("api", "https://stage.example.test/api/operator", "Public operator API"),
        down("health", "https://stage.example.test/api/health", "API health"),
      ]
    : [
        up("website", "https://stage.example.test/en", "Website"),
        up("admin", "https://stage.example.test/admin", "Admin"),
        off404("styleGuide", "https://stage.example.test/en/styleguide", "Style guide"),
        up("api", "https://stage.example.test/api/operator", "Public operator API"),
        up("health", "https://stage.example.test/api/health", "API health"),
        ...(stageMail ? [stageMail] : []),
      ];

  return {
    serviceGroups: [{
      id: "gitea",
      label: "Gitea",
      services: [
        off404("giteaRepository", "https://git.example.test/team/starter", "giteaRepository"),
        off404("giteaIssues", "https://git.example.test/team/starter/issues", "giteaIssues"),
        off404("apiDocs", "https://git.example.test/team/starter/src/branch/develop/docs/api/README.md", "API documentation (repository)"),
      ],
    }],
    environments: [
      env("local-native", "Local · Native", [
        down("website", "http://localhost:10252/en", "Website"),
        down("admin", "http://localhost:10253/admin/", "Admin"),
        down("styleGuide", "http://localhost:10252/en/styleguide", "Style guide"),
        down("api", "http://localhost:10201/api/operator", "Public operator API"),
        down("health", "http://localhost:10201/api/health", "API health"),
        down("mail", "http://localhost:10250/", "Mail"),
      ]),
      env("local-docker", "Local · Docker", [
        up("website", "https://localhost:10210/en", "website"),
        up("admin", "https://localhost:10210/admin/", "admin"),
        off404("styleGuide", "https://localhost:10210/en/styleguide", "styleGuide"),
        up("api", "https://localhost:10210/api/operator", "api"),
        up("health", "https://localhost:10210/api/health", "API health"),
        up("mail", "http://localhost:10225/", "mail"),
        down("adminer", "http://localhost:10220/", "adminer"),
        down("phpmyadmin", "http://localhost:10221/", "phpmyadmin"),
        up("dozzle", "http://localhost:10222/", "dozzle"),
        down("ollama", "http://localhost:11434/", "ollama"),
        up("mcrApi", "http://localhost:10260/api/snapshot", "mcrApi"),
        up("mcrLegacy", "http://localhost:10260/", "mcrLegacy"),
        up("snapshot", "http://localhost:10260/api/snapshot", "snapshot"),
        up("nginx", "http://localhost:10211/en", "HTTP gateway"),
      ]),
      env("dev", "Development", [
        up("website", "https://dev.example.test/en", "Website"),
        up("admin", "https://dev.example.test/admin", "Admin"),
        off404("styleGuide", "https://dev.example.test/en/styleguide", "Style guide"),
        up("api", "https://dev.example.test/api/operator", "Public operator API"),
        up("health", "https://dev.example.test/api/health", "API health"),
      ]),
      env("stage", "Staging", stageServices),
      env("prod", "Production", [
        svc("website", { label: "Website", url: null, health: "unknown", http_status: null }),
      ], { configured: false, reason: "Environment URL is not configured" }),
    ],
  };
}

describe("serviceOverview service state rules", () => {
  test("no url yields state none and no attention entry", () => {
    const result = serviceOverview({
      environments: [env("dev", "Development", [svc("website", { url: null, health: "down", http_status: null })])],
    });
    assert.equal(envById(result, "dev").services[0].state, "none");
    assert.deepEqual(result.attention, []);
  });

  test("http_status >= 500 is always a fault", () => {
    const result = serviceOverview({
      environments: [env("local-docker", "Local · Docker", [
        svc("website", { url: "https://localhost:10210/en", health: "up", http_status: 503 }),
        svc("styleGuide", { url: "https://localhost:10210/en/styleguide", health: "down", http_status: 500 }),
        svc("adminer", { url: "http://localhost:10220/", health: "down", http_status: 502 }),
      ])],
    });
    assert.equal(envById(result, "local-docker").services[0].state, "fault");
    assert.equal(envById(result, "local-docker").services[5].state, "fault");
    assert.equal(result.tools[0].state, "fault");
    assert.deepEqual(result.attention.map(({ detail }) => detail), ["HTTP 503", "HTTP 500", "HTTP 502"]);
  });

  test("health up is ok", () => {
    const result = serviceOverview({
      environments: [env("dev", "Development", [svc("website", { health: "up", http_status: 200 })])],
    });
    assert.equal(envById(result, "dev").services[0].state, "ok");
    assert.equal(envById(result, "dev").state, "running");
  });

  test("styleGuide with HTTP 404 is off, while another core service with 404 is fault", () => {
    const result = serviceOverview({
      environments: [env("dev", "Development", [
        svc("website", { health: "up", http_status: 200 }),
        svc("admin", { health: "down", http_status: 404 }),
        svc("styleGuide", { health: "down", http_status: 404 }),
      ])],
    });
    const dev = envById(result, "dev");
    assert.equal(dev.services[1].state, "fault");
    assert.equal(dev.services[5].state, "off");
    assert.equal(result.attention.length, 1);
    assert.equal(result.attention[0].service, "admin");
    assert.equal(result.attention[0].detail, "HTTP 404");
  });

  test("optional services without an answer are idle, non-optional tools wait once then fault", () => {
    const input = {
      environments: [env("local-docker", "Local · Docker", [
        svc("website", { url: "https://localhost:10210/en", health: "up", http_status: 200 }),
        svc("adminer", { url: "http://localhost:10220/", health: "down", http_status: null }),
        svc("phpmyadmin", { url: "http://localhost:10221/", health: "down", http_status: null }),
        svc("dozzle", { url: "http://localhost:10222/", health: "down", http_status: null }),
        svc("ollama", { url: "http://localhost:11434/", health: "down", http_status: null }),
        svc("publicDev", { url: "http://localhost:4200/", health: "down", http_status: null }),
        svc("adminDev", { url: "http://localhost:4201/", health: "down", http_status: null }),
        svc("ssr", { url: "http://localhost:4000/", health: "down", http_status: null }),
        svc("mcrApi", { url: "http://localhost:10260/api/snapshot", health: "down", http_status: null }),
      ])],
    };
    const first = serviceOverview(input);
    const optionalStates = first.tools.slice(0, 7).map(({ state }) => state);
    assert.deepEqual(optionalStates, ["idle", "idle", "idle", "idle", "idle", "idle", "idle"]);
    assert.equal(first.tools[7].state, "waiting");
    assert.equal(envById(first, "local-docker").state, "running");
    assert.deepEqual(first.attention, []);

    const second = serviceOverview({ ...input, previous: silentServices(input.environments) });
    assert.equal(second.tools[7].state, "fault");
    assert.equal(envById(second, "local-docker").state, "running");
    assert.deepEqual(second.attention, [{
      environment: "Local · Docker",
      service: "mcrApi",
      url: "http://localhost:10260/api/snapshot",
      detail: "No answer",
    }]);
  });

  test("health unknown maps to none", () => {
    const result = serviceOverview({
      environments: [env("dev", "Development", [
        svc("website", { health: "up", http_status: 200 }),
        svc("api", { health: "unknown", http_status: null }),
      ])],
    });
    assert.equal(envById(result, "dev").services[3].state, "none");
    assert.deepEqual(result.attention, []);
  });

  test("other down states become fault", () => {
    const result = serviceOverview({
      environments: [env("dev", "Development", [
        svc("website", { health: "up", http_status: 200 }),
        svc("health", { health: "down", http_status: 403 }),
      ])],
    });
    assert.equal(envById(result, "dev").services[2].state, "fault");
    assert.equal(envById(result, "dev").state, "faulty");
    assert.equal(result.attention[0].detail, "HTTP 403");
  });
});

describe("serviceOverview environment state, ordering and shape", () => {
  test("unconfigured environments report unconfigured and add no attention entries", () => {
    const result = serviceOverview({
      environments: [env("prod", "Production", [svc("website", { url: null })], { configured: false, reason: "Environment URL is not configured" })],
    });
    const prod = envById(result, "prod");
    assert.equal(prod.state, "unconfigured");
    assert.equal(prod.reason, "Environment URL is not configured");
    assert.equal(prod.origin, null);
    assert.deepEqual(result.attention, []);
  });

  test("stopped local environments mark every unanswered service idle, never fault", () => {
    const result = serviceOverview({
      environments: [env("local-docker", "Local · Docker", [
        svc("website", { url: "https://localhost:10210/en", health: "down", http_status: null }),
        svc("health", { url: "https://localhost:10210/api/health", health: "down", http_status: null }),
        svc("mcrApi", { url: "http://localhost:10260/api/snapshot", health: "down", http_status: null }),
      ])],
    });
    const docker = envById(result, "local-docker");
    assert.equal(docker.state, "stopped");
    assert.equal(docker.services[0].state, "idle");
    assert.equal(docker.services[2].state, "idle");
    assert.equal(result.tools[0].state, "idle");
    assert.deepEqual(result.attention, []);
  });

  test("orders known environments first and unknown environments afterwards, keeping CORE column order", () => {
    const result = serviceOverview({
      environments: [
        env("beta", "Beta", [svc("website", { url: "https://beta.example.test/en" })]),
        env("prod", "Production", [], { configured: false, reason: "Not set" }),
        env("local-native", "Local · Native", [svc("website", { url: "http://localhost:10252/en" })]),
        env("stage", "Staging", [svc("website", { url: "https://stage.example.test/en" })]),
        env("alpha", "Alpha", [svc("website", { url: "https://alpha.example.test/en" })]),
        env("dev", "Development", [
          svc("styleGuide", { url: "https://dev.example.test/en/styleguide" }),
          svc("website", { url: "https://dev.example.test/en" }),
          svc("health", { url: "https://dev.example.test/api/health" }),
        ]),
        env("local-docker", "Local · Docker", [svc("website", { url: "https://localhost:10210/en" })]),
      ],
    });
    assert.deepEqual(
      result.environments.map(({ id }) => id),
      ["local-docker", "local-native", "dev", "stage", "prod", "beta", "alpha"],
    );
    const dev = envById(result, "dev");
    assert.equal(dev.origin, "https://dev.example.test");
    assert.deepEqual(dev.services.map((item) => item?.id ?? null), ["website", null, "health", null, null, "styleGuide"]);
  });

  test("extracts serviceGroups as plain links without state and sorts attention by environment order", () => {
    const result = serviceOverview({
      serviceGroups: [{
        id: "gitea",
        label: "Gitea",
        services: [svc("giteaRepository", { label: "giteaRepository", url: "https://git.example.test/team/starter", health: "down", http_status: 404 })],
      }],
      environments: [
        env("stage", "Staging", [
          svc("website", { url: "https://stage.example.test/en", health: "up", http_status: 200 }),
          svc("api", { url: "https://stage.example.test/api/operator", health: "down", http_status: 503 }),
        ]),
        env("dev", "Development", [
          svc("website", { url: "https://dev.example.test/en", health: "up", http_status: 200 }),
          svc("health", { url: "https://dev.example.test/api/health", health: "down", http_status: null }),
        ]),
      ],
      previous: new Set(["dev:health"]),
    });
    assert.deepEqual(result.links, [{ id: "giteaRepository", label: "giteaRepository", url: "https://git.example.test/team/starter" }]);
    assert.deepEqual(result.attention.map(({ environment, detail }) => [environment, detail]), [
      ["Development", "No answer"],
      ["Staging", "HTTP 503"],
    ]);
  });
});

describe("serviceOverview real-state scenarios", () => {
  test("real state produces an empty attention list", () => {
    const result = serviceOverview(realState());
    assert.deepEqual(result.attention, []);
    assert.deepEqual(
      result.environments.map(({ id, state }) => [id, state]),
      [
        ["local-docker", "running"],
        ["local-native", "stopped"],
        ["dev", "running"],
        ["stage", "running"],
        ["prod", "unconfigured"],
      ],
    );
    assert.equal(envById(result, "local-docker").services[5].state, "off");
    assert.equal(envById(result, "local-native").services[0].state, "idle");
    assert.equal(result.links.length, 3);
  });

  test("stage mail without an answer waits once and adds one attention entry on the second miss", () => {
    const state = realState({
      stageMail: svc("mail", { label: "Mail", url: "https://mail.stage.example.test/", health: "down", http_status: null }),
    });
    const first = serviceOverview(state);
    assert.equal(envById(first, "stage").state, "running");
    assert.equal(envById(first, "stage").services[4].state, "waiting");
    assert.deepEqual(first.attention, []);

    const second = serviceOverview({ ...state, previous: silentServices(state.environments) });
    assert.equal(envById(second, "stage").state, "faulty");
    assert.equal(envById(second, "stage").services[4].state, "fault");
    assert.deepEqual(second.attention, [{
      environment: "Staging",
      service: "Mail",
      url: "https://mail.stage.example.test/",
      detail: "No answer",
    }]);
  });

  test("stage without any answer waits once and becomes unreachable on the second silent check", () => {
    const state = realState({ stageDown: true });
    const first = serviceOverview(state);
    assert.equal(envById(first, "stage").state, "waiting");
    assert.deepEqual(first.attention, []);

    const second = serviceOverview({ ...state, previous: silentServices(state.environments) });
    assert.equal(envById(second, "stage").state, "unreachable");
    assert.deepEqual(second.attention, [{
      environment: "Staging",
      service: null,
      url: "https://stage.example.test/en",
      detail: "No answer",
    }]);
  });
});

describe("serviceOverview missed-check hysteresis", () => {
  test("missed once is waiting, missed twice is fault, back again resets to ok and waiting", () => {
    const missed = {
      environments: [env("dev", "Development", [
        svc("website", { url: "https://dev.example.test/en", health: "up", http_status: 200 }),
        svc("health", { url: "https://dev.example.test/api/health", health: "down", http_status: null }),
      ])],
    };
    const recovered = {
      environments: [env("dev", "Development", [
        svc("website", { url: "https://dev.example.test/en", health: "up", http_status: 200 }),
        svc("health", { url: "https://dev.example.test/api/health", health: "up", http_status: 200 }),
      ])],
    };

    const first = serviceOverview(missed);
    assert.equal(envById(first, "dev").services[2].state, "waiting");
    assert.equal(envById(first, "dev").state, "running");
    assert.deepEqual(first.attention, []);

    const afterFirst = silentServices(missed.environments);
    assert.deepEqual([...afterFirst], ["dev:health"]);

    const second = serviceOverview({ ...missed, previous: afterFirst });
    assert.equal(envById(second, "dev").services[2].state, "fault");
    assert.equal(envById(second, "dev").state, "faulty");
    assert.equal(second.attention.length, 1);

    const third = serviceOverview({ ...recovered, previous: silentServices(missed.environments) });
    assert.equal(envById(third, "dev").services[2].state, "ok");
    assert.equal(envById(third, "dev").state, "running");
    assert.deepEqual(third.attention, []);

    const fourth = serviceOverview({ ...missed, previous: silentServices(recovered.environments) });
    assert.equal(envById(fourth, "dev").services[2].state, "waiting");
    assert.equal(envById(fourth, "dev").state, "running");
    assert.deepEqual(fourth.attention, []);
  });

  test("HTTP 503 is a fault at once even without previous silent keys", () => {
    const result = serviceOverview({
      environments: [env("dev", "Development", [
        svc("website", { url: "https://dev.example.test/en", health: "up", http_status: 200 }),
        svc("api", { url: "https://dev.example.test/api/operator", health: "down", http_status: 503 }),
      ])],
      previous: null,
    });
    assert.equal(envById(result, "dev").services[3].state, "fault");
    assert.equal(envById(result, "dev").state, "faulty");
    assert.equal(result.attention[0].detail, "HTTP 503");
  });

  test("the same checked_at twice counts as one check", () => {
    const state = realState({ stageDown: true });
    const firstStep = nextSilentHistory(null, { ...state, checked_at: "2026-12-23T20:00:00Z" });
    const firstOverview = serviceOverview({ ...state, previous: firstStep.previous });
    assert.equal(envById(firstOverview, "stage").state, "waiting");
    assert.deepEqual(firstOverview.attention, []);

    const cachedStep = nextSilentHistory(firstStep.history, { ...state, checked_at: "2026-12-23T20:00:00Z" });
    const cachedOverview = serviceOverview({ ...state, previous: cachedStep.previous });
    assert.equal(envById(cachedOverview, "stage").state, "waiting");
    assert.deepEqual(cachedOverview.attention, []);

    const nextStep = nextSilentHistory(cachedStep.history, { ...state, checked_at: "2026-12-23T20:00:30Z" });
    const nextOverview = serviceOverview({ ...state, previous: nextStep.previous });
    assert.equal(envById(nextOverview, "stage").state, "unreachable");
    assert.equal(nextOverview.attention.length, 1);
  });
});
