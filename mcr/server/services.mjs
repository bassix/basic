// Services list and health probe handler (M2 of #441, the Services start page).
// Probes go to the probe host because inside Docker `localhost` is the container, not the host.
// No token or secret is read here; only public URLs are probed.
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

import { buildEnvironments, buildServiceGroups } from "./environment-services.mjs";

// An IPv6 literal must be bracketed in a URL authority; hostnames and IPv4 addresses pass through.
export function urlHost(host) {
  const value = String(host ?? "");
  return value.includes(":") && !value.startsWith("[") ? `[${value}]` : value;
}

export function buildServices(config, { releaseIssue = null } = {}) {
  const {
    caddyPort = "",
    nginxPort = "",
    mailerWebPort = "",
    adminerPort = "",
    phpmyadminPort = "",
    mcrPort = "",
    giteaUrl = "",
    giteaOwner = "",
    giteaRepo = "",
    ollamaBaseUrl = "",
    dozzleUrl = "",
    openWebuiUrl = "",
    probeMode = "native",
    probeHost = "127.0.0.1",
  } = config.services || {};

  const services = [];
  const isNative = probeMode === "native";
  const safeGiteaUrl = validatedGiteaBase(giteaUrl);
  const edgeHostHeader = isNative ? `localhost:${caddyPort}` : "localhost:8443";
  const caddyPortNative = isNative ? caddyPort : "8443";

  // Stack services
  if (caddyPort) {
    const baseNative = `https://localhost:${caddyPort}`;

    services.push({
      id: "website",
      group: "stack",
      label: "website",
      url: `${baseNative}/en`,
      probe: isNative ? `https://${urlHost(probeHost)}:${caddyPort}/en` : "https://caddy:8443/en",
      probeHost: edgeHostHeader,
      kind: "stack",
    });

    services.push({
      id: "admin",
      group: "stack",
      label: "admin",
      url: `${baseNative}/admin/`,
      probe: isNative ? `https://${urlHost(probeHost)}:${caddyPort}/admin/` : "https://caddy:8443/admin/",
      probeHost: edgeHostHeader,
      kind: "stack",
    });

    services.push({
      id: "styleGuide",
      group: "stack",
      label: "styleGuide",
      url: `${baseNative}/en/styleguide`,
      probe: isNative ? `https://${urlHost(probeHost)}:${caddyPort}/en/styleguide` : "https://caddy:8443/en/styleguide",
      probeHost: edgeHostHeader,
      kind: "stack",
    });
  }

  if (mailerWebPort) {
    services.push({
      id: "mail",
      group: "stack",
      label: "mail",
      url: `http://localhost:${mailerWebPort}/`,
      probe: isNative ? `http://${urlHost(probeHost)}:${mailerWebPort}/` : "http://mailer:8025/",
      probeHost: null,
      kind: "stack",
    });
  }

  if (adminerPort) {
    services.push({
      id: "adminer",
      group: "stack",
      label: "adminer",
      url: `http://localhost:${adminerPort}/`,
      probe: isNative ? `http://${urlHost(probeHost)}:${adminerPort}/` : "http://adminer:8080/",
      probeHost: null,
      kind: "stack",
    });
  }

  if (phpmyadminPort) {
    services.push({
      id: "phpmyadmin",
      group: "stack",
      label: "phpmyadmin",
      url: `http://localhost:${phpmyadminPort}/`,
      probe: isNative ? `http://${urlHost(probeHost)}:${phpmyadminPort}/` : "http://phpmyadmin:80/",
      probeHost: null,
      kind: "stack",
    });
  }

  if (dozzleUrl) {
    services.push({
      id: "dozzle",
      group: "stack",
      label: "dozzle",
      url: dozzleUrl,
      probe: replaceLocalhostWithProbeHost(dozzleUrl, probeHost),
      probeHost: null,
      kind: "stack",
    });
  }

  // Repository services (only when giteaUrl is set)
  if (safeGiteaUrl && giteaOwner && giteaRepo) {
    const repoBase = `${safeGiteaUrl}/${giteaOwner}/${giteaRepo}`;
    services.push({ id: "giteaRepository", group: "repository", label: "giteaRepository", url: repoBase, probe: repoBase, probeHost: null, kind: "repository" });
    services.push({ id: "giteaIssues", group: "repository", label: "giteaIssues", url: `${repoBase}/issues`, probe: `${repoBase}/issues`, probeHost: null, kind: "repository" });
    services.push({ id: "giteaPulls", group: "repository", label: "giteaPulls", url: `${repoBase}/pulls`, probe: `${repoBase}/pulls`, probeHost: null, kind: "repository" });
    services.push({ id: "giteaActions", group: "repository", label: "giteaActions", url: `${repoBase}/actions`, probe: `${repoBase}/actions`, probeHost: null, kind: "repository" });

    if (releaseIssue && typeof releaseIssue.number === "number") {
      services.push({
        id: "releaseIssue",
        group: "repository",
        label: "releaseIssue",
        url: `${repoBase}/issues/${releaseIssue.number}`,
        probe: `${repoBase}/issues/${releaseIssue.number}`,
        probeHost: null,
        kind: "repository",
      });
    }

    services.push({ id: "giteaMilestones", group: "repository", label: "giteaMilestones", url: `${repoBase}/milestones`, probe: `${repoBase}/milestones`, probeHost: null, kind: "repository" });
  }

  // Models services
  if (openWebuiUrl) {
    services.push({
      id: "openWebui",
      group: "models",
      label: "openWebui",
      url: openWebuiUrl,
      probe: replaceLocalhostWithProbeHost(openWebuiUrl, probeHost),
      probeHost: null,
      kind: "models",
    });
  }

  if (ollamaBaseUrl) {
    const probeUrl = replaceLocalhostWithProbeHost(`${ollamaBaseUrl}/api/version`, probeHost);
    services.push({
      id: "ollama",
      group: "models",
      label: "ollama",
      url: `${ollamaBaseUrl}/api/version`,
      probe: probeUrl,
      probeHost: null,
      kind: "models",
    });
  }

  // Control room services
  if (mcrPort) {
    const baseNative = `https://localhost:${caddyPort}`;

    services.push({
      id: "mcrApi",
      group: "controlRoom",
      label: "mcrApi",
      url: `${baseNative}/mcr/api/health`,
      probe: isNative ? `https://${urlHost(probeHost)}:${caddyPort}/mcr/api/health` : "https://caddy:8443/mcr/api/health",
      probeHost: edgeHostHeader,
      kind: "controlRoom",
    });

    services.push({
      id: "mcrLegacy",
      group: "controlRoom",
      label: "mcrLegacy",
      url: `http://localhost:${mcrPort}/`,
      probe: isNative ? `http://${urlHost(probeHost)}:${mcrPort}/` : `http://127.0.0.1:${mcrPort}/`,
      probeHost: `localhost:${mcrPort}`,
      kind: "controlRoom",
    });

    services.push({ id: "snapshot", group: "controlRoom", label: "snapshot", url: `${baseNative}/mcr/api/snapshot`, probe: isNative ? `https://${urlHost(probeHost)}:${caddyPort}/mcr/api/snapshot` : "https://caddy:8443/mcr/api/snapshot", probeHost: edgeHostHeader, kind: "controlRoom" });
  }

  // Project services (only when giteaUrl is set)
  if (safeGiteaUrl && giteaOwner && giteaRepo) {
    const baseSrc = `${safeGiteaUrl}/${giteaOwner}/${giteaRepo}/src/branch/develop`;
    services.push({ id: "plan", group: "project", label: "plan", url: `${baseSrc}/plan/README.md`, probe: `${baseSrc}/plan/README.md`, probeHost: null, kind: "project" });
    services.push({ id: "docs", group: "project", label: "docs", url: `${baseSrc}/docs/`, probe: `${baseSrc}/docs/`, probeHost: null, kind: "project" });
    services.push({ id: "releaseLadder", group: "project", label: "releaseLadder", url: `${baseSrc}/plan/README.md#releases`, probe: `${baseSrc}/plan/README.md`, probeHost: null, kind: "project" });
  }

  return services;
}

