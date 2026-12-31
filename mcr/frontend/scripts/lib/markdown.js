// Markdown to DOM for log messages (issue #46). Two steps: `parseMarkdown` builds a small tree without any DOM (testable
// in Node), `renderMarkdown` turns it into elements with createElement and textContent only. No HTML of the message
// is ever interpreted: `<script>` stays text. Links become links only with https; everything else stays text.
// Supported: headings, paragraphs, fenced code, block quotes, lists (nested, task items), tables, rules, and inline
// code, strong, emphasis, strikethrough, links.

const MAX_DEPTH = 8;

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

const indentOf = (line) => line.match(/^ */)[0].length;
const splitRow = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll("\\|", "|"));

// parseInline turns one line of text into inline nodes. Order: code spans first (their content is literal), then
// links, then strong, strikethrough and emphasis.
export function parseInline(text, depth = 0) {
  const nodes = [];
  let rest = String(text);
  const push = (node) => {
    const last = nodes.at(-1);
    if (node.type === "text" && last?.type === "text") last.value += node.value;
    else nodes.push(node);
  };
  const patterns = [
    [/^`([^`]+)`/, (m) => ({ type: "code", value: m[1] })],
    [/^\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/, (m) => ({ type: "link", href: safeHref(m[2]), url: m[2], children: parseInline(m[1], depth + 1) })],
    [/^<(https:\/\/[^>\s]+)>/, (m) => ({ type: "link", href: safeHref(m[1]), url: m[1], children: [{ type: "text", value: m[1] }] })],
    [/^(\*\*|__)(?=\S)([\s\S]*?\S)\1/, (m) => ({ type: "strong", children: parseInline(m[2], depth + 1) })],
    [/^~~(?=\S)([\s\S]*?\S)~~/, (m) => ({ type: "del", children: parseInline(m[1], depth + 1) })],
    [/^(\*|_)(?=\S)([\s\S]*?\S)\1(?![\w*])/, (m) => ({ type: "em", children: parseInline(m[2], depth + 1) })],
  ];
  while (rest.length > 0) {
    let matched = false;
    if (depth < MAX_DEPTH && /^[`[<*_~]/.test(rest)) {
      for (const [pattern, make] of patterns) {
        const match = pattern.exec(rest);
        if (match) {
          push(make(match));
          rest = rest.slice(match[0].length);
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;
    if (rest.startsWith("\\") && /^\\[\\`*_{}[\]()#+\-.!|~<>]/.test(rest)) {
      push({ type: "text", value: rest[1] });
      rest = rest.slice(2);
      continue;
    }
    const next = rest.slice(1).search(/[`[<*_~\\]/);
    const end = next < 0 ? rest.length : next + 1;
    push({ type: "text", value: rest.slice(0, end) });
    rest = rest.slice(end);
  }
  return nodes;
}

// safeHref accepts only absolute https links; anything else (javascript:, data:, relative paths) is null.
export function safeHref(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

// parseMarkdown returns a list of block nodes.
export function parseMarkdown(source, depth = 0) {
  const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length === 0) return;
    const children = [];
    paragraph.forEach((line, index) => {
      // Two trailing spaces or a backslash end a line hard; otherwise lines join with a space.
      const hard = /( {2,}|\\)$/.test(line);
      children.push(...parseInline(line.replace(/( {2,}|\\)$/, "").trim(), depth));
      if (index < paragraph.length - 1) children.push(hard ? { type: "br" } : { type: "text", value: " " });
    });
    // Adjacent text nodes of joined lines become one.
    const merged = children.reduce((list, node) => {
      const last = list.at(-1);
      if (node.type === "text" && last?.type === "text") last.value += node.value;
      else list.push(node.type === "text" ? { ...node } : node);
      return list;
    }, []);
    blocks.push({ type: "paragraph", children: merged });
    paragraph = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      flush();
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const marker = fence[1];
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith(marker[0].repeat(marker.length))) body.push(lines[i++]);
      i++;
      blocks.push({ type: "code", lang: fence[2] || null, text: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "heading", level: heading[1].length, children: parseInline(heading[2], depth) });
      i++;
      continue;
    }
    if (RULE.test(line) && paragraph.length === 0) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }
    if (QUOTE.test(line) && depth < MAX_DEPTH) {
      flush();
      const body = [];
      while (i < lines.length && lines[i].trim() !== "" && (QUOTE.test(lines[i]) || body.length > 0)) body.push(lines[i++].replace(QUOTE, ""));
      blocks.push({ type: "quote", children: parseMarkdown(body.join("\n"), depth + 1) });
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      flush();
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((cell) => (cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : null));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") rows.push(splitRow(lines[i++]));
      blocks.push({ type: "table", align, head: head.map((cell) => parseInline(cell, depth)), rows: rows.map((cells) => head.map((_, index) => parseInline(cells[index] ?? "", depth))) });
      continue;
    }
    const item = ITEM.exec(line);
    if (item && depth < MAX_DEPTH) {
      flush();
      const ordered = /\d/.test(item[2]);
      const list = { type: "list", ordered, start: ordered ? Number.parseInt(item[2], 10) : null, items: [] };
      while (i < lines.length) {
        const current = ITEM.exec(lines[i]);
        if (!current || /\d/.test(current[2]) !== ordered || indentOf(lines[i]) > item[1].length + 1) break;
        const contentIndent = current[1].length + current[2].length + 1;
        const body = [current[3]];
        i++;
        // Continuation: indented lines (nested lists, code) and lines of the same paragraph until an empty line.
        while (i < lines.length) {
          const next = lines[i];
          if (next.trim() === "") {
            if (i + 1 < lines.length && indentOf(lines[i + 1]) >= contentIndent && lines[i + 1].trim() !== "") {
              body.push("");
              i++;
              continue;
            }
            break;
          }
          if (indentOf(next) >= Math.min(contentIndent, 2)) body.push(next.slice(Math.min(indentOf(next), contentIndent)));
          else if (!ITEM.exec(next) && !HEADING.test(next) && !FENCE.test(next)) body.push(next.trim());
          else break;
          i++;
        }
        let checked = null;
        const task = /^\[([ xX])\]\s+/.exec(body[0]);
        if (task) {
          checked = task[1] !== " ";
          body[0] = body[0].slice(task[0].length);
        }
        list.items.push({ checked, children: parseMarkdown(body.join("\n"), depth + 1) });
      }
      blocks.push(list);
      continue;
    }
    paragraph.push(line);
    i++;
  }
  flush();
  return blocks;
}

