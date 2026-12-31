const AREAS = [
  ["local-native", "Local · Native"],
  ["local-docker", "Local · Docker"],
  ["dev", "Development"],
  ["stage", "Staging"],
  ["prod", "Production"],
];
const NATIVE = [
  ["website", "Website", "publicPort", 10252, "/en"],
  ["admin", "Admin", "adminPort", 10253, "/admin/"],
  ["styleGuide", "Style guide", "publicPort", 10252, "/en/styleguide"],
  ["api", "Public operator API", "symfonyPort", 10201, "/api/operator"],
  ["health", "API health", "symfonyPort", 10201, "/api/health"],
  ["mail", "Mail", "mailerWebPort", 10250, "/"],
];
const ENVIRONMENT_LINKS = [
  ["website", "Website", "en"], ["admin", "Admin", "admin"],
  ["styleGuide", "Style guide", "en/styleguide"], ["api", "Public operator API", "api/operator"],
  ["health", "API health", "api/health"],
];

function portValue(value, fallback) {
  const validType = value === undefined || value === null || typeof value === "number" ||
    (typeof value === "string" && /^\d+$/.test(value));
  if (!validType) return null;
  const port = value === undefined || value === null ? fallback : Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

function entry(id, label, url, probe, configured = true, reason = null, extra = {}) {
  return {
    id,
    label,
    url,
    probe,
    probeHost: null,
    kind: "environment",
    configured,
    ...(reason ? { reason } : {}),
    ...extra,
  };
}

function nativeServices(config) {
  const native = config?.services?.native ?? {};
  const probeHost = String(config?.services?.probeHost || "127.0.0.1");
  return NATIVE.map(([id, label, key, fallback, path]) => {
    const port = portValue(native[key], fallback);
    if (!port) return entry(id, label, null, null, false, "Port is not configured");
    const url = new URL(path, `http://localhost:${port}`).href;
    const targetHost = probeHost.includes(":") && !probeHost.startsWith("[") ? `[${probeHost}]` : probeHost;
    const probeUrl = new URL(path, `http://${targetHost}:${port}`).href;
    return entry(id, label, url, probeUrl, true, null, { probeHost: `localhost:${port}` });
  });
}

function trustedBase(raw) {
  if (!raw) return { base: null, reason: "Environment URL is not configured" };
  if (typeof raw !== "string" || !/^https?:\/\//i.test(raw)) {
    return { base: null, reason: "Environment URL is invalid" };
  }
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) {
      return { base: null, reason: "Environment URL must use HTTP or HTTPS" };
    }
    if (url.username || url.password) {
      return { base: null, reason: "Environment URL must not contain credentials" };
    }
    if (raw.includes("?") || raw.includes("#")) {
      return { base: null, reason: "Environment URL must not contain a query or fragment" };
    }
    return { base: url.href.endsWith("/") ? url.href : `${url.href}/`, reason: null };
  } catch {
    return { base: null, reason: "Environment URL is invalid" };
  }
}

function remoteServices(raw) {
  const { base, reason } = trustedBase(raw);
  return ENVIRONMENT_LINKS.map(([id, label, path]) => {
    if (!base) return entry(id, label, null, null, false, reason);
    const url = new URL(path, base).href;
    const probe = url;
    return entry(id, label, url, probe);
  });
}

function documentation(config) {
  const { giteaUrl, giteaOwner, giteaRepo } = config.services ?? {};
  const { base } = trustedBase(giteaUrl);
  const validName = (value) => typeof value === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(value);
  const url = base && validName(giteaOwner) && validName(giteaRepo)
    ? new URL(`${giteaOwner}/${giteaRepo}/src/branch/develop/docs/api/README.md`, base).href : null;
  return entry("apiDocs", "API documentation (repository)", url, url, Boolean(url), url ? null : "API documentation is in the repository; interactive docs are disabled", { group: "repository" });
}

export function buildServiceGroups(config, services = []) {
  return [{
    id: "gitea",
    label: "Gitea",
    services: [
      ...services.filter((service) => service.group === "repository" || service.group === "project"),
      documentation(config),
    ],
  }];
}

function mailService(raw) {
  if (!raw) return [];
  const { base, reason } = trustedBase(raw);
  return [entry("mail", "Mail", base, base, Boolean(base), reason)];
}

function dockerServices(services, config) {
  const copy = (Array.isArray(services) ? services : [])
    .filter((service) => service.group !== "repository" && service.group !== "project")
    .map((service) => ({ ...service, kind: "environment" }));
  for (const [id, label, key, path] of [["nginx", "HTTP gateway", "nginxPort", "/en"], ["publicDev", "Public dev server", "publicDevPort", "/en"], ["adminDev", "Admin dev server", "adminDevPort", "/admin/"], ["ssr", "SSR server", "ssrPort", "/en"]]) {
    const port = portValue(config.services?.[key], null);
    if (!port) continue;
    const host = config.services?.probeHost || "127.0.0.1";
    const target = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
    copy.push(entry(id, label, `http://localhost:${port}${path}`, `http://${target}:${port}${path}`, true, null, { probeHost: `localhost:${port}` }));
  }
  const website = copy.find((service) => service.id === "website" && service.url);
  if (!website) return copy;
  let origin;
  try { origin = new URL(website.url).origin; } catch { return copy; }
  let probeBase = origin;
  try { if (website.probe) probeBase = new URL(website.probe).origin; } catch { /* retain the displayed origin */ }
  for (const [id, label, path] of [["health", "API health", "/api/health"]]) {
    if (!copy.some((service) => service.id === id)) {
      copy.push(entry(id, label, new URL(path, origin).href, new URL(path, probeBase).href, true, null, {
        probeHost: website.probeHost ?? null,
      }));
    }
  }
  return copy;
}

export function buildEnvironments(config, dockerServiceList = []) {
  const environments = config?.services?.environments ?? {};
  return AREAS.map(([id, label]) => ({
    id,
    label,
    configured: id.startsWith("local-") || Boolean(trustedBase(environments[id]).base),
    reason: id.startsWith("local-") ? null : trustedBase(environments[id]).reason,
    services: id === "local-native" ? nativeServices(config)
      : id === "local-docker" ? dockerServices(dockerServiceList, config)
        : [...remoteServices(environments[id]), ...mailService(config.services?.environmentMail?.[id])],
  }));
}