function validatedGiteaBase(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
    return url.href.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function replaceLocalhostWithProbeHost(url, probeHost) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
      parsed.hostname = urlHost(probeHost);
      return parsed.toString();
    }
    return url;
  } catch {
    return url;
  }
}

export function createServicesRoute({ config, probeImpl = defaultProbe, clock = () => Date.now(), timeoutMs = 2000, cacheMs = 10000, snapshot = () => null }) {
  let cached = null;
  let cacheTime = 0;
  let inFlight = null;

  async function handle() {
    const now = clock();
    if (cached && now - cacheTime < cacheMs) {
      return { status: 200, body: cached };
    }

    if (inFlight) {
      return inFlight;
    }

    inFlight = (async () => {
      const releaseIssue = findReleaseIssue(snapshot());
      const services = buildServices(config, { releaseIssue });
      const environments = buildEnvironments(config, services);
      const serviceGroups = buildServiceGroups(config, services);
      const allServices = [...services, ...environments.flatMap((environment) => environment.services), ...serviceGroups.flatMap((group) => group.services)];

      // Collect unique probe URLs to avoid duplicate fetches per cycle
      const uniqueProbes = new Map();
      for (const service of allServices) {
        if (!service.probe) {
          continue;
        }
        const hostHeader = service.probeHost ?? "";
        const key = service.probe + "|" + hostHeader;
        if (!uniqueProbes.has(key)) {
          uniqueProbes.set(key, { url: service.probe, hostHeader: service.probeHost ?? null });
        }
      }

      // All probes of a cycle run concurrently; each one is bounded by the timeout even
      // when the probe implementation never settles, so a cycle never exceeds one timeout.
      const probeResults = new Map();
      await Promise.all(
        [...uniqueProbes.values()].map(async ({ url, hostHeader }) => {
          const key = url + "|" + (hostHeader ?? "");
          let timer;
          const controller = new AbortController();
          const deadline = new Promise((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error("timeout"));
            }, timeoutMs);
          });
          try {
            const result = await Promise.race([probeImpl(url, { hostHeader, timeoutMs, signal: controller.signal }), deadline]);
            probeResults.set(key, { health: result.status >= 200 && result.status < 400 ? "up" : "down", http_status: Number.isInteger(result.status) ? result.status : null });
          } catch {
            probeResults.set(key, { health: "down", http_status: null });
          } finally {
            clearTimeout(timer);
          }
        }),
      );

      const checked = (service) => {
        if (!service.probe) {
          return { ...service, health: "unknown" };
        }
        const hostHeader = service.probeHost ?? "";
        const result = probeResults.get(service.probe + "|" + hostHeader) ?? { health: "down", http_status: null };
        // 401 and 403 mean the server answered and wants a login, for every kind of service. 404 counts as login wall only for pages of a private Gitea (repository, project), which hides pages from anonymous visitors (#1289).
        const loginWall = result.health === "down" && (result.http_status === 401 || result.http_status === 403 || (result.http_status === 404 && ["repository", "project"].includes(service.kind)));
        return { ...service, ...result, ...(loginWall ? { health: "unknown", note: "Reachable; the page needs a login, so it cannot be verified anonymously" } : {}) };
      };

      cached = {
        checked_at: now,
        services: services.map(checked),
        serviceGroups: serviceGroups.map((group) => ({ ...group, services: group.services.map(checked) })),
        environments: environments.map((environment) => ({ ...environment, services: environment.services.map(checked) })),
      };
      cacheTime = now;
      return { status: 200, body: cached };
    })().finally(() => {
      inFlight = null;
    });

    return inFlight;
  }

  return { async handle() { return handle(); } };
}

