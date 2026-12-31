// Link only recorded relationships. Missing/ambiguous evidence stays visible as a separate entry.
const request = (e) => ["prompt", "subagent-prompt"].includes(e.event);
const known = (value) => typeof value === "string" && value !== "" && value !== "unknown" && value !== "null" ? value : null;
const turnKey = (e, party) => known(e.session) && Number.isInteger(e.turn) && JSON.stringify([e.session, e.turn, party]);
function index(entries, keyOf) {
  const keys = new Map();
  for (const entry of entries) {
    const key = keyOf(entry);
    if (key) keys.set(key, keys.has(key) ? null : entry);
  }
  return keys;
}

export function conversationOrder(newestFirst) {
  const requests = newestFirst.filter(request);
  const primary = requests.filter((e) => e.event === "prompt");
  const files = index(requests, (e) => e.file?.split("/").pop());
  const sessions = index(primary, (e) => known(e.session));
  const turns = index(primary, (e) => turnKey(e, e.recipient));
  const childThreads = index(requests.filter((e) => e.event === "subagent-prompt"), (e) => known(e.child_thread));
  const nodes = newestFirst.map((event) => ({ event, children: [], parent: null, relation: null }));
  const byId = new Map(nodes.map((n) => [n.event.id, n]));

  for (const node of nodes) {
    const e = node.event;
    let parent;
    if (e.answers) {
      parent = files.get(e.answers);
      node.relation = "Reply";
    } else if (request(e) && e.parent_request) {
      parent = files.get(e.parent_request);
      node.relation = "Delegated task";
    } else if (e.parent_session) {
      parent = sessions.get(e.parent_session);
      node.relation = "Delegated task";
    } else if (e.event === "subagent-prompt") {
      parent = turns.get(turnKey(e, e.sender));
      node.relation = "Delegation";
    } else if (e.event === "prompt") {
      parent = childThreads.get(e.thread ?? e.session);
      if (parent) node.relation = "Child session";
    }
    node.parent = byId.get(parent?.id) ?? null;
  }

  // Check all candidates before attaching children. A cyclic component has no verifiable root.
  const resolved = new Set();
  for (const node of nodes) {
    const path = new Set();
    let next = node;
    while (next && !resolved.has(next) && !path.has(next)) { path.add(next); next = next.parent; }
    if (path.has(next)) {
      let member = next;
      do { const parent = member.parent; member.parent = null; member = parent; } while (member !== next);
    }
    for (const entry of path) resolved.add(entry);
  }
  for (const node of nodes) node.parent?.children.push(node);
  const ordered = [];
  const roots = new Set();
  // Place the conversation with the most recent event first.
  const rootOf = new Map();
  for (const node of nodes) {
    let root = node;
    const path = [];
    while (root.parent && !rootOf.has(root)) { path.push(root); root = root.parent; }
    root = rootOf.get(root) ?? root;
    for (const entry of path) rootOf.set(entry, root);
    roots.add(root);
  }
  const stack = [...roots].reverse().map((node) => [node, 0]);
  while (stack.length) {
    const [node, depth] = stack.pop();
    ordered.push({ ...node.event, conversation: { depth, parent_id: node.parent?.event.id ?? null,
      relation: node.parent ? node.relation : node.relation ? "Parent unavailable" : null } });
    for (const child of node.children) stack.push([child, depth + 1]);
  }
  return ordered;
}
