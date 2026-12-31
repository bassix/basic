import { fetchServices } from "../lib/api.js";
import { el, keepScroll } from "../lib/dom.js";
import { nextSilentHistory, serviceOverview } from "../lib/service-overview.js";

const COLUMNS = [
  { id: "website", label: "Website" },
  { id: "admin", label: "Admin" },
  { id: "health", label: "API health" },
  { id: "api", label: "Operator API" },
  { id: "mail", label: "Mail" },
  { id: "styleGuide", label: "Style guide" },
];

const ENV_STATES = {
  running: "Running",
  faulty: "Running, with a fault",
  stopped: "Not running",
  unreachable: "Unreachable",
  waiting: "Checking again",
  unconfigured: "Not configured",
};

const SERVICE_STATES = {
  ok: { label: "Reachable", sign: "●" },
  fault: { label: "Fault", sign: "!" },
  waiting: { label: "Checking again", sign: "…" },
  off: { label: "Off", sign: "–" },
  idle: { label: "Not started", sign: "○" },
  none: { label: "Not checked", sign: "–" },
};

const title = (value) => String(value).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (letter) => letter.toUpperCase());
const serviceName = (label, names) => names[label] ?? title(label);

function safeUrl(raw) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed.href;
  } catch { /* An unconfigured or unsafe address stays visible without a link. */ }
  return null;
}

function shortAddress(url, rowOrigin) {
  const parsed = new URL(url);
  if (!rowOrigin || parsed.origin === rowOrigin) return parsed.pathname || "/";
  const base = new URL(rowOrigin);
  const prefix = parsed.hostname === base.hostname && parsed.port ? `:${parsed.port}` : parsed.host;
  const path = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
  return `${prefix}${path}`;
}

function externalLinkAttrs(url, key) {
  return { href: url, target: "_blank", rel: "noopener noreferrer", title: url, ...(key ? { "data-key": key } : {}) };
}

function attentionSection(items, names) {
  const headingId = "services-attention-heading";
  return el("section", { className: "service-attention", attrs: { "aria-labelledby": headingId } }, [
    el("h3", { className: "services-section-heading", attrs: { id: headingId } }, [
      "Needs attention ",
      el("span", { className: "service-attention-count", text: String(items.length) }),
    ]),
    el("ul", { className: "service-attention-list" }, items.map((item, index) => {
      const url = safeUrl(item.url);
      const name = item.service ? serviceName(item.service, names) : "All services";
      return el("li", { className: "service-attention-item" }, [
        el("span", { className: "service-attention-env", text: item.environment }),
        url
          ? el("a", { className: "service-attention-link", text: name, attrs: externalLinkAttrs(url, `attention-${index}`) })
          : el("span", { className: "service-attention-link", text: name }),
        el("span", { className: "service-attention-detail", text: item.detail }),
      ]);
    })),
  ]);
}

function serviceCell(service, column, environment, names) {
  const url = service ? safeUrl(service.url) : null;
  if (!service || !url) {
    return el("td", { className: "service-cell is-empty", attrs: { "data-label": column.label } }, [
      el("span", { className: "service-empty", text: "–", attrs: { "aria-hidden": "true" } }),
      el("span", { className: "sr-only", text: "not available" }),
    ]);
  }
  const stateInfo = SERVICE_STATES[service.state] ?? SERVICE_STATES.none;
  const name = serviceName(service.label, names);
  const showStateWord = service.state === "fault" || service.state === "waiting" || service.state === "off" || service.state === "idle";
  return el("td", { className: `service-cell is-${service.state}`, attrs: { "data-label": column.label } }, [
    el("div", { className: "service-cell-main" }, [
      el("span", { className: `service-sign is-${service.state}`, text: stateInfo.sign, attrs: { "aria-hidden": "true" } }),
      el("a", { className: "service-cell-link", attrs: externalLinkAttrs(url, `env-${environment.id}-${service.id}`) }, [
        el("span", { text: shortAddress(url, environment.origin) }),
        el("span", { className: "sr-only", text: ` (${name}, ${environment.label}, ${stateInfo.label})` }),
      ]),
    ]),
    ...(showStateWord ? [el("span", { className: `service-state-word is-${service.state}`, text: stateInfo.label })] : []),
  ]);
}

function environmentRow(environment, names) {
  const originUrl = safeUrl(environment.origin);
  const origin = !environment.origin ? [] : [
    originUrl
      ? el("a", { className: "environment-origin", attrs: externalLinkAttrs(originUrl, `origin-${environment.id}`) }, [
          el("span", { text: environment.origin }),
          el("span", { className: "sr-only", text: ` (${environment.label}, website)` }),
        ])
      : el("span", { className: "environment-origin", text: environment.origin }),
  ];
  const head = el("th", { className: "environment-row-head", attrs: { scope: "row" } }, [
    el("span", { className: "environment-name", text: environment.label }),
    el("span", { className: `environment-state is-${environment.state}`, text: ENV_STATES[environment.state] ?? environment.state }),
    ...origin,
  ]);
  const cells = environment.state === "unconfigured"
    ? [el("td", { className: "environment-unconfigured", text: environment.reason ?? "Not configured", attrs: { colspan: String(COLUMNS.length) } })]
    : COLUMNS.map((column, index) => serviceCell(environment.services[index], column, environment, names));
  return el("tr", { attrs: { "data-environment": environment.id, "data-state": environment.state } }, [head, ...cells]);
}

