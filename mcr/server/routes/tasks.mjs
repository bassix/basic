// Task routes of the workbench (R-54-01, R-54-06, R-54-07). Transport, host and Origin check stay in http.mjs; this
// module validates the body and maps the runner's answers to responses.
import { AGENTS, DEFAULT_AGENT, workbenchRules } from "../workbench/agents.mjs";
import { TASK_LIMITS, TaskError } from "../workbench/tasks.mjs";

export const MAX_BODY_BYTES = 32 * 1024;
const FIELDS = new Set(["issue", "title", "prompt", "agent"]);
const TASK_PATH = /^\/api\/tasks\/([a-z0-9]{8})$/;
const CANCEL_PATH = /^\/api\/tasks\/([a-z0-9]{8})\/cancel$/;
const PULL_PATH = /^\/api\/tasks\/([a-z0-9]{8})\/pull$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

// validateTask returns { task } or { error }: known fields only, an issue number, a title and a prompt of bounded
// length without control characters, a known agent (Ollama by default).
export function validateTask(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "JSON object expected" };
  const unknown = Object.keys(body).filter((key) => !FIELDS.has(key));
  if (unknown.length) return { error: `Unknown fields: ${unknown.join(", ").slice(0, 100)}` };
  const { issue, title, prompt, agent = DEFAULT_AGENT } = body;
  if (!Number.isInteger(issue) || issue < 1 || issue > 999999) return { error: "issue must be an issue number" };
  if (typeof title !== "string" || title.trim().length < 1 || title.length > 120 || CONTROL.test(title) || title.includes("\n")) return { error: "title must have 1 to 120 characters on one line" };
  if (typeof prompt !== "string" || prompt.trim().length < 1 || prompt.length > 16000 || CONTROL.test(prompt)) return { error: "prompt must have 1 to 16000 characters" };
  if (typeof agent !== "string" || !Object.hasOwn(AGENTS, agent)) return { error: `agent must be one of ${Object.keys(AGENTS).join(", ")}` };
  return { task: { issue, title: title.trim(), prompt, agent } };
}

export const isTaskPath = (path) => path === "/api/tasks" || path === "/api/workbench/rules" || TASK_PATH.test(path) || CANCEL_PATH.test(path) || PULL_PATH.test(path);

// createTaskRoutes: `handle(method, path, readBody)` returns { status, body } for a task path, otherwise null.
// readBody() resolves to the parsed JSON or rejects with a status (400, 413). When disabled, every task path answers 404.
export function createTaskRoutes({ runner, enabled = true } = {}) {
  if (!enabled) {
    return {
      enabled: false,
      isTaskPath,
      async handle() {
        return { status: 404, body: { error: "Unknown endpoint" } };
      },
    };
  }
  async function guard(work) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof TaskError) return { status: error.status, body: { error: error.message } };
      if (Number.isInteger(error?.status)) return { status: error.status, body: { error: error.message } };
      return { status: 500, body: { error: "Task could not be started" } };
    }
  }
  return {
    enabled: true,
    isTaskPath,
    async handle(method, path, readBody, params = new URLSearchParams()) {
      if (path === "/api/workbench/rules") return method === "GET" ? { status: 200, body: workbenchRules(TASK_LIMITS) } : { status: 405, body: { error: "GET only" } };
      if (path === "/api/tasks" && method === "GET") {
        if (![...params.keys()].length) return { status: 200, body: { tasks: runner.list() } };
        try { return { status: 200, body: runner.page(params) }; }
        catch (error) {
          if (error?.code === "QUERY_PARAMETER") return { status: 400, body: { error: "Invalid query parameters" } };
          throw error;
        }
      }
      if (path === "/api/tasks" && method === "POST")
        return guard(async () => {
          const { task, error } = validateTask(await readBody());
          if (error) return { status: 400, body: { error } };
          return { status: 201, body: { task: await runner.start(task) } };
        });
      const pull = PULL_PATH.exec(path);
      if (pull && method === "POST") return guard(async () => ({ status: 201, body: { task: await runner.pull(pull[1]) } }));
      const cancel = CANCEL_PATH.exec(path);
      if (cancel && method === "POST") return guard(async () => ({ status: 202, body: { task: runner.cancel(cancel[1]) } }));
      const detail = TASK_PATH.exec(path);
      if (detail && method === "GET") {
        const task = runner.get(detail[1]);
        return task ? { status: 200, body: { task } } : { status: 404, body: { error: "Task unknown" } };
      }
      return { status: 405, body: { error: "Method not allowed" } };
    },
  };
}
