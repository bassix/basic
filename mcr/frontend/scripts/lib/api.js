import { apiPath } from "./api-path.js";

// Calls of the log reader (R-51-17) and the workbench (R-54-01). The snapshot itself is polled by data-store.js; these
// endpoints are fetched on demand, never with a path or command from the page. Writes carry X-MCR-Request; the
// browser adds the exact Origin itself.
async function getJson(url, options = {}) {
  const response = await fetch(apiPath(url), { cache: "no-store", ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(
    new Error(body.error ?? `API responded with ${response.status}`),
    { status: response.status, ...(Number.isFinite(body.retryAfterS) ? { retryAfterS: body.retryAfterS } : {}) },
  );
  return body;
}

export const fetchSnapshot = () => getJson("/api/snapshot", { signal: AbortSignal.timeout(8000) });

// fetchLogPage: one page of the log, newest first; filters `agent` and `issue`, `page` from 1.
export const fetchLogPage = ({ page, size, agent, issue, scope = "recent" }) => getJson(`/api/log?${new URLSearchParams({ page: String(page), ...(size == null ? {} : { size: String(size) }), agent, issue, ...(["history", "conversations"].includes(scope) ? { scope } : {}) })}`);

// fetchLogMessage: one message by its event ID (24 hex characters), redacted by the server.
export const fetchLogMessage = (id) => getJson(`/api/log/${encodeURIComponent(id)}`);

export const fetchPullDetail = (number) => {
  if (!Number.isSafeInteger(number) || number < 1 || number > 9_999_999_999) return Promise.reject(new Error("Invalid pull request number"));
  return getJson(`/api/details/pulls/${number}`, { signal: AbortSignal.timeout(8000) });
};

const post = (url, body, { signal } = {}) => getJson(url, { method: "POST", headers: { "X-MCR-Request": "1", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal });

// Workbench tasks: the list without prompts, one task with prompt and diff, start, cancel and the pull request.
export const fetchTasks = () => getJson("/api/tasks");
export const fetchTaskPage = ({ state = [], size = 20 } = {}) => {
  const params = new URLSearchParams({ size: String(size) });
  for (const value of state) params.append("state", value);
  return getJson(`/api/tasks?${params}`);
};
export const fetchRetrospective = number => getJson(`/api/details/retros/${encodeURIComponent(number)}`, { signal: AbortSignal.timeout(8000) });
export const fetchRules = () => getJson("/api/workbench/rules");
export const fetchTask = (id) => getJson(`/api/tasks/${encodeURIComponent(id)}`);
export const startTask = (task) => post("/api/tasks", task);
export const cancelTask = (id) => post(`/api/tasks/${encodeURIComponent(id)}/cancel`);
export const pullTask = (id) => post(`/api/tasks/${encodeURIComponent(id)}/pull`);

export const fetchServices = (signal) => getJson("/api/services", { signal });
export const fetchQaAccounts = (signal) => getJson("/api/qa-accounts", { signal });
export const revealQaPassword = (id, signal) => post(`/api/qa-accounts/${encodeURIComponent(id)}/reveal`, undefined, { signal });
export const checkQaAccount = (id, signal) => post(`/api/qa-accounts/${encodeURIComponent(id)}/check`, undefined, { signal });