export function defaultProbe(url, { hostHeader, timeoutMs = 2000, signal } = {}) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const isHttps = parsedUrl.protocol === "https:";
    const Client = isHttps ? httpsRequest : httpRequest;

    const options = {
      method: "GET",
      timeout: timeoutMs,
      headers: { host: hostHeader ?? parsedUrl.host },
      signal,
    };

    if (isHttps) {
      options.rejectUnauthorized = false;
      if (hostHeader) {
        const hostname = hostHeader.split(":")[0];
        options.servername = hostname;
      }
    }

    // One settlement, and the socket is always closed: the status line is all the probe needs, so the response is
    // destroyed at once instead of drained; a hard timer ends the request at the deadline even when bytes trickle in.
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(hard);
      fn(value);
    };
    const req = Client(url, options, (res) => {
      settle(resolve, { status: res.statusCode });
      res.destroy();
    });
    const hard = setTimeout(() => {
      req.destroy(new Error("timeout"));
    }, timeoutMs);

    req.on("timeout", () => {
      req.destroy(new Error("timeout"));
    });

    req.on("error", (err) => {
      settle(reject, err);
    });

    req.on("close", () => {
      settle(reject, new Error("closed"));
    });

    req.end();
  });
}

export function findReleaseIssue(snapshot) {
  try {
    const issues = snapshot?.objects?.gitea?.issues;
    if (!Array.isArray(issues)) {
      return null;
    }

    const releaseIssues = issues.filter(
      (issue) => issue.kind === "release" && issue.state === "open"
    );

    if (releaseIssues.length === 0) {
      return null;
    }

    const highest = releaseIssues.reduce((max, issue) =>
      issue.number > max.number ? issue : max
    );

    return { number: highest.number, title: highest.title };
  } catch {
    return null;
  }
}
