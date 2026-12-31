import { checkQaAccount, fetchQaAccounts, revealQaPassword } from "../lib/api.js";
import { el } from "../lib/dom.js";
import { accountTable, sharedAddressEnvironments } from "../lib/qa-account-table.js";

const ENVIRONMENTS = ["local-native", "local-docker", "dev", "stage"];
const LABELS = { "local-native": "Local", "local-docker": "Local Docker", dev: "Dev", stage: "Stage" };
const STORAGE_KEY = "mcr.qa.environment";
const COPY_FEEDBACK_MS = 2000;
const CHECK_RESULTS = {
  works: { label: "Works", sign: "✓", tone: "is-works" },
  refused: { label: "Refused", sign: "✕", tone: "is-refused" },
  locked: { label: "Locked for some minutes", sign: "!", tone: "is-locked" },
  unreachable: { label: "Not reachable", sign: "–", tone: "is-unreachable" },
};

function loadRememberedEnvironment() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return ENVIRONMENTS.includes(value) ? value : null;
  } catch {
    return null;
  }
}

function saveRememberedEnvironment(environment) {
  try {
    if (environment && ENVIRONMENTS.includes(environment)) localStorage.setItem(STORAGE_KEY, environment);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* Storage may be unavailable. */
  }
}

function safeUrl(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = new URL(raw);
    if (["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed.href;
  } catch { /* Ignore invalid or non-HTTP sign-in URLs. */ }
  return null;
}

function formatEnvironmentList(environments) {
  const names = environments.map((environment) => LABELS[environment] ?? environment);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function formatCheckClock(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

function formatCheckOutcome(result, checkedAt) {
  const info = CHECK_RESULTS[result] ?? { label: "Unknown result", sign: "?", tone: "is-notice" };
  const clock = formatCheckClock(checkedAt);
  return { sign: info.sign, tone: info.tone, text: clock ? `${info.label}, checked ${clock}` : info.label };
}

function formatCheckError(error) {
  if (error?.status === 409) return { sign: "…", tone: "is-notice", text: "A sign-in test is already running for this account." };
  if (error?.status === 429) {
    const seconds = Number.isFinite(error.retryAfterS) && error.retryAfterS > 0 ? Math.ceil(error.retryAfterS) : null;
    const text = seconds ? `Wait ${seconds} second${seconds === 1 ? "" : "s"} before testing again.` : "Wait a minute before testing again.";
    return { sign: "…", tone: "is-notice", text };
  }
  if (error?.status === 400) return { sign: "!", tone: "is-notice", text: "This account cannot be tested on the website." };
  if (error?.status === 404) return { sign: "!", tone: "is-notice", text: "This account is no longer configured." };
  return { sign: "!", tone: "is-notice", text: "Could not run the sign-in test." };
}

// Plain HTTP on a trusted LAN has no Clipboard API. Keep the temporary selection out of
// persistent state and remove it in all cases. A refused Clipboard API stays a refusal.
async function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const field = el("textarea", { className: "sr-only", attrs: { readonly: "", tabindex: "-1", "aria-label": "Temporary clipboard selection" } });
  const focused = document.activeElement;
  try {
    field.value = text;
    // HTML textarea values normalize CR/CRLF. Never report a successful copy
    // of an altered value; keep the file/schema and API payload unchanged.
    if (field.value !== text) throw Object.assign(new Error("Clipboard text changed"), { code: "CLIPBOARD_TEXT_CHANGED" });
    document.body.append(field);
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, field.value.length);
    if (!document.execCommand("copy")) throw new Error("Clipboard unavailable");
  } finally {
    field.value = "";
    field.remove();
    if (focused?.isConnected) focused.focus({ preventScroll: true });
  }
}

function copyStatus(kind, environment, who, error = null) {
  const target = `${LABELS[environment]}, ${who}`;
  if (!error) return `${target}: ${kind} copied.`;
  const suffix = kind.endsWith("password") ? " Use Show instead." : "";
  return error?.code === "CLIPBOARD_TEXT_CHANGED"
    ? `Could not copy the ${kind} for ${target}: this browser would change its line endings.${suffix}`
    : `Could not copy the ${kind} for ${target}.${suffix}`;
}

function renderCheckResult(node, outcome) {
  node.className = `qa-account-check-result${outcome ? ` ${outcome.tone}` : ""}`;
  if (!outcome) {
    node.replaceChildren();
    return;
  }
  node.replaceChildren(
    el("span", { className: "qa-account-check-sign", text: outcome.sign, attrs: { "aria-hidden": "true" } }),
    el("span", { text: outcome.text }),
  );
}

export function createQaAccountsView() {
  const section = el("section", { className: "qa-accounts panel", attrs: { "aria-labelledby": "qa-accounts-title" } });
  const heading = el("h2", { text: "QA accounts" });
  heading.id = "qa-accounts-title";
  const status = el("p", { className: "services-notice muted", text: "Loading QA accounts…", attrs: { role: "status", "aria-live": "polite" } });
  // Remove once Dev and Stage stop sharing a browser session cookie (issue #2802).
  const cookieNote = el("p", {
    className: "services-notice qa-account-cookie-note",
    text: "Dev and Stage sign each other out in one browser. Use a private window for one of them.",
  });
  const groups = el("div", { className: "qa-account-groups" });
  section.append(
    el("div", { className: "section-top" }, [el("div", {}, [heading, el("p", { text: "Passwords are revealed only when requested." })])]),
    status,
    cookieNote,
    groups,
  );
  const root = document.getElementById("view-services");
  root.append(section);

  let active = false;
  let metadataController = null;
  let generation = 0;
  const reveals = new Map();
  const revealed = new Map();
  const checks = new Map();
  const checkResults = new Map();
  const copyTimers = new Map();
  let selectedEnvironment = loadRememberedEnvironment();
  let metadataFingerprint = null;
  let metadataUnavailable = false;

  function clearCopyTimers() {
    for (const [button, timer] of copyTimers) {
      clearTimeout(timer);
      if (button.isConnected) button.textContent = "Copy";
    }
    copyTimers.clear();
  }
  function flashCopied(button) {
    clearTimeout(copyTimers.get(button));
    button.textContent = "Copied";
    const timer = setTimeout(() => {
      if (copyTimers.get(button) !== timer) return;
      copyTimers.delete(button);
      if (button.isConnected) button.textContent = "Copy";
    }, COPY_FEEDBACK_MS);
    copyTimers.set(button, timer);
  }
  function abortChecks(predicate = () => true) {
    for (const [id, request] of checks) {
      if (!predicate(request)) continue;
      request.controller.abort();
      request.button.disabled = false;
      request.button.textContent = "Test sign-in";
      request.button.removeAttribute("aria-busy");
      checks.delete(id);
    }
  }
  function hidePassword(id) {
    const record = revealed.get(id);
    if (record) {
      clearTimeout(record.timer);
      record.node.replaceChildren();
      record.show.textContent = "Show";
      record.show.setAttribute("aria-label", `Show password for ${record.context}`);
      record.show.setAttribute("aria-pressed", "false");
    }
    revealed.delete(id);
  }
  function clearMatchingSecrets(predicate, statusText) {
    const hadRevealedPassword = [...revealed.values()].some(predicate);
    const hadPendingRequest = [...reveals.values()].some(predicate);
    for (const [id, record] of revealed) if (predicate(record)) hidePassword(id);
    for (const [id, request] of reveals) if (predicate(request)) {
      request.controller.abort();
      request.show.disabled = request.copy.disabled = false;
      reveals.delete(id);
    }
    if (hadRevealedPassword || hadPendingRequest) status.textContent = statusText;
  }
  function clearEnvironment(environment) {
    clearMatchingSecrets((entry) => entry.environment === environment, `QA password requests cleared for ${LABELS[environment]}.`);
  }
  function clearMailboxes(environment) {
    clearMatchingSecrets(
      (entry) => entry.environment === environment && entry.kind === "mailbox",
      `QA mailbox password requests cleared for ${LABELS[environment]}.`,
    );
  }
  function clearSecrets() {
    generation += 1;
    const hadRequest = reveals.size > 0 || revealed.size > 0;
    for (const id of revealed.keys()) hidePassword(id);
    for (const request of reveals.values()) {
      request.controller.abort();
      request.show.disabled = request.copy.disabled = false;
    }
    reveals.clear();
    if (hadRequest) status.textContent = "QA password requests cleared.";
  }
  function clearAll() {
    active = false;
    metadataController?.abort();
    metadataController = null;
    abortChecks();
    clearCopyTimers();
    clearSecrets();
  }
  const networkDenied = (message) => ["QA accounts unavailable", "QA accounts unavailable on this network"].includes(message);
  function showNetworkUnavailable() {
    abortChecks();
    checkResults.clear();
    clearCopyTimers();
    clearSecrets();
    groups.replaceChildren();
    metadataFingerprint = null;
    metadataUnavailable = true;
    status.textContent = "QA accounts are unavailable on this network.";
  }
  function accountControl(row, kind, environment, panel, subPanel = null) {
    const account = row.account;
    const kindLabel = kind === "mailbox" ? "mailbox password" : "website password";
    const context = `${row.who} ${kind} (${row.username}, ${LABELS[environment]})`;
    const control = el("div", { className: "qa-account-row" });
    const password = el("span", { className: "qa-account-password" });
    const show = el("button", { className: "button soft", text: "Show", attrs: { type: "button", "aria-label": `Show password for ${context}`, "aria-pressed": "false" } });
    const copy = el("button", { className: "button soft", text: "Copy", attrs: { type: "button", "aria-label": `Copy password for ${context}` } });
    const canReveal = () => active && !document.hidden && !root.hidden && panel.open && (!subPanel || subPanel.open) && control.isConnected;
    async function reveal(copyOnly) {
      if (!canReveal()) return;
      const requestGeneration = generation;
      const controller = new AbortController();
      reveals.set(account.id, { controller, environment, kind, show, copy });
      show.disabled = copy.disabled = true;
      status.textContent = `Requesting password for ${context}…`;
      try {
        const result = await revealQaPassword(account.id, controller.signal);
        if (controller.signal.aborted || !canReveal() || requestGeneration !== generation) return;
        if (copyOnly) {
          try {
            await copyText(result.password);
            if (!controller.signal.aborted && canReveal() && requestGeneration === generation) {
              flashCopied(copy);
              status.textContent = copyStatus(kindLabel, environment, row.who);
            }
          } catch (error) {
            if (!controller.signal.aborted && canReveal() && requestGeneration === generation) {
              status.textContent = copyStatus(kindLabel, environment, row.who, error);
            }
          }
        } else {
          password.replaceChildren(el("code", { text: result.password }));
          const timer = setTimeout(() => {
            if (revealed.get(account.id)?.timer !== timer) return;
            hidePassword(account.id);
            status.textContent = "Displayed QA password cleared after 60 seconds.";
          }, 60000);
          revealed.set(account.id, { node: password, environment, kind, show, context, timer });
          show.textContent = "Hide";
          show.setAttribute("aria-label", `Hide password for ${context}`);
          show.setAttribute("aria-pressed", "true");
          status.textContent = `Password shown for ${context}.`;
        }
      } catch (error) {
        if (!controller.signal.aborted && active && requestGeneration === generation) {
          if (networkDenied(error.message)) showNetworkUnavailable();
          else status.textContent = error.message === "not_configured" ? "QA accounts are not configured."
            : error.message === "invalid" ? "The QA accounts file is unavailable or invalid."
              : "Could not retrieve the QA account password.";
        }
      } finally {
        if (reveals.get(account.id)?.controller === controller) {
          reveals.delete(account.id);
          show.disabled = copy.disabled = false;
        }
      }
    }
    show.addEventListener("click", () => {
      if (!canReveal()) return;
      if (revealed.has(account.id)) {
        hidePassword(account.id);
        status.textContent = `Password hidden for ${context}.`;
      } else void reveal(false);
    });
    copy.addEventListener("click", () => { if (canReveal()) void reveal(true); });
    control.append(el("div", { className: "qa-account-actions" }, [show, copy]), password);
    return control;
  }
  function signInTestControl(row, environment, panel) {
    const account = row.account;
    const wrap = el("div", { className: "qa-account-test-wrap" });
    const button = el("button", {
      className: "button soft",
      text: "Test sign-in",
      attrs: { type: "button", "aria-label": `Test sign-in for ${row.who} (${row.username}, ${LABELS[environment]})` },
    });
    const resultNode = el("span", { className: "qa-account-check-result" });
    renderCheckResult(resultNode, checkResults.get(account.id) ?? null);
    const canCheck = () => active && !document.hidden && !root.hidden && panel.open && wrap.isConnected;
    button.addEventListener("click", async () => {
      if (!canCheck() || checks.has(account.id)) return;
      const controller = new AbortController();
      checks.set(account.id, { controller, environment, button });
      button.disabled = true;
      button.textContent = "Testing…";
      button.setAttribute("aria-busy", "true");
      try {
        const response = await checkQaAccount(account.id, controller.signal);
        if (controller.signal.aborted || !wrap.isConnected) return;
        const outcome = formatCheckOutcome(response.result, response.checkedAt);
        checkResults.set(account.id, outcome);
        renderCheckResult(resultNode, outcome);
        status.textContent = `${LABELS[environment]}, ${row.who}: ${outcome.text}.`;
      } catch (error) {
        if (controller.signal.aborted || !active) return;
        if (networkDenied(error.message)) {
          showNetworkUnavailable();
          return;
        }
        if (!wrap.isConnected) return;
        const outcome = formatCheckError(error);
        checkResults.set(account.id, outcome);
        renderCheckResult(resultNode, outcome);
        status.textContent = `${LABELS[environment]}, ${row.who}: ${outcome.text}`;
      } finally {
        if (checks.get(account.id)?.controller === controller) {
          checks.delete(account.id);
          button.disabled = false;
          button.textContent = "Test sign-in";
          button.removeAttribute("aria-busy");
        }
      }
    });
    wrap.append(button, resultNode);
    return wrap;
  }
  function addressCell(row, environment, otherEnvironments, panel, subPanel = null) {
    const copyAddress = el("button", {
      className: "button soft",
      text: "Copy",
      attrs: { type: "button", "aria-label": `Copy address ${row.username} for ${row.who} (${LABELS[environment]})` },
    });
    const children = [
      el("div", { className: "qa-account-address-main" }, [
        el("span", { className: "qa-account-username", text: row.username, attrs: { title: row.username } }),
        copyAddress,
      ]),
    ];
    if (otherEnvironments.length) {
      children.push(el("small", {
        className: "qa-account-address-note muted",
        text: `Same address as ${formatEnvironmentList(otherEnvironments)}, other password`,
      }));
    }
    const cell = el("td", { className: "qa-account-address" }, children);
    copyAddress.addEventListener("click", async () => {
      const canCopy = () => active && !document.hidden && !root.hidden && panel.open && (!subPanel || subPanel.open) && cell.isConnected;
      if (!canCopy()) return;
      const requestGeneration = generation;
      copyAddress.disabled = true;
      try {
        await copyText(row.username);
        if (canCopy() && requestGeneration === generation) {
          flashCopied(copyAddress);
          status.textContent = copyStatus("address", environment, row.who);
        }
      } catch (error) {
        if (canCopy() && requestGeneration === generation) {
          status.textContent = copyStatus("address", environment, row.who, error);
        }
      } finally {
        copyAddress.disabled = false;
      }
    });
    return cell;
  }
  function websiteTable(rows, allAccounts, environment, panel) {
    return el("table", { className: "qa-account-table" }, [
      el("caption", { className: "sr-only", text: `Website accounts for ${LABELS[environment]}` }),
      el("thead", {}, [
        el("tr", {}, [
          el("th", { text: "Who", attrs: { scope: "col" } }),
          el("th", { text: "Address", attrs: { scope: "col" } }),
          el("th", { text: "Password", attrs: { scope: "col" } }),
          el("th", { text: "Sign-in test", attrs: { scope: "col" } }),
        ]),
      ]),
      el("tbody", {}, rows.map((row) => el("tr", {}, [
        el("th", { className: "qa-account-who", text: row.who, attrs: { scope: "row" } }),
        addressCell(row, environment, sharedAddressEnvironments(row.account, allAccounts), panel),
        el("td", { className: "qa-account-cell", attrs: { "data-label": "Password" } }, [accountControl(row, "website", environment, panel)]),
        el("td", { className: "qa-account-cell qa-account-test", attrs: { "data-label": "Sign-in test" } }, [signInTestControl(row, environment, panel)]),
      ]))),
    ]);
  }
  function mailboxDisclosure(rows, environment, panel) {
    const mailboxesPanel = el("details", { className: "qa-mailboxes" });
    mailboxesPanel.open = false;
    mailboxesPanel.append(
      el("summary", { className: "service-group-summary" }, [
        el("span", { className: "qa-mailboxes-heading", text: "Mailboxes, for a mail program only" }),
        el("span", { className: "qa-account-count", text: String(rows.length) }),
      ]),
      el("div", { className: "qa-mailboxes-body" }, [
        el("table", { className: "qa-account-table qa-mailbox-table" }, [
          el("caption", { className: "sr-only", text: `Mailboxes for ${LABELS[environment]}` }),
          el("thead", {}, [
            el("tr", {}, [
              el("th", { text: "Who", attrs: { scope: "col" } }),
              el("th", { text: "Address", attrs: { scope: "col" } }),
              el("th", { text: "Password", attrs: { scope: "col" } }),
            ]),
          ]),
          el("tbody", {}, rows.map((row) => el("tr", {}, [
            el("th", { className: "qa-account-who", text: row.who, attrs: { scope: "row" } }),
            addressCell(row, environment, [], panel, mailboxesPanel),
            el("td", { className: "qa-account-cell", attrs: { "data-label": "Password" } }, [accountControl(row, "mailbox", environment, panel, mailboxesPanel)]),
          ]))),
        ]),
      ]),
    );
    mailboxesPanel.addEventListener("toggle", () => {
      if (!mailboxesPanel.isConnected) return;
      if (!mailboxesPanel.open) clearMailboxes(environment);
    });
    return mailboxesPanel;
  }
  function environmentBody(rows, allAccounts, signInUrl, environment, panel) {
    const { website, mailboxes } = accountTable(rows);
    const children = [];
    if (signInUrl) {
      children.push(el("div", { className: "qa-account-panel-head" }, [
        el("span", { className: "qa-account-env-name", text: LABELS[environment] }),
        el("a", {
          className: "qa-account-signin-link",
          text: "Sign-in page",
          attrs: { href: signInUrl, target: "_blank", rel: "noopener", title: signInUrl },
        }),
      ]));
    }
    if (!website.length && !mailboxes.length) {
      children.push(el("p", { className: "services-notice muted", text: "No QA accounts configured for this environment." }));
    } else {
      if (website.length) children.push(websiteTable(website, allAccounts, environment, panel));
      else children.push(el("p", { className: "services-notice muted", text: "No website accounts configured for this environment." }));
      if (mailboxes.length) children.push(mailboxDisclosure(mailboxes, environment, panel));
    }
    return el("div", { className: "qa-account-body" }, children);
  }
  function renderAccounts(accounts, signIn) {
    const openPanel = groups.querySelector("details.qa-account-group[open]");
    if (openPanel && ENVIRONMENTS.includes(openPanel.dataset.qaEnvironment)) {
      selectedEnvironment = openPanel.dataset.qaEnvironment;
    }
    const fingerprint = JSON.stringify({ accounts, signIn });
    const available = accounts.length ? `${accounts.length} QA account${accounts.length === 1 ? "" : "s"} available.` : "No QA accounts are configured.";
    if (fingerprint === metadataFingerprint) {
      if (metadataUnavailable) status.textContent = available;
      metadataUnavailable = false;
      return;
    }
    metadataFingerprint = fingerprint;
    metadataUnavailable = false;
    const currentIds = new Set(accounts.map(({ id }) => id));
    for (const id of checkResults.keys()) if (!currentIds.has(id)) checkResults.delete(id);
    abortChecks();
    clearCopyTimers();
    clearSecrets();
    groups.replaceChildren(...ENVIRONMENTS.map((environment) => {
      const rows = accounts.filter((account) => account.environment === environment);
      const countText = `${rows.length} account${rows.length === 1 ? "" : "s"}`;
      const panel = el("details", {
        className: `service-group qa-account-group${rows.length ? "" : " is-empty"}`,
        attrs: { name: "qa-accounts" },
      });
      panel.dataset.qaEnvironment = environment;
      panel.open = environment === selectedEnvironment;
      panel.append(
        el("summary", { className: "service-group-summary" }, [
          el("h3", { className: "services-heading", text: LABELS[environment] }),
          el("span", { className: "qa-account-count", text: countText }),
        ]),
        environmentBody(rows, accounts, signIn[environment] ?? null, environment, panel),
      );
      panel.addEventListener("toggle", () => {
        if (!panel.isConnected) return;
        if (panel.open) {
          selectedEnvironment = environment;
          saveRememberedEnvironment(environment);
        } else {
          if (selectedEnvironment === environment) {
            selectedEnvironment = null;
            saveRememberedEnvironment(null);
          }
          clearEnvironment(environment);
        }
      });
      return panel;
    }));
    status.textContent = available;
  }
  async function refresh(force = false) {
    if (!active || document.hidden) return;
    if (metadataController && !force) return;
    metadataController?.abort();
    const controller = new AbortController();
    metadataController = controller;
    const requestGeneration = generation;
    try {
      const result = await fetchQaAccounts(controller.signal);
      const rawAccounts = Array.isArray(result?.accounts) ? result.accounts : [];
      const accounts = rawAccounts.map(({ id, environment, label, username, role }) => ({ id, environment, label, username, role }));
      const signIn = {};
      if (result?.signIn && typeof result.signIn === "object") {
        for (const environment of ENVIRONMENTS) {
          const url = safeUrl(result.signIn[environment]);
          if (url) signIn[environment] = url;
        }
      }
      if (active && !document.hidden && !root.hidden && metadataController === controller && requestGeneration === generation) {
        renderAccounts(accounts, signIn);
      }
    } catch (error) {
      if (!controller.signal.aborted && active && metadataController === controller && requestGeneration === generation) {
        abortChecks();
        clearCopyTimers();
        clearSecrets();
        groups.replaceChildren();
        metadataFingerprint = null;
        metadataUnavailable = true;
        status.textContent = error.message === "not_configured" ? "QA accounts are not configured."
          : error.message === "invalid" ? "The QA accounts file is unavailable or invalid."
            : networkDenied(error.message) ? "QA accounts are unavailable on this network."
              : "QA account metadata is unavailable.";
      }
    } finally {
      if (metadataController === controller) metadataController = null;
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearAll();
    else if (!root.hidden) { active = true; void refresh(); }
  });
  return {
    setActive(value) { if (value) { active = true; void refresh(); } else clearAll(); },
    clearSecrets,
    refresh,
  };
}
