// Start and routing of the MCR page: loads the repository's own content blocks, wires the views to the shared data
// store (R-51-11) and switches between the cockpit and the workbench area by hash. Rendering lives in views/.
import { initializeTheme } from "./theme.js";
import { initializeCockpit } from "./cockpit.js";
import { initializeWorkbench } from "./workbench.js";
import { createDataStore } from "./data-store.js";
import { createActivityView } from "./views/activity.js";
import { createDashboard } from "./views/dashboard.js";
import { createEvidenceView } from "./views/evidence.js";
import { renderClassifications, renderFreshness } from "./views/freshness.js";
import { createGuardrailsView } from "./views/guardrails.js";
import { createLearningView } from "./views/learning.js";
import { createMessageDialog } from "./views/log-message.js";
import { createMachineView } from "./views/machine.js";
import { createEntryView } from "./views/entry.js";
import { createReleasesView } from "./views/releases.js";
import { createBacklogView } from "./views/backlog.js";
import { createPullDetail } from "./views/pulls.js";
import { createQaAccountsView } from "./views/qa-accounts.js";
import { DEFAULT_ROUTE, resolveRoute } from "./lib/route.js";
import { createTokensView } from "./views/tokens.js";
import { createServicesView } from "./views/services.js";
import { createWorkbench } from "./views/workbench.js";


// Explicit build-time block inventory: route → [area, title, subtitle]. Never construct template URLs from logs or
// user input.
const routes = {
  dashboard: ["cockpit", "The project at a glance.", "Key figures and trends from Gitea and ai-log."],
  releases: ["cockpit", "Releases and roadmap.", "Gitea milestones with progress per release; the active release lists what is still open."],
  backlog: ["cockpit", "The backlog of basic.", "Issues, milestones and their links from Gitea."],
  focus: ["cockpit", "Focus.", "What is being worked on right now: open work, blockers and signals."],
  activity: ["cockpit", "Every step counts.", "Agents, tools and gates on one timeline."],
  evidence: ["cockpit", "Results with provenance.", "From the visible status to the original evidence."],
  tokens: ["cockpit", "Tokens & costs.", "Tokens per agent and day, the estimated cost and the issues that use the most."],
  machine: ["cockpit", "The machine behind it.", "Look at host, model and data quality separately."],
  services: ["cockpit", "Every environment, one directory.", "Service links and reachability for local, dev, stage and production."],
  guardrails: ["workbench", "Clear guardrails.", "Permissions, budgets and human approvals: the rules come first."],
  workbench: ["workbench", "Delegate tasks with intent.", "One open issue, one agent, one worktree; Ollama runs locally by default."],
  tasks: ["workbench", "Tasks & revisions.", "Every start and every revision keeps its own worktree and prompt."],
  learning: ["workbench", "Learn from results.", "Retrospectives and lessons from the working copy and the plan; they feed back into the plan."],
};
const DIALOGS = [["cockpit-dialog", "dialog"]];

async function loadBlock(name, area) {
  const response = await fetch(`blocks/${name}.html`);
  if (!response.ok) throw new Error(`Content block ${name} is missing (${response.status}).`);
  // Only repository-authored static markup enters this sink. Runtime data uses textContent.
  const template = document.createElement("template");
  template.innerHTML = await response.text();
  document.getElementById(`${area}-area`).append(template.content);
}

// createViews builds every live view once; `render` draws them all from one snapshot state.
function createViews(cockpit, navigate, qaAccounts) {
  let activeView = DEFAULT_ROUTE;
  const openDetail = (title, nodes, options) => cockpit.openDetail(title, nodes, options);
  const updateDetail = (id, title, nodes, options) => cockpit.updateDetail(id, title, nodes, options);
  const pullDetail = createPullDetail({ openDetail, updateDetail });
  const openMessage = createMessageDialog({ openDetail, updateDetail: (id, title, nodes, options) => cockpit.updateDetail(id, title, nodes, options) });
  const openPull = (number) => pullDetail.openNumber(number, { fresh: true });
  const views = {
    services: createServicesView({ qaAccounts }),
    activity: createActivityView({ openMessage }),
    dashboard: createDashboard(),
    tokens: createTokensView(),
    evidence: createEvidenceView({ openPull }),
    backlog: createBacklogView(),
    releases: createReleasesView(),
    machine: createMachineView(),
    learning: createLearningView({ openDetail, updateDetail }),
    guardrails: createGuardrailsView(),
    workbench: createWorkbench({ navigate }),
    focus: createEntryView({ onSelect: (target) => target.kind === "log" ? openMessage(target.id) : pullDetail.openNumber(target.number, { fresh: true }) }),
  };
  return {
    services: views.services,
    qaAccounts,
    dashboard: views.dashboard,
    workbench: views.workbench,
    setActive(name) {
      activeView = name;
      for (const key of ["focus", "releases", "evidence", "backlog", "machine", "learning", "guardrails", "tokens"]) views[key].show(key === name && document.visibilityState !== "hidden");
      views.workbench.show(document.visibilityState === "hidden" ? null : name);
    },
    render(state) {
      renderFreshness(state);
      if (activeView === "focus") return views.focus.render(state);
      pullDetail.update(state);
      if (activeView === "releases") views.releases.render(state);
      else if (["machine", "guardrails", "learning"].includes(activeView)) views[activeView].render(state);
      else if (activeView === "tasks") views.workbench.render(state);
      else views[activeView]?.render(state);
    },
    // Data age keeps advancing without a new fetch; it is computed from last_success_at.
    tick(state) {
      renderFreshness(state);
      if (activeView === "machine") views.machine.tick(state);
    },
  };
}