function environmentsSection(environments, names) {
  const headingId = "services-environments-heading";
  return el("section", { className: "services-section", attrs: { "aria-labelledby": headingId } }, [
    el("h3", { className: "services-section-heading", text: "Environments", attrs: { id: headingId } }),
    el("table", { className: "environment-table" }, [
      el("caption", { className: "sr-only", text: "Environments and core services" }),
      el("thead", {}, [
        el("tr", {}, [
          el("th", { text: "Environment", attrs: { scope: "col" } }),
          ...COLUMNS.map((column) => el("th", { text: column.label, attrs: { scope: "col" } })),
        ]),
      ]),
      el("tbody", {}, environments.map((environment) => environmentRow(environment, names))),
    ]),
  ]);
}

function toolsSection(tools, names) {
  const headingId = "services-tools-heading";
  return el("section", { className: "services-section", attrs: { "aria-labelledby": headingId } }, [
    el("h3", { className: "services-section-heading", text: "Local tools", attrs: { id: headingId } }),
    el("ul", { className: "service-tools" }, tools.map((tool) => {
      const url = safeUrl(tool.url);
      const name = serviceName(tool.label, names);
      const stateInfo = SERVICE_STATES[tool.state] ?? SERVICE_STATES.none;
      const meta = [
        ...(url ? [el("span", { className: "service-tool-address", text: url.replace(/^https?:\/\//, "") })] : []),
        ...(tool.state !== "ok" ? [el("span", { className: `service-state-word is-${tool.state}`, text: stateInfo.label })] : []),
      ];
      return el("li", { className: `service-tool is-${tool.state}` }, [
        el("div", { className: "service-tool-head" }, [
          el("span", { className: `service-sign is-${tool.state}`, text: stateInfo.sign, attrs: { "aria-hidden": "true" } }),
          url
            ? el("a", { className: "service-tool-link", attrs: externalLinkAttrs(url, `tool-${tool.id}`) }, [
                el("span", { className: "service-tool-name", text: name }),
                el("span", { className: "sr-only", text: ` (${stateInfo.label})` }),
              ])
            : el("span", { className: "service-tool-name", text: name }),
        ]),
        ...(meta.length ? [el("div", { className: "service-tool-meta" }, meta)] : []),
      ]);
    })),
  ]);
}

function giteaSection(links, names) {
  const headingId = "services-gitea-heading";
  return el("section", { className: "services-section", attrs: { "aria-labelledby": headingId } }, [
    el("h3", { className: "services-section-heading", text: "Gitea", attrs: { id: headingId } }),
    el("p", { className: "services-section-note muted", text: "Pages open in Gitea and may ask for a sign-in." }),
    el("ul", { className: "service-links" }, links.map((item) => {
      const url = safeUrl(item.url);
      const name = serviceName(item.label, names);
      return el("li", {}, [
        url
          ? el("a", { className: "service-plain-link", text: name, attrs: externalLinkAttrs(url, `link-${item.id}`) })
          : el("span", { className: "service-plain-link muted", text: name }),
      ]);
    })),
  ]);
}

export function createServicesView({ qaAccounts } = {}) {
  const root = document.getElementById("view-services");
  const directory = document.getElementById("services-directory");
  const notice = document.getElementById("services-notice");
  let inFlight = false;
  let forceRefreshVersion = 0;
  let lastAttempt = 0;
  let lastSuccess = null;
  let silentHistory = null;
  const names = fetch(new URL("../../locales/en.json", import.meta.url), { signal: AbortSignal.timeout(5000) }).then((response) => {
    if (!response.ok) throw new Error("Labels unavailable");
    return response.json();
  }).then((catalogue) => catalogue.services.labels).catch(() => ({}));

  async function load(force = false) {
    if (force) {
      forceRefreshVersion += 1;
      qaAccounts?.clearSecrets();
      void qaAccounts?.refresh(true);
    }
    if (inFlight || (!force && (root.hidden || Date.now() - lastAttempt < 10000))) return;
    inFlight = true;
    lastAttempt = Date.now();
    const startedAtForceVersion = forceRefreshVersion;
    try {
      const [result, labels] = await Promise.all([fetchServices(AbortSignal.timeout(5000)), names]);
      if (startedAtForceVersion === forceRefreshVersion && !force) void qaAccounts?.refresh();
      const step = nextSilentHistory(silentHistory, result);
      silentHistory = step.history;
      const overview = serviceOverview({ ...result, previous: step.previous });
      const sections = [
        ...(overview.attention.length ? [attentionSection(overview.attention, labels)] : []),
        environmentsSection(overview.environments, labels),
        ...(overview.tools.length ? [toolsSection(overview.tools, labels)] : []),
        ...(overview.links.length ? [giteaSection(overview.links, labels)] : []),
      ];
      keepScroll(directory, () => directory.replaceChildren(...sections));
      lastSuccess = new Date(result.checked_at).toLocaleString();
      notice.textContent = `Last checked: ${lastSuccess}. HTTP reachability; unconfigured environments are not outages.`;
    } catch {
      notice.textContent = `Service checks unavailable. ${lastSuccess ? `Showing the last result from ${lastSuccess}.` : "No successful check yet."}`;
    } finally {
      inFlight = false;
    }
  }

  document.getElementById("services-refresh").addEventListener("click", () => load(true));
  return { render: () => { void load(); } };
}