function renderInline(nodes, doc) {
  return nodes.map((node) => {
    if (node.type === "text") return doc.createTextNode(node.value);
    if (node.type === "br") return doc.createElement("br");
    if (node.type === "code") {
      const code = doc.createElement("code");
      code.textContent = node.value;
      return code;
    }
    if (node.type === "link") {
      if (!node.href) {
        // A link that is not https stays readable as text with its target, but is not clickable.
        const span = doc.createElement("span");
        span.append(...renderInline(node.children, doc), doc.createTextNode(` (${node.url})`));
        return span;
      }
      const link = doc.createElement("a");
      link.href = node.href;
      link.target = "_blank";
      link.rel = "noreferrer noopener";
      link.append(...renderInline(node.children, doc));
      return link;
    }
    const tag = { strong: "strong", em: "em", del: "del" }[node.type] ?? "span";
    const element = doc.createElement(tag);
    element.append(...renderInline(node.children ?? [], doc));
    return element;
  });
}

// renderMarkdown builds DOM nodes from the tree; `doc` is injectable for tests.
export function renderMarkdown(blocks, doc = globalThis.document) {
  return blocks.map((block) => {
    if (block.type === "heading") {
      // Message headings start at h3 so they rank below the dialog title.
      const heading = doc.createElement(`h${Math.min(6, block.level + 2)}`);
      heading.append(...renderInline(block.children, doc));
      return heading;
    }
    if (block.type === "code") {
      const pre = doc.createElement("pre");
      const code = doc.createElement("code");
      code.textContent = block.text;
      if (block.lang) code.dataset.lang = block.lang;
      pre.append(code);
      return pre;
    }
    if (block.type === "quote") {
      const quote = doc.createElement("blockquote");
      quote.append(...renderMarkdown(block.children, doc));
      return quote;
    }
    if (block.type === "hr") return doc.createElement("hr");
    if (block.type === "list") {
      const list = doc.createElement(block.ordered ? "ol" : "ul");
      if (block.ordered && block.start !== 1) list.start = block.start;
      for (const item of block.items) {
        const li = doc.createElement("li");
        if (item.checked !== null) {
          li.className = "task";
          const box = doc.createElement("span");
          box.className = `task-box${item.checked ? " done" : ""}`;
          box.textContent = item.checked ? "☑" : "☐";
          box.setAttribute("aria-label", item.checked ? "done" : "open");
          li.append(box);
        }
        // A single paragraph item renders without a paragraph element (tight list).
        const content = item.children.length === 1 && item.children[0].type === "paragraph" ? renderInline(item.children[0].children, doc) : renderMarkdown(item.children, doc);
        li.append(...content);
        list.append(li);
      }
      return list;
    }
    if (block.type === "table") {
      const wrap = doc.createElement("div");
      wrap.className = "md-table";
      const table = doc.createElement("table");
      const head = doc.createElement("tr");
      block.head.forEach((cell, index) => {
        const th = doc.createElement("th");
        if (block.align[index]) th.className = `align-${block.align[index]}`;
        th.append(...renderInline(cell, doc));
        head.append(th);
      });
      table.append(head);
      for (const cells of block.rows) {
        const tr = doc.createElement("tr");
        cells.forEach((cell, index) => {
          const td = doc.createElement("td");
          if (block.align[index]) td.className = `align-${block.align[index]}`;
          td.append(...renderInline(cell, doc));
          tr.append(td);
        });
        table.append(tr);
      }
      wrap.append(table);
      return wrap;
    }
    const p = doc.createElement("p");
    p.append(...renderInline(block.children ?? [], doc));
    return p;
  });
}