function markNavigation(name) {
  document.querySelectorAll("[data-view]").forEach((button) => {
    const active = button.dataset.view === name;
    button.classList.toggle("active", active);
    if (active) {
      button.setAttribute("aria-current", "page");
      document.getElementById("crumb").textContent = button.textContent.trim();
    } else button.removeAttribute("aria-current");
  });
}

async function start() {
  initializeTheme();
  await Promise.all([...Object.entries(routes).map(([name, [area]]) => loadBlock(name, area)), ...DIALOGS.map(([name, area]) => loadBlock(name, area))]);
  const routeOf = (requested) => resolveRoute(requested, routes);
  function navigate(name) {
    name = routeOf(name);
    if (location.hash !== `#${name}`) location.hash = name;
    showRoute();
  }
  const controllers = { cockpit: initializeCockpit(navigate), workbench: initializeWorkbench(navigate) };
  renderClassifications();
  const qaAccounts = createQaAccountsView();
  const views = createViews(controllers.cockpit, navigate, qaAccounts);
  const fullStore = createDataStore();
  const entryStore = createDataStore({ endpoint: "/api/summary" });
  let store = null;
  for (const source of [fullStore, entryStore]) source.subscribe((state) => { if (source === store) views.render(state); });
  document.getElementById("refresh-data").addEventListener("click", () => {
    qaAccounts.clearSecrets();
    if (routeOf(location.hash.slice(1)) === "services") void qaAccounts.refresh(true);
    store.manualRefresh();
  });
  setInterval(() => { if (store) views.tick(store.state); }, 5000);

  let routed = false;
  let previousRoute = null;
  const sourceDisclosure = new Map();
  function showRoute() {
    const name = routeOf(location.hash.slice(1));
    const sourceDetails = document.getElementById("source-details");
    if (previousRoute !== name) {
      if (previousRoute) sourceDisclosure.set(previousRoute, sourceDetails.open);
      sourceDetails.open = sourceDisclosure.get(name) ?? name !== "focus";
      previousRoute = name;
    }
    const nextStore = ["focus", "backlog"].includes(name) ? entryStore : fullStore;
    const changedStore = store !== nextStore;
    if (changedStore) store?.stop();
    store = nextStore;
    views.setActive(name);
    if (routed && !changedStore) store.onRoute();
    routed = true;
    qaAccounts.setActive(name === "services");
    const [area, title, subtitle] = routes[name];
    for (const key of Object.keys(controllers)) document.getElementById(`${key}-area`).hidden = key !== area;
    controllers[area].show(name);
    document.getElementById("page-title").textContent = title;
    document.getElementById("page-subtitle").textContent = subtitle;
    markNavigation(name);
    document.getElementById("main").classList.toggle("entry-layout", name === "focus");
    document.title = `${title} · MCR`;
    views.render(store.state);
    if (name === "services") views.services.render();
    if (changedStore) void store.start();
  }
  document.addEventListener("click", (event) => {
    if (event.target.closest('a.skip[href="#main"]')) {
      event.preventDefault();
      document.getElementById("main").focus();
      return;
    }
    const button = event.target.closest("[data-view], [data-go]");
    if (button) navigate(button.dataset.view || button.dataset.go);
  });
  window.addEventListener("hashchange", showRoute);
  document.addEventListener("visibilitychange", () => views.setActive(routeOf(location.hash.slice(1))));
  showRoute();
}

start().catch((error) => {
  const message = document.getElementById("load-error");
  message.hidden = false;
  message.textContent = `MCR could not start completely: ${error.message} Please open it through the MCR service (node mcr/server/main.mjs).`;
  console.error(error);
});
