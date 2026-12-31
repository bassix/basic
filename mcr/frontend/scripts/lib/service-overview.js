// Pure status and layout model for the "Environments & services" view.

const CORE = ["website", "admin", "health", "api", "mail", "styleGuide"];
const CORE_SET = new Set(CORE);
const LOCAL = new Set(["local-docker", "local-native"]);
const OPTIONAL = new Set(["adminer", "phpmyadmin", "dozzle", "ollama", "publicDev", "adminDev", "ssr"]);
const ENV_ORDER = ["local-docker", "local-native", "dev", "stage", "prod"];

const serviceKey = (environmentId, serviceId) => `${environmentId}:${serviceId}`;
const isSilent = (service) => Boolean(service?.url) && service.http_status == null && service.health === "down";

function envRank(id) {
  const index = ENV_ORDER.indexOf(id);
  return index === -1 ? ENV_ORDER.length : index;
}

function safeOrigin(raw) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed.origin;
  } catch { /* Ignore invalid or non-HTTP URLs. */ }
  return null;
}

function serviceState(service, { stopped = false, unconfigured = false, wasSilent = false } = {}) {
  if (unconfigured || !service.url) return "none";
  if (typeof service.http_status === "number" && service.http_status >= 500) return "fault";
  if (service.health === "up") return "ok";
  if (service.id === "styleGuide" && service.http_status === 404) return "off";
  if (service.http_status == null && (stopped || OPTIONAL.has(service.id))) return "idle";
  if (service.health === "unknown") return "none";
  if (service.http_status == null && service.health === "down" && !wasSilent) return "waiting";
  return "fault";
}

function serviceDetail(service) {
  if (!service.url) return null;
  return service.http_status == null ? "No answer" : `HTTP ${service.http_status}`;
}

function environmentState(environment, rawServices, previous) {
  if (!environment.configured) return "unconfigured";
  const coreWithUrl = rawServices.filter((service) => CORE_SET.has(service.id) && Boolean(service.url));
  if (coreWithUrl.length > 0 && coreWithUrl.every((service) => service.http_status == null && service.health === "down")) {
    if (LOCAL.has(environment.id)) return "stopped";
    const allWereSilent = Boolean(previous) && coreWithUrl.every((service) => previous.has(serviceKey(environment.id, service.id)));
    return allWereSilent ? "unreachable" : "waiting";
  }
  return coreWithUrl.some((service) =>
    serviceState(service, { wasSilent: Boolean(previous?.has(serviceKey(environment.id, service.id))) }) === "fault",
  ) ? "faulty" : "running";
}

function mapService(service, environmentId, flags, previous) {
  const wasSilent = Boolean(previous?.has(serviceKey(environmentId, service.id)));
  return {
    id: service.id,
    label: service.label,
    url: service.url ?? null,
    state: serviceState(service, { ...flags, wasSilent }),
    detail: serviceDetail(service),
  };
}

export function silentServices(environments = []) {
  const keys = new Set();
  for (const environment of environments) {
    if (environment?.configured === false) continue;
    const rawServices = Array.isArray(environment?.services) ? environment.services : [];
    for (const service of rawServices) {
      if (isSilent(service)) keys.add(serviceKey(environment.id, service.id));
    }
  }
  return keys;
}

// Keep the silent-service set across two distinct checks; a cached response with the same checked_at stays one check.
export function nextSilentHistory(history, result) {
  const checkedAt = result?.checked_at ?? null;
  if (checkedAt !== null && history?.checkedAt === checkedAt) {
    return {
      previous: history.previous ?? null,
      history,
    };
  }
  const previous = history?.current ?? null;
  const current = silentServices(result?.environments ?? []);
  return {
    previous,
    history: { checkedAt, previous, current },
  };
}

export function serviceOverview({ environments = [], serviceGroups = [], previous = null } = {}) {
  const sorted = [...environments].sort((a, b) => envRank(a.id) - envRank(b.id));
  const attention = [];
  const mappedEnvironments = [];
  let tools = [];

  for (const environment of sorted) {
    const rawServices = Array.isArray(environment.services) ? environment.services : [];
    const state = environmentState(environment, rawServices, previous);
    const flags = { stopped: state === "stopped", unconfigured: state === "unconfigured" };
    const byId = new Map(rawServices.map((service) => [service.id, service]));
    const website = byId.get("website");
    const origin = safeOrigin(website?.url);
    const coreServices = CORE.map((id) => {
      const service = byId.get(id);
      return service ? mapService(service, environment.id, flags, previous) : null;
    });
    const extraServices = rawServices
      .filter((service) => !CORE_SET.has(service.id))
      .map((service) => mapService(service, environment.id, flags, previous));

    if (environment.id === "local-docker") tools = extraServices;

    if (state === "unreachable") {
      const targetUrl = website?.url ?? rawServices.find((service) => CORE_SET.has(service.id) && service.url)?.url ?? origin;
      attention.push({
        environment: environment.label,
        service: null,
        url: targetUrl ?? null,
        detail: "No answer",
      });
    } else if (state !== "unconfigured") {
      for (const service of [...coreServices, ...extraServices]) {
        if (service?.state === "fault") {
          attention.push({
            environment: environment.label,
            service: service.label,
            url: service.url,
            detail: service.detail,
          });
        }
      }
    }

    mappedEnvironments.push({
      id: environment.id,
      label: environment.label,
      state,
      reason: environment.reason ?? null,
      origin,
      services: coreServices,
    });
  }

  const links = serviceGroups.flatMap((group) =>
    (Array.isArray(group?.services) ? group.services : []).map(({ id, label, url }) => ({
      id,
      label,
      url: url ?? null,
    })),
  );

  return { attention, environments: mappedEnvironments, tools, links };
}
