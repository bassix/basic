import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createQaAccountsRoute } from "../qa-accounts.mjs";
import { ensureRoleAccounts, findEntry, OUTCOMES, registerMailAccount, registerPersonaMailAccounts } from "../qa-registry.mjs";
import { explainProblems, hostOperation, mailboxPasswords, pendingRotation, operatePersonaMailAccounts } from "../../tools/ensure-role-accounts.mjs";

const cli = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "tools", "ensure-role-accounts.mjs");
const PROFILE = { admin: "ROLE_ADMIN", editorial: "ROLE_EDITORIAL", contact: "ROLE_CONTACT" };
const UNKNOWN = "The application gave no reason that this tool knows; an unknown one is not printed, because it could contain a password.";
const NOTHING_TO_ROTATE = "There is no account with a registry entry to rotate; create it first, without --rotate.";
const passwords = Object.fromEntries(Object.keys(PROFILE).map((role) => [role, `synthetic-mail-secret-${role}`]));
const checked = () => ({ provisioned: true, protocol: { code: "READINESS_OK", assertions:
  Object.keys(PROFILE).flatMap((role) => ["smtp_readiness", "imap_readiness"].map((check) => ({ role, check, code: "OK" }))) } });
const barrier = () => { let release; const promise = new Promise((resolve) => { release = resolve; }); return { promise, release }; };

/** A fake application: the same contract as `app:staff:ensure` (one JSON line), with generated passwords. */
function fakeApp() {
  const users = new Map();
  let counter = 0;
  const calls = [];
  const failing = new Set();
  const lost = new Set();
  const ambiguous = new Set();
  const run = async (args, stdin) => {
    calls.push({ args, stdin });
    const [username] = args;
    const repair = args.includes("--repair");
    const known = args.includes("--password-stdin") ? stdin : undefined;
    const existing = users.get(username);
    const fresh = () => `synthetic-test-password-${++counter}`;
    if (args.includes("--check-password-stdin")) {
      assert.equal(args.includes("--show-password") || args.includes("--repair") || args.includes("--rotate"), false, "the check is read-only");
      if (ambiguous.has(username)) return { status: "unexpected" };
      if (!existing) return { status: "missing" };
      return { status: stdin === existing.password ? "valid" : "invalid" };
    }
    if (args.includes("--rotate")) {
      if (!existing) return { status: "refused", reason: "There is no such account to rotate; create it with ensure (without --rotate)." };
      if (failing.has(username)) throw new Error("boom");
      assert.ok(args.includes("--new-password-stdin") && typeof stdin === "string" && stdin.length >= 8, "the caller supplies the new password");
      existing.password = stdin;
      if (lost.has(username)) throw new Error("response lost after the application committed");
      return { status: "rotated" };
    }
    if (!existing) { const password = fresh(); users.set(username, { password }); return { status: "created", password }; }
    if (known !== undefined && known === existing.password && !existing.multi) return { status: "ok" };
    if (!repair) return { status: "refused", reason: "The account exists but does not match; repeat with --repair to bring it back." };
    existing.password = fresh();
    return { status: "repaired", password: existing.password };
  };
  return { users, calls, run, failing, lost, ambiguous };
}

describe("QA registry helper", () => {
  let directory;
  let registry;
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), "qa-registry-")); registry = join(directory, ".accounts.json"); });
  afterEach(async () => { await rm(directory, { recursive: true, force: true }); });
  const read = async () => JSON.parse(await readFile(registry, "utf8"));
  const valid = async (file = registry) => (await createQaAccountsRoute({ accountsFile: file }).handle("GET", "/api/qa-accounts")).status === 200;
  const files = async () => (await readdir(directory)).sort();

  test("internal provisioning uses actual identities, private intent, ordered readiness and stable restart credentials", async () => {
    const custom = Object.entries(PROFILE).map(([role, label]) => ({ id: `custom-${role}`, environment: "dev", label,
      username: `${role}+custom@example.invalid`, role: label.toLowerCase(), password: `synthetic-app-${role}` }));
    await writeFile(registry, JSON.stringify({ version: 1, accounts: custom }), { mode: 0o600 });
    const ensured = custom.map((a, i) => ({ role: Object.keys(PROFILE)[i], id: a.id, status: "ok" }));
    const endpoint = (port) => ({ host: "127.0.0.1", address: "127.0.0.1", port, encryption: "none" });
    const config = { environment: "dev", smtp: endpoint(10226), imap: endpoint(10227),
      bounds: { smtp: endpoint(10226), imap: endpoint(10227) }, catch_all: "admin" };
    const order = [];
    const adapter = { environment: "dev", runtime: "docker:basic-dev_php", apply: async (intent) => {
      order.push("apply");
      assert.deepEqual(intent.users, custom.map((a, i) => ({ role: Object.keys(PROFILE)[i], username: a.username,
        recipient: a.username, password: passwords[Object.keys(PROFILE)[i]] })));
      assert.deepEqual(intent.policy, { capture_only: true, authentication_required: true,
        catch_all: "unmatched-only", built_in_default: "reuse" });
      assert.equal((await read()).accounts.filter((a) => a.role.startsWith("Test mail")).length, 0);
      return true;
    } };
    const probe = async (operation, effective, secrets) => {
      order.push(operation);
      assert.deepEqual(effective.personas, Object.fromEntries(custom.map((a, i) => [Object.keys(PROFILE)[i], a.username])));
      assert.ok(Object.keys(PROFILE).every((r) => secrets[r].smtp === passwords[r] && secrets[r].imap === passwords[r]));
      assert.ok(custom.every((a) => !Object.values(secrets).some((s) => s.smtp === a.password)));
      return { ...checked().protocol, code: operation === "contract" ? "CONTRACT_PROTOCOL_OK" : "READINESS_OK" };
    };
    const options = { registry, environment: "dev", runtime: adapter.runtime, ensured, passwords, config, optIn: true, adapter, probe };
    for (const override of [{ optIn: false }, { environment: "prod" }, { config: { ...config, environment: "stage" } },
      { runtime: "docker:basic-stage_php" }, { adapter: { ...adapter, environment: "stage" } }, { adapter: undefined }]) {
      await assert.rejects(operatePersonaMailAccounts({ ...options, ...override }));
    }
    assert.deepEqual(order, [], "admission precedes private preparation or any runtime call");
    const before = await readFile(registry);
    for (const override of [{ adapter: { ...adapter, apply: async () => false } },
      { adapter: { ...adapter, apply: async () => { throw new Error(passwords.admin); } } },
      ...["SMTP_AUTH_FAILED", "IMAP_AUTH_FAILED", "IMAP_LIST_FAILED", "SENT_UNAVAILABLE"].map((code) => ({ probe: async () => ({ code }) }))]) {
      await assert.rejects(operatePersonaMailAccounts({ ...options, ...override }), (error) => !error.message.includes(passwords.admin));
      assert.deepEqual(await readFile(registry), before, "failure publishes no partial mail batch");
    }
    order.length = 0;
    await operatePersonaMailAccounts(options);
    assert.deepEqual(order, ["apply", "readiness"]);
    assert.equal((await read()).accounts.length, 6, "registration follows both callbacks");
    const registered = await readFile(registry);
    const privateFiles = await files();
    options.adapter = { ...adapter, apply: async (intent) => {
      order.push("apply");
      assert.deepEqual(intent.users.map((a) => a.password), Object.values(passwords));
      return true;
    } };
    options.passwords = Object.fromEntries(Object.keys(PROFILE).map((r) => [r, "synthetic-replacement-secret"]));
    order.length = 0;
    await operatePersonaMailAccounts(options);
    assert.deepEqual(order, ["apply", "readiness"], "restart reapplies retained private intent");
    assert.deepEqual(await readFile(registry), registered);
    assert.deepEqual(await files(), privateFiles);
    order.length = 0;
    const result = await operatePersonaMailAccounts({ ...options, operation: "check" });
    assert.deepEqual(order, ["contract"], "QA check never reconfigures the server");
    assert.deepEqual(result, { code: "CONTRACT_PROTOCOL_OK" });
    assert.deepEqual(await readFile(registry), registered, "explicit contract check never publishes");
    assert.deepEqual(await files(), privateFiles);
    assert.equal(JSON.stringify(result).includes(passwords.admin), false);
  });

  test("ambiguous identities and application passwords are rejected before provisioning", async () => {
    const ensured = await ensureRoleAccounts({ registry, environment: "dev", runConsole: fakeApp().run });
    const accounts = (await read()).accounts;
    const original = await readFile(registry);
    const invalid = [
      [{ accounts: [...accounts, { ...accounts[0], id: "duplicate-admin" }] }, "successful role ensures are required"],
      [{ accounts: accounts.map((a, i) => i === 1 ? { ...a, username: accounts[0].username.toUpperCase() } : a) }, "distinct role identities are required"],
      [{ accounts: accounts.map((a, i) => i === 0 ? { ...a, role: "other" } : a) }, "successful role ensures are required"],
      [{ ensured: [...ensured, ensured[0]] }, "successful role ensures and a protocol callback are required"],
      [{ ensured: ensured.slice(1) }, "successful role ensures and a protocol callback are required"],
      [{ passwords: { ...passwords, contact: accounts[0].password } }, "independent private mailbox credentials are required"],
    ];
    for (const [variant, message] of invalid) {
      await writeFile(registry, JSON.stringify({ version: 1, accounts: variant.accounts ?? accounts }));
      const before = await readFile(registry);
      let reached = false;
      await assert.rejects(registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords,
        ...variant, provisionAndCheck: async () => { reached = true; return checked(); } }), { message });
      assert.equal(reached, false, "invalid identity must not reach provisioning");
      assert.deepEqual(await readFile(registry), before);
    }
    await writeFile(registry, original);
  });

  test("a duplicate identity introduced during provisioning prevents publication", async () => {
    const ensured = await ensureRoleAccounts({ registry, environment: "dev", runConsole: fakeApp().run });
    await assert.rejects(registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords,
      provisionAndCheck: async () => {
        const state = await read();
        state.accounts.push({ ...state.accounts[0], id: "late-duplicate-admin" });
        await writeFile(registry, JSON.stringify(state));
        return checked();
      } }), /persona mapping changed/);
    assert.equal((await read()).accounts.length, 4, "concurrent identity is preserved; no mailbox was published");
  });

  test("a malformed reread after validation returns fixed text without a credential fragment", async (t) => {
    await ensureRoleAccounts({ registry, environment: "dev", runConsole: fakeApp().run });
    const before = await readFile(registry);
    const reread = t.mock.method(fs, "readFile", async () => Buffer.from(`{\"accounts\":${passwords.admin}`));
    syncBuiltinESMExports();
    try {
      const ensured = Object.keys(PROFILE).map((role) => ({ role, id: `qa-${role}-dev`, status: "ok" }));
      await assert.rejects(registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords,
        provisionAndCheck: async () => assert.fail("invalid reread reached provisioning") }),
      (error) => error.message === "registry invalid or unavailable" && !error.message.includes(passwords.admin));
    } finally { reread.mock.restore(); syncBuiltinESMExports(); }
    assert.deepEqual(await readFile(registry), before);
  });

  test("checked personas retain custom ensured identities and independent mail secrets after role repair", async () => {
    const app = fakeApp();
    const unrelated = { id: "mail-imap-dev", environment: "dev", label: "Anonymous catch-all", username: "Default", role: "Test mail", password: "synthetic-catch-all-secret" };
    const custom = Object.entries(PROFILE).map(([role, label]) => ({ id: `custom-${role}`, environment: "dev", label,
      username: `${role}+custom@example.org`, role: label.toLowerCase(), password: `synthetic-app-secret-${role}` }));
    for (const entry of custom) app.users.set(entry.username, { password: entry.password });
    await writeFile(registry, JSON.stringify({ version: 1, accounts: [unrelated, ...custom] }), { mode: 0o600 });
    let ensured = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    const provisionAndCheck = async (batch) => {
      assert.deepEqual(batch, custom.map((entry, i) => ({ role: Object.keys(PROFILE)[i], username: entry.username, password: passwords[Object.keys(PROFILE)[i]] })));
      return checked();
    };
    const register = () => registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords, provisionAndCheck });
    const result = await register();
    assert.equal(JSON.stringify(result).includes("secret"), false);
    const before = await readFile(registry);
    const beforeFiles = await files();
    await register();
    assert.deepEqual(await readFile(registry), before, "repeat is a byte-stable no-op without a backup");
    assert.deepEqual(await files(), beforeFiles);
    for (const entry of custom) app.users.get(entry.username).password = "synthetic-changed-application-secret";
    ensured = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, repair: true });
    assert.ok(ensured.every((r) => r.status === "repaired"));
    const repaired = await readFile(registry);
    await registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords: {}, provisionAndCheck });
    assert.deepEqual(await readFile(registry), repaired, "repair never rotates mailbox credentials");
    const accounts = (await read()).accounts;
    assert.equal(accounts.length, 7);
    assert.deepEqual(accounts[0], unrelated);
    assert.deepEqual(accounts.slice(4).map((a) => a.id), Object.keys(PROFILE).map((r) => `mail-imap-${r}-dev`));
  });

  test("mail target collisions preserve application mappings and disclose no credentials to provisioning", async () => {
    for (const collision of ["same-role application", "cross-role application", "unrelated nonmail entry"]) {
      const accounts = Object.entries(PROFILE).map(([role, label]) => ({ id: `custom-${role}`, environment: "dev", label,
        username: `${role}@example.invalid`, role: label.toLowerCase(), password: `synthetic-app-secret-${role}` }));
      // Cross-role collision: the contact mailbox target belongs to the resolved admin application.
      if (collision === "same-role application") accounts[0].id = "mail-imap-admin-dev";
      if (collision === "cross-role application") accounts[0].id = "mail-imap-contact-dev";
      if (collision === "unrelated nonmail entry") accounts.push({ ...accounts[0], id: "mail-imap-contact-dev", role: "other" });
      await writeFile(registry, JSON.stringify({ version: 1, accounts }), { mode: 0o600 });
      assert.equal(await valid(), true, collision);
      const ensured = Object.keys(PROFILE).map((role) => ({ role, id: findEntry(accounts, "dev", role).id, status: "ok" }));
      const before = await readFile(registry);
      const beforeFiles = await files();
      const calls = [];
      await assert.rejects(registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords,
        provisionAndCheck: async (batch) => { calls.push(batch); return checked(); } }), /mailbox identity collides with a nonmail account/);
      assert.deepEqual(calls, [], "no provisioning call can receive an application password");
      assert.deepEqual(await readFile(registry), before, collision);
      assert.deepEqual(await files(), beforeFiles, "rejection creates no backup or temporary file");
    }
  });

  test("failed or missing provisioning and protocol results publish no persona entries or credentials", async () => {
    const ensured = await ensureRoleAccounts({ registry, environment: "dev", runConsole: fakeApp().run });
    const before = await readFile(registry);
    const beforeFiles = await files();
    const failures = [undefined, {}, { ...checked(), provisioned: false }, { provisioned: true },
      { provisioned: true, protocol: { code: "READINESS_OK", assertions: [] } }];
    for (let i = 0; i < 6; i++) {
      const failure = checked();
      failure.protocol.assertions[i].code = "FAILED";
      failures.push(failure);
    }
    for (const failure of failures) {
      await assert.rejects(registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords,
        provisionAndCheck: async () => failure }), /provisioning or protocol checks failed/);
    }
    await assert.rejects(registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords,
      provisionAndCheck: async () => { throw new Error(passwords.admin); } }), (e) => !e.message.includes(passwords.admin));
    for (const options of [{ ensured: [] }, { ensured: ensured.map((r) => ({ ...r, status: "mismatch" })) }, { passwords: {} }, { provisionAndCheck: undefined }]) {
      await assert.rejects(registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords,
        provisionAndCheck: async () => assert.fail("invalid inputs reached provisioning"), ...options }));
    }
    assert.deepEqual(await readFile(registry), before);
    assert.deepEqual(await files(), beforeFiles);
  });

  test("slow provisioning merges the latest unrelated role and legacy mail writes without holding a lock", async () => {
    const ensured = await ensureRoleAccounts({ registry, environment: "dev", runConsole: fakeApp().run });
    const started = barrier(), finish = barrier();
    const mail = registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords,
      provisionAndCheck: async () => { started.release(); await finish.promise; return checked(); } });
    await started.promise;
    const roles = await ensureRoleAccounts({ registry, environment: "stage", runConsole: fakeApp().run });
    await registerMailAccount({ registry, environment: "stage", username: "stage-catch-all", password: "synthetic-stage-mail-secret", mailbox: "Default" });
    const intervening = (await read()).accounts;
    finish.release();
    await mail;
    assert.equal(roles.length, 3);
    assert.deepEqual((await read()).accounts.slice(0, intervening.length), intervening);
    assert.equal((await read()).accounts.length, 10);
  });

  for (const exists of [false, true]) test(`independent role/mail writers preserve both updates after contention (${exists ? "existing" : "missing"} registry)`, { timeout: 10000 }, async (t) => {
    const unrelated = { id: "untouched-stage", environment: "stage", label: "Keep", username: "custom@example.invalid", role: "test", password: "synthetic-unrelated-secret" };
    if (exists) await writeFile(registry, JSON.stringify({ version: 1, accounts: [unrelated] }), { mode: 0o600 });
    const worker = execFile(process.execPath, ["--input-type=module", "-e", `
      import {ensureRoleAccounts} from ${JSON.stringify(new URL("../qa-registry.mjs", import.meta.url).href)};
      await ensureRoleAccounts({registry:process.argv[1],environment:"dev",roles:["admin"],runConsole:async()=>{
        process.stdout.write("locked"); await new Promise(r=>process.stdin.once("data",r));
        return {status:"created",password:"synthetic-role-secret"};
      }});
    `, registry]);
    const done = once(worker, "close");
    t.after(() => worker.kill());
    await Promise.race([once(worker.stdout, "data"), done.then(() => assert.fail("role writer exited before barrier"))]);
    const legacy = () => new Promise((resolve) => {
      const child = execFile(process.execPath, [cli, "--register-mail", "--registry", registry, "--environment", "dev"],
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
      child.stdin.end("synthetic-mail-user\0synthetic-mail-secret\0Default");
    });
    const refused = await legacy();
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /another registry update/);
    assert.equal((await stat(`${registry}.lock`)).mode & 0o777, 0o600);
    worker.stdin.end("continue");
    assert.equal((await done)[0], 0);
    assert.equal((await legacy()).code, 0);
    const accounts = (await read()).accounts;
    assert.deepEqual(accounts.map((a) => a.id), [...(exists ? [unrelated.id] : []), "qa-admin-dev", "mail-imap-dev"]);
    if (exists) assert.deepEqual(accounts[0], unrelated);
    assert.equal(await valid(), true);
    assert.ok((await files()).every((f) => f === ".accounts.json" || f.includes(".backup-")));
  });

  test("failed atomic replacement keeps the prior registry valid, backups private and temporary files cleaned", async (t) => {
    const ensured = await ensureRoleAccounts({ registry, environment: "dev", runConsole: fakeApp().run });
    const before = await readFile(registry);
    const replacement = t.mock.method(fs, "rename", async () => { throw new Error(passwords.admin); });
    syncBuiltinESMExports();
    try {
      await assert.rejects(registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords,
        provisionAndCheck: async () => checked() }), (e) => /registry update failed/.test(e.message) && !e.message.includes(passwords.admin));
    } finally { replacement.mock.restore(); syncBuiltinESMExports(); }
    assert.deepEqual(await readFile(registry), before);
    assert.equal(await valid(), true);
    for (const name of await files()) {
      assert.ok(name === ".accounts.json" || name.includes(".backup-"));
      assert.equal((await stat(join(directory, name))).mode & 0o777, 0o600);
      if (name.includes(".backup-")) assert.deepEqual(await readFile(join(directory, name)), before);
    }
  });

  test("a missing registry is created privately with one valid entry per role", async () => {
    const app = fakeApp();
    const results = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    assert.deepEqual(results.map((r) => [r.role, r.status]), [["admin", "created"], ["editorial", "created"], ["contact", "created"]]);
    assert.equal((await stat(registry)).mode & 0o777, 0o600);
    assert.equal(await valid(), true);
    const accounts = (await read()).accounts;
    assert.deepEqual(accounts.map((a) => [a.id, a.environment, a.label, a.username, a.role]), [
      ["qa-admin-dev", "dev", "ROLE_ADMIN", "qa-admin-dev@example.invalid", "role_admin"],
      ["qa-editorial-dev", "dev", "ROLE_EDITORIAL", "qa-editorial-dev@example.invalid", "role_editorial"],
      ["qa-contact-dev", "dev", "ROLE_CONTACT", "qa-contact-dev@example.invalid", "role_contact"]]);
    assert.equal(JSON.stringify(results).includes("synthetic-test-password"), false, "passwords are never part of the result");
    assert.deepEqual(await files(), [".accounts.json"], "no temporary, backup or lock file is left");
  });

  test("rotate gives exactly this environment's role entries new passwords and leaves ids and every other entry unchanged", async () => {
    const app = fakeApp();
    await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    await ensureRoleAccounts({ registry, environment: "stage", runConsole: app.run });
    const hash = (value) => createHash("sha256").update(value).digest("hex");
    const before = (await read()).accounts;
    const results = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, rotate: true });
    assert.deepEqual(results.map((r) => [r.role, r.status]), [["admin", "rotated"], ["editorial", "rotated"], ["contact", "rotated"]]);
    assert.equal(JSON.stringify(results).includes("synthetic-test-password"), false);
    const after = (await read()).accounts;
    assert.deepEqual(after.map((a) => a.id), before.map((a) => a.id));
    for (const [i, entry] of after.entries()) {
      const { password: newer, ...rest } = entry;
      const { password: older, ...restBefore } = before[i];
      assert.deepEqual(rest, restBefore, "everything but the password stays");
      assert.equal(hash(newer) === hash(older), entry.environment !== "dev", `${entry.id}: only dev changed`);
    }
    assert.ok(app.calls.filter((c) => c.args.includes("--rotate")).every((c) => typeof c.stdin === "string" && !c.args.includes("--password-stdin") && c.args.every((a) => a !== c.stdin)), "the new password travels on standard input only");
    assert.equal(JSON.stringify(results).includes(after[0].password), false);
    assert.equal(await valid(), true);
    assert.deepEqual(await files(), [".accounts.json"].concat((await files()).filter((n) => n.includes(".backup-"))));
  });

  test("a failing application call leaves that entry intact and reports failed", async () => {
    const app = fakeApp();
    await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    const before = (await read()).accounts;
    app.failing.add("qa-editorial-dev@example.invalid");
    const results = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, rotate: true });
    assert.deepEqual(results.map((r) => [r.role, r.status]), [["admin", "rotated"], ["editorial", "failed"], ["contact", "rotated"]]);
    const after = (await read()).accounts;
    assert.deepEqual(after[1], before[1], "the previous entry stays");
    assert.notEqual(after[0].password, before[0].password);
    assert.equal(JSON.stringify(results).includes(before[1].password), false);
    // The stored password of every entry still signs in on the fake application.
    for (const entry of after) assert.equal(app.users.get(entry.username).password, entry.password);
  });

  test("a registry write that fails after the application rotated keeps a valid credential: the journal holds the candidate and the next run adopts it", async (t) => {
    const app = fakeApp();
    await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    const before = await readFile(registry);
    const real = fs.rename;
    const replacement = t.mock.method(fs, "rename", async (from, to) => { if (to === registry) throw new Error("disk"); return real(from, to); });
    syncBuiltinESMExports();
    let results;
    try { results = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, rotate: true }); }
    finally { replacement.mock.restore(); syncBuiltinESMExports(); }
    assert.deepEqual(results.map((r) => r.status), ["failed", "failed", "failed"]);
    assert.deepEqual(await readFile(registry), before, "the previous entries are intact");
    const journal = JSON.parse(await readFile(`${registry}.rotation`, "utf8")).pending;
    assert.equal((await stat(`${registry}.rotation`)).mode & 0o777, 0o600);
    for (const entry of (await read()).accounts) {
      assert.notEqual(app.users.get(entry.username).password, entry.password, "the registry value is stale now");
      assert.equal(app.users.get(entry.username).password, journal[entry.id], "but the journal holds the working one");
    }
    const again = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    assert.deepEqual(again.map((r) => r.status), ["rotated", "rotated", "rotated"], "any later run settles the journal");
    for (const entry of (await read()).accounts) assert.equal(app.users.get(entry.username).password, entry.password);
    assert.equal((await files()).includes(".accounts.json.rotation"), false, "the journal is gone once settled");
  });

  test("an interrupted rotation (the response is lost after the application committed) is recovered from the journal", async () => {
    const app = fakeApp();
    await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    app.lost.add("qa-admin-dev@example.invalid");
    const results = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, rotate: true });
    assert.deepEqual(results.map((r) => [r.role, r.status]), [["admin", "failed"], ["editorial", "rotated"], ["contact", "rotated"]]);
    app.lost.clear();
    const [admin] = (await read()).accounts;
    assert.notEqual(app.users.get(admin.username).password, admin.password, "the registry value is stale");
    const again = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, rotate: true });
    assert.deepEqual(again.map((r) => r.status), ["rotated", "rotated", "rotated"]);
    for (const entry of (await read()).accounts) assert.equal(app.users.get(entry.username).password, entry.password);
  });

  test("a candidate that never reached the application is dropped and the stored credential stays valid", async () => {
    const app = fakeApp();
    await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    app.failing.add("qa-admin-dev@example.invalid");
    const results = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, rotate: true });
    assert.equal(results[0].status, "failed");
    const entries = (await read()).accounts;
    for (const entry of entries) assert.equal(app.users.get(entry.username).password, entry.password, "every stored credential still signs in");
    app.failing.clear();
    const again = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    assert.deepEqual(again.map((r) => r.status), ["ok", "ok", "ok"], "the stale candidate is discarded, nothing is changed");
    assert.equal((await files()).includes(".accounts.json.rotation"), false);
  });

  async function failedRegistryWrite(t, app) {
    const real = fs.rename;
    const replacement = t.mock.method(fs, "rename", async (from, to) => { if (to === registry) throw new Error("disk"); return real(from, to); });
    syncBuiltinESMExports();
    try { return await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, rotate: true }); }
    finally { replacement.mock.restore(); syncBuiltinESMExports(); }
  }

  test("recovery adopts the candidate of an administrator with extra profiles: it asks read-only and never deletes the only working password", async (t) => {
    const app = fakeApp();
    await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    app.users.get("qa-admin-dev@example.invalid").multi = true; // ADMIN and EDITORIAL: ordinary ensure would answer refused
    assert.deepEqual((await failedRegistryWrite(t, app)).map((r) => r.status), ["failed", "failed", "failed"]);
    const again = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    assert.equal(again[0].status, "rotated");
    for (const entry of (await read()).accounts) assert.equal(app.users.get(entry.username).password, entry.password, "the registry holds the working password");
    assert.equal((await files()).includes(".accounts.json.rotation"), false);
    assert.ok(app.calls.filter((c) => c.args.includes("--check-password-stdin")).length >= 3, "recovery used the read-only check");
  });

  test("a pending journal followed by a deleted account creates nothing, keeps the candidate and stops naming the role", async (t) => {
    const app = fakeApp();
    await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    await failedRegistryWrite(t, app);
    const before = await readFile(registry);
    const journal = await readFile(`${registry}.rotation`);
    app.users.delete("qa-admin-dev@example.invalid");
    for (const rotate of [false, true]) {
      await assert.rejects(ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, rotate }), /admin.*no longer exists.*nothing was created/s);
      assert.equal(app.users.has("qa-admin-dev@example.invalid"), false, `no account is created (rotate: ${rotate})`);
      assert.deepEqual(await readFile(`${registry}.rotation`), journal, "the candidate is kept");
      assert.deepEqual(await readFile(registry), before);
    }
  });

  test("an ambiguous answer of the application keeps the candidate and stops the run", async (t) => {
    const app = fakeApp();
    await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    await failedRegistryWrite(t, app);
    const journal = await readFile(`${registry}.rotation`);
    const before = await readFile(registry);
    app.ambiguous.add("qa-admin-dev@example.invalid");
    await assert.rejects(ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run }), /admin.*unsettled/s);
    const broken = fakeApp(); broken.users = app.users;
    await assert.rejects(ensureRoleAccounts({ registry, environment: "dev", runConsole: async (args, stdin) => { if (args.includes("--check-password-stdin")) throw new Error("unreachable"); return app.run(args, stdin); } }), /admin.*unsettled/s);
    assert.deepEqual(await readFile(`${registry}.rotation`), journal, "the candidate is still there");
    assert.deepEqual(await readFile(registry), before);
  });

  test("a persona rotation never creates a missing role account through ordinary ensure", async () => {
    const app = fakeApp();
    const results = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, createMissing: false });
    assert.deepEqual(results.map((r) => r.status), ["refused", "refused", "refused"]);
    assert.equal(app.users.size, 0);
  });

  test("rotation of a role without a registry entry is still a rotation: it refuses a missing account and never creates one", async () => {
    const app = fakeApp();
    const results = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, rotate: true });
    assert.deepEqual(results.map((r) => [r.role, r.status]), [["admin", "refused"], ["editorial", "refused"], ["contact", "refused"]]);
    assert.equal(app.users.size, 0, "no account was created");
    assert.equal(app.calls.every((c) => c.args.includes("--rotate")), true, "ordinary ensure never ran");
    assert.deepEqual(await files(), [], "no registry entry, no journal");
    // An existing but unregistered account is rotated and registered under the stable id.
    app.users.set("qa-editorial-dev@example.invalid", { password: "unregistered-old-password" });
    const again = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, rotate: true, roles: ["editorial"] });
    assert.deepEqual(again.map((r) => r.status), ["rotated"]);
    const [entry] = (await read()).accounts;
    assert.equal(entry.id, "qa-editorial-dev");
    assert.equal(app.users.get(entry.username).password, entry.password);
  });

  test("mailbox rotation writes new values through the host environment file with a backup, and a pending rotation is adopted, not repeated", async () => {
    const roles = Object.keys(PROFILE);
    const accounts = roles.map((role) => ({ id: `mail-imap-${role}-dev`, password: `old-mailbox-secret-${role}` }));
    let counter = 0;
    const generate = () => `generated-mailbox-secret-${++counter}`;
    const old = Object.fromEntries(roles.map((role, i) => [role, accounts[i].password]));
    // Nothing or only some registered: there is nothing to rotate, so it is refused instead of keeping the old passwords.
    assert.throws(() => mailboxPasswords({ rotate: true, stack: old, accounts: [], environment: "dev", generate }), /nothing to rotate/);
    assert.throws(() => mailboxPasswords({ rotate: true, stack: old, accounts: accounts.slice(0, 2), environment: "dev", generate }), /nothing to rotate/);
    assert.throws(() => mailboxPasswords({ rotate: true, stack: null, accounts: accounts.slice(1), environment: "dev", generate }), /nothing to rotate/);
    // Without the switch a first provisioning keeps the stack's values.
    assert.deepEqual(mailboxPasswords({ rotate: false, stack: old, accounts: [], environment: "dev", generate }), { passwords: old, adopted: false });
    // Registered and equal to the stack: rotation generates new values.
    const fresh = mailboxPasswords({ rotate: true, stack: old, accounts, environment: "dev", generate });
    assert.equal(fresh.adopted, false, "a generated value is rotated, not adopted");
    const rotated = fresh.passwords;
    assert.ok(roles.every((role) => rotated[role] !== old[role]));
    // Without the switch the registry's credentials still win downstream and the stack's values are kept.
    assert.deepEqual(mailboxPasswords({ rotate: false, stack: old, accounts, environment: "dev", generate }), { passwords: old, adopted: false });
    // The stack holds values from an earlier pass that the registry does not know yet: the pass after the redeploy adopts them.
    assert.deepEqual(mailboxPasswords({ rotate: true, stack: rotated, accounts, environment: "dev", generate }), { passwords: rotated, adopted: true }, "adopted values carry their own status");
    assert.equal(pendingRotation({ stack: rotated, accounts, environment: "dev" }), true);
    assert.equal(pendingRotation({ stack: old, accounts, environment: "dev" }), false);

    const envFile = join(directory, "host.env");
    const original = `APP_NAME=x\nMAIL_PERSONA_ADMIN_PASSWORD=${old.admin}\n`;
    await writeFile(envFile, original, { mode: 0o600 });
    const users = roles.map((role) => ({ role, username: `qa-${role}-dev@example.invalid`, password: `${"a".repeat(12)}${rotated[role].replace(/[^A-Za-z0-9]/g, "")}` }));
    const redirect = join(directory, "redirect");
    await fs.mkdir(redirect);
    await symlink(redirect, join(directory, ".archive"));
    await assert.rejects(hostOperation("apply", { environment: "dev", envFile }, { environment: "dev", users }));
    assert.deepEqual(await readdir(redirect), []);
    assert.equal(await readFile(envFile, "utf8"), original);
    await fs.unlink(join(directory, ".archive"));
    const result = await hostOperation("apply", { environment: "dev", envFile }, { environment: "dev", users });
    assert.deepEqual(result, { code: "REDEPLOY_REQUIRED" });
    const written = await readFile(envFile, "utf8");
    assert.ok(users.every((u) => written.includes(`_PASSWORD=${u.password}`)));
    assert.equal(written.includes(old.admin), false);
    const archive = join(directory, ".archive");
    const backups = await readdir(archive);
    assert.equal(backups.length, 1);
    assert.equal(await readFile(join(archive, backups[0]), "utf8"), original);
    assert.ok(!(await files()).some((name) => name.includes(".bak")));
  });

  test("a mailbox rotation registers the new passwords instead of the existing ones after the checks", async () => {
    const roles = Object.keys(PROFILE);
    const ensured = await ensureRoleAccounts({ registry, environment: "dev", runConsole: fakeApp().run });
    await registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords, provisionAndCheck: async () => checked() });
    const before = (await read()).accounts.filter((a) => a.role.startsWith("Test mail"));
    const fresh = Object.fromEntries(roles.map((role) => [role, `rotated-mailbox-secret-${role}`]));
    await registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords: fresh, rotate: true,
      provisionAndCheck: async (batch) => { assert.ok(batch.every((a) => a.password === fresh[a.role])); return checked(); } });
    const after = (await read()).accounts.filter((a) => a.role.startsWith("Test mail"));
    assert.deepEqual(after.map((a) => a.id), before.map((a) => a.id));
    assert.ok(after.every((a, i) => a.password === fresh[roles[i]] && a.password !== before[i].password));
    // A failed check leaves the previous mailbox entries.
    const snapshot = await readFile(registry);
    await assert.rejects(registerPersonaMailAccounts({ registry, environment: "dev", ensured, passwords: { ...fresh, admin: "another-mailbox-secret-x" }, rotate: true,
      provisionAndCheck: async () => { throw new Error("no"); } }));
    assert.deepEqual(await readFile(registry), snapshot);
  });

  test("a re-run keeps working credentials: nothing is rewritten and no backup is made", async () => {
    const app = fakeApp();
    await ensureRoleAccounts({ registry, environment: "local-native", runConsole: app.run });
    const before = await readFile(registry);
    const results = await ensureRoleAccounts({ registry, environment: "local-native", runConsole: app.run });
    assert.deepEqual(results.map((r) => r.status), ["ok", "ok", "ok"]);
    assert.deepEqual(await readFile(registry), before);
    assert.deepEqual(await files(), [".accounts.json"]);
    assert.ok(app.calls.slice(3).every((c) => c.args.includes("--password-stdin") && !c.args.some((a) => a.includes("synthetic-test-password"))), "the known password goes through stdin, never an argument");
  });

  test("a missing account is re-created and its entry updated in place, with a private backup; other entries stay", async () => {
    const app = fakeApp();
    const imap = { id: "mail-imap-dev", environment: "dev", label: "IMAP mailbox: Default", username: "basic-dev", role: "Test mail: INBOX / Sent", password: "synthetic-imap-value" };
    const foreign = { id: "qa-ab7a516f375c4af9", environment: "dev", label: "ROLE_ADMIN", username: "qa-admin@example.org", role: "role_admin", password: "synthetic-old-value" };
    await writeFile(registry, JSON.stringify({ version: 1, accounts: [imap, foreign] }), { mode: 0o600 });
    const results = await ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run });
    assert.deepEqual(results.map((r) => [r.role, r.id, r.status]), [["admin", "qa-ab7a516f375c4af9", "created"], ["editorial", "qa-editorial-dev", "created"], ["contact", "qa-contact-dev", "created"]]);
    const accounts = (await read()).accounts;
    assert.deepEqual(accounts.find((a) => a.id === "mail-imap-dev"), imap, "the IMAP entry is untouched");
    assert.equal(accounts.filter((a) => a.role === "role_admin").length, 1, "the matching entry is updated, not duplicated");
    assert.notEqual(accounts.find((a) => a.id === "qa-ab7a516f375c4af9").password, "synthetic-old-value");
    const backups = (await files()).filter((f) => f.includes(".backup-"));
    assert.equal(backups.length, 1, "one backup per run: the registry as it was before");
    assert.deepEqual(JSON.parse(await readFile(join(directory, backups[0]), "utf8")).accounts, [imap, foreign]);
    assert.equal((await stat(join(directory, backups[0]))).mode & 0o777, 0o600);
    assert.equal(await valid(), true);
  });

  test("the console always gets --show-password, and --confirm-non-production only for dev and stage", async () => {
    const seen = {};
    for (const environment of ["local-native", "local-docker", "dev", "stage"]) {
      await ensureRoleAccounts({ registry: join(directory, `${environment}.json`), environment, roles: ["admin"], runConsole: async (args) => { seen[environment] = args; return { status: "created", password: "synthetic-test-password-0" }; } });
    }
    assert.ok(Object.values(seen).every((args) => args.includes("--show-password")));
    assert.deepEqual(Object.entries(seen).filter(([, args]) => args.includes("--confirm-non-production")).map(([e]) => e), ["dev", "stage"]);
  });

  test("every sentence the application refuses with stands in the one table, and the table invents none", async () => {
    const source = join(dirname(cli), "..", "..", "backend", "src", "Core", "Identity");
    const files = await Promise.all(["Application/EnsureStaffAccount.php", "Presentation/Console/EnsureStaffCommand.php", "../Shared/Domain/EmailAddress.php"].map((file) => readFile(join(source, file), "utf8")));
    const sentences = new Set([...files.join("\n").matchAll(/(?:new (?:StaffAccountRefused|InvalidAccountData|InvalidEmailAddress)\(|'reason' => )'([^']+)'/g)].map(([, sentence]) => sentence));
    assert.ok(sentences.size >= 12, "the sentences are found");
    const own = ["The rotation did not finish; the stored password may no longer work.", NOTHING_TO_ROTATE, UNKNOWN];
    assert.deepEqual(OUTCOMES.map(({ reason }) => reason).filter((reason) => reason && !own.includes(reason)).sort(), [...sentences].sort());
  });

  test("the command prints for every row of the table its reason and the way out, and --repair only where it helps", async () => {
    const script = join(directory, "fake-console.sh");
    await writeFile(script, "#!/bin/sh\ncat >/dev/null\necho call >> \"$CALLS\"\nprintf '%s\\n' \"$ANSWER\"\n", { mode: 0o755 });
    let number = 0;
    const run = async (answer, ...flags) => {
      const own = join(directory, `${++number}`);
      await fs.mkdir(own);
      const calls = join(own, "calls");
      const result = await new Promise((resolve) => execFile(process.execPath, [cli, "--registry", join(own, ".accounts.json"), "--environment", "local-docker", "--runtime", `exec:${script}`, "--roles", "admin", ...flags],
        { env: { ...process.env, MCR_ENSURE_ALLOW_EXEC_RUNTIME: "1", ANSWER: typeof answer === "string" ? answer : JSON.stringify(answer), CALLS: calls } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr: stderr.trim() })));
      return { ...result, calls: (await readFile(calls, "utf8")).split("\n").length - 1 };
    };
    // What this test expects, written down apart from the table: two reasons a repair can solve, and nothing else.
    const repairable = ["The account exists but does not match; repeat with --repair to bring it back.", "The account is not active; bring it back with --repair before rotating it."];
    const password = "synthetic-test-password-row";
    for (const row of OUTCOMES) {
      const { status, reason } = row;
      assert.equal(row.repair, repairable.includes(reason), `${status}: ${reason}`);
      if (["ok", "created", "repaired", "rotated"].includes(status)) {
        const good = await run({ status, password }, ...(status === "rotated" ? ["--rotate"] : []));
        assert.deepEqual([good.code, good.stdout, good.stderr], [0, `local-docker admin (qa-admin-local-docker): ${status}\n`, ""], status);
      } else if (status === "failed") {
        for (const flags of [["--rotate"], ["--rotate", "--repair"]]) {
          const failed = await run(`Fatal error: ${password}`, ...flags);
          assert.deepEqual([failed.code, failed.stderr], [1, `Failed for admin: ${reason} Run the same command again; it first settles a rotation that is still open.`]);
        }
      } else if (reason !== NOTHING_TO_ROTATE) {
        const answer = { status: "refused", reason: reason === UNKNOWN ? `a new reason with ${password}` : reason };
        const [plain, repair, rotate, both] = await Promise.all([[], ["--repair"], ["--rotate"], ["--rotate", "--repair"]].map((flags) => run(answer, ...flags)));
        const line = `Refused for admin: ${reason}`;
        const expected = repairable.includes(reason)
          ? [`${line} Run bin/ensure-role-accounts.sh for this environment with --repair.`, line, `${line} Run bin/ensure-role-accounts.sh for this environment with --repair and without --rotate.`, `${line} Run bin/ensure-role-accounts.sh for this environment with --repair and without --rotate.`]
          : Array(4).fill(row.next ? `${line} ${row.next}` : line);
        assert.deepEqual([plain, repair, rotate, both].map(({ stderr }) => stderr), expected);
        assert.deepEqual([plain, repair, rotate, both].map(({ code }) => code), [1, 1, 1, 1]);
        assert.equal(repair.calls, repairable.includes(reason) ? 2 : 1, "a repair that cannot help is not tried");
        assert.equal([plain, repair, rotate, both].some(({ stdout, stderr }) => `${stdout}${stderr}`.includes(password)), false);
      }
    }
    const production = OUTCOMES.find(({ reason }) => reason?.includes("production mode")).next;
    for (const words of ["test accounts", "dev or stage mode", "DOCKER_MODE=dev", "app:admin:create", "docs/operations.md"]) assert.ok(production.includes(words), words);
    const silent = await run(`Fatal error: ${password}`);
    assert.deepEqual([silent.code, silent.stderr], [2, `Account operation failed: the account command gave no answer (exec:${script}); is the stack running and up to date?`]);
  });

  test("the persona command names every reason with its roles, and --repair only for the roles it helps", async () => {
    // One answer for each role: a file named like the role holds it.
    const script = join(directory, "fake-console.sh");
    await writeFile(script, "#!/bin/sh\ncat >/dev/null\nrole=${2#qa-}\ncat \"$ANSWERS/${role%%-*}\"\n", { mode: 0o755 });
    const envFile = join(directory, "stack.env");
    await writeFile(envFile, "APP_NAME=acme\nDOCKER_MODE=dev\n");
    const run = async (answers, ...flags) => {
      for (const [i, role] of Object.keys(PROFILE).entries()) await writeFile(join(directory, role), JSON.stringify(answers[i % answers.length]));
      return new Promise((resolve) => execFile(process.execPath, [cli, "--persona-operation", "provision", "--opt-in", "--registry", registry, "--environment", "local-docker", "--runtime", `exec:${script}`, "--env-file", envFile, ...flags],
        { env: { ...process.env, MCR_ENSURE_ALLOW_EXEC_RUNTIME: "1", ANSWERS: directory } }, (error, stdout, stderr) => resolve([error?.code ?? 0, ...`${stdout}${stderr}`.trim().split("\n")])));
    };
    const row = (words) => OUTCOMES.find(({ reason }) => reason?.includes(words));
    const [mismatch, pending, trash, production] = ["does not match", "not active", "in the trash", "production mode"].map(row);
    const refused = ({ reason }) => ({ status: "refused", reason });
    const head = [2, "Account operation failed: the role accounts are not ready."];
    const repair = "Run bin/ensure-role-accounts.sh for this environment with --repair";

    assert.deepEqual(await run([refused(production)]), [...head, `Refused for admin, editorial, contact: ${production.reason} ${production.next}`]);
    assert.deepEqual(await run([refused(trash), refused(mismatch)]), [...head, `Refused for admin, contact: ${trash.reason}`, `Refused for editorial: ${mismatch.reason} ${repair}.`], "the first group does not hide the second");
    assert.deepEqual(await run([refused(mismatch), refused(production), refused(pending)]), [...head, `Refused for admin: ${mismatch.reason} ${repair}.`, `Refused for editorial: ${production.reason} ${production.next}`, `Refused for contact: ${pending.reason} ${repair}.`], "and a repair for one role hides no other reason");
    assert.deepEqual(await run([{ status: "missing" }], "--rotate"), [...head, `Refused for admin, editorial, contact: ${NOTHING_TO_ROTATE}`]);
    const candidate = (role) => writeFile(`${registry}.rotation`, JSON.stringify({ version: 1, pending: { [`qa-${role}-local-docker`]: `synthetic-candidate-${role}` } }), { mode: 0o600 });
    await candidate("editorial");
    assert.deepEqual(await run([refused(trash), { status: "valid" }, refused(mismatch)]), [...head, `Refused for admin: ${trash.reason}`, `Refused for contact: ${mismatch.reason} ${repair}.`, "Settled for editorial: a rotation was still open. Run the command again."]);
    // With --rotate the account exists and is asked again without it; the way back is a repair, which --rotate never does.
    await candidate("editorial");
    assert.deepEqual((await run([refused(trash), { status: "valid" }, refused(mismatch)], "--rotate")).slice(-1), ["Settled for editorial: a rotation was still open. Run the command again."]);
    assert.deepEqual((await run([refused(mismatch)], "--rotate")).slice(-1), [`Refused for editorial: ${mismatch.reason} ${repair} and without --rotate.`], "only editorial has an entry by now");
  });

  test("no answer brings a password to the terminal, however the application writes it", async () => {
    const known = OUTCOMES.find(({ reason }) => reason?.includes("in the trash")).reason;
    const hidden = OUTCOMES.find(({ reason }) => reason === UNKNOWN);
    const line = `Refused for admin: ${hidden.reason} ${hidden.next}`;
    const escaped = (text) => text.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    const canaries = ["canary-not-a-secret-0006", "Schlüssel-für-Größe", "Schlu\u0308ssel-e\u0301te\u0301", "пароль-密码-كلمة-סיסמה", "  canary with blanks  ", "canary\r\nin two lines", "\tcanary\u00a0\u200b", "ca.n*a+r?y^$|()[]{}\\/-", "\"canary\" 'quoted' <b>&amp;", "account is in the trash"];
    for (const password of canaries) {
      const half = Math.ceil(password.length / 2);
      const echoes = [password, password.trim(), `"${password}"`, `'${password}'`, `wrong password: ${password}`, `${known} ${password}`, `${password} ${known}`, password.slice(0, half), password.slice(half),
        `${"x".repeat(290)}${password}`, `${"x".repeat(300 - half)}${password}`, JSON.stringify(password), escaped(password), JSON.stringify(escaped(password)), encodeURIComponent(password), encodeURI(password),
        password.normalize("NFC"), password.normalize("NFD"), password.toUpperCase(), [...password].reverse().join(""), Buffer.from(password).toString("base64"), Buffer.from(password).toString("hex"), [password], { password }];
      await writeFile(registry, JSON.stringify({ version: 1, accounts: [{ id: "qa-admin-dev", environment: "dev", label: "ROLE_ADMIN", username: "qa-admin-dev@example.invalid", role: "role_admin", password }] }), { mode: 0o600 });
      for (const reason of echoes) {
        const runConsole = async () => ({ status: "refused", reason });
        const ensure = (options) => ensureRoleAccounts({ registry, environment: "dev", roles: ["admin"], runConsole, ...options });
        for (const options of [{}, { repair: true }, { rotate: true, generatePassword: () => password }]) assert.deepEqual(explainProblems(await ensure(options), options), [line]);
        await writeFile(`${registry}.rotation`, JSON.stringify({ version: 1, pending: { "qa-admin-dev": password } }), { mode: 0o600 });
        await assert.rejects(ensure({}), { message: `the admin rotation is unsettled (${hidden.reason}); its candidate stays in .accounts.json.rotation and nothing was changed. ${hidden.next}` });
        await rm(`${registry}.rotation`);
      }
    }
    // Close to a known sentence is not known, and an answer without a reason is no known one either.
    for (const reason of [`${known} `, ` ${known}`, `${known}\n`, known.toLowerCase(), known.slice(0, -1), "", undefined, null, 7]) {
      assert.deepEqual(explainProblems(await ensureRoleAccounts({ registry, environment: "dev", roles: ["admin"], runConsole: async () => ({ status: "refused", reason }) })), [line]);
    }
    assert.deepEqual(explainProblems(await ensureRoleAccounts({ registry, environment: "dev", roles: ["admin"], runConsole: async () => ({ status: "refused", reason: known }) })), [`Refused for admin: ${known}`]);
  });

  test("an account that exists but does not match is reported; only --repair rotates it", async () => {
    const app = fakeApp();
    await ensureRoleAccounts({ registry, environment: "stage", runConsole: app.run, roles: ["editorial"] });
    const accounts = (await read()).accounts;
    accounts[0].password = "synthetic-stale-value";
    await writeFile(registry, JSON.stringify({ version: 1, accounts }), { mode: 0o600 });
    const before = await readFile(registry);
    const reported = await ensureRoleAccounts({ registry, environment: "stage", runConsole: app.run, roles: ["editorial"] });
    assert.equal(reported[0].status, "mismatch");
    assert.deepEqual(await readFile(registry), before);
    const repaired = await ensureRoleAccounts({ registry, environment: "stage", runConsole: app.run, roles: ["editorial"], repair: true });
    assert.equal(repaired[0].status, "repaired");
    assert.notEqual((await read()).accounts[0].password, "synthetic-stale-value");
  });

  test("production, unknown environments, relative paths and unknown roles are refused before anything runs", async () => {
    const app = fakeApp();
    for (const environment of ["prod", "production", "", undefined, "Dev"]) await assert.rejects(ensureRoleAccounts({ registry, environment, runConsole: app.run }), /environment must be one of/);
    await assert.rejects(ensureRoleAccounts({ registry: ".accounts.json", environment: "dev", runConsole: app.run }), /absolute registry path/);
    await assert.rejects(ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run, roles: ["root"] }), /invalid arguments/);
    assert.equal(app.calls.length, 0);
    assert.deepEqual(await files(), []);
  });

  test("an invalid, loose or locked registry is refused and left as it is", async () => {
    const app = fakeApp();
    await writeFile(registry, "{not json", { mode: 0o600 });
    await assert.rejects(ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run }), /registry invalid/);
    await writeFile(registry, JSON.stringify({ version: 1, accounts: [] }));
    await chmod(registry, 0o644);
    await assert.rejects(ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run }), /registry invalid/);
    await chmod(registry, 0o600);
    await writeFile(`${registry}.lock`, "");
    await assert.rejects(ensureRoleAccounts({ registry, environment: "dev", runConsole: app.run }), /another registry update/);
    assert.equal(app.calls.length, 0);
    assert.equal(await readFile(registry, "utf8"), JSON.stringify({ version: 1, accounts: [] }));
  });

  test("a failing account command ends the run without leaking a password and without a half-written registry", async () => {
    const app = fakeApp();
    let n = 0;
    const flaky = async (args, stdin) => { if (++n === 2) throw new Error("the account command could not be started"); return app.run(args, stdin); };
    await assert.rejects(ensureRoleAccounts({ registry, environment: "dev", runConsole: flaky }), (error) => !/synthetic-test-password/.test(error.message));
    const accounts = (await read()).accounts;
    assert.deepEqual(accounts.map((a) => a.id), ["qa-admin-dev"], "the first role is registered, the run stopped at the failure");
    assert.equal(await valid(), true);
    assert.deepEqual(await files(), [".accounts.json"]);
  });

  test("findEntry prefers the stable id, then an entry of the environment and role with a fiction address", () => {
    const accounts = [
      { id: "qa-1", environment: "dev", username: "real.person@company.com", role: "role_admin" },
      { id: "qa-2", environment: "stage", username: "qa-admin@example.org", role: "role_admin" },
      { id: "qa-3", environment: "dev", username: "qa-admin@example.org", role: "role_admin" },
    ];
    assert.equal(findEntry(accounts, "dev", "admin").id, "qa-3");
    assert.equal(findEntry([...accounts, { id: "qa-admin-dev", environment: "dev", username: "x@example.invalid", role: "role_admin" }], "dev", "admin").id, "qa-admin-dev");
    assert.equal(findEntry(accounts, "local-native", "admin"), undefined);
    assert.equal(PROFILE.admin, "ROLE_ADMIN");
  });

  test("the CLI refuses production through a symlinked directory", async () => {
    const linked = join(directory, "linked-tools");
    await symlink(dirname(cli), linked, "dir");
    const result = await new Promise((resolve) => execFile(process.execPath,
      [join(linked, basename(cli)), "--registry", registry, "--environment", "production", "--runtime", "native"],
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));
    assert.equal(result.code, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Account operation failed: .*production is refused/);
  });

  test("the persona CLI writes a CD host's settings, asks for a redeploy and registers nothing before readiness", async () => {
    // #1668: the stack's environment file is the server configuration; registration only follows a passing check.
    const script = join(directory, "fake-console.mjs");
    const routed = join(directory, "routed.json");
    await writeFile(script, `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const chunks = [];
process.stdin.on("data", (c) => chunks.push(c));
process.stdin.on("end", () => {
  if (args[0] === "app:staff:ensure") console.log(JSON.stringify({ status: "created", password: "synthetic-app-" + args[1].split("@")[0] }));
  else if (args[0] === "app:fixtures:persona-mail") writeFileSync(${JSON.stringify(routed)}, Buffer.concat(chunks));
  else process.exit(3);
});
`, { mode: 0o755 });
    const bin = join(directory, "bin");
    await fs.mkdir(bin);
    // The sink container answers docker inspect with an unreachable private address: the check must fail closed.
    await writeFile(join(bin, "docker"), `#!/bin/sh\n[ "$1" = inspect ] && [ "$4" = basic-dev_mailer ] || exit 9\necho '{"basic-dev_internal":{"IPAddress":"172.31.254.9"},"basic-dev_external":{"IPAddress":"192.168.254.9"}}'\n`, { mode: 0o755 });
    // Run the deployed host half locally and stop at readiness without opening a socket.
    await writeFile(join(bin, "ssh"), `#!/bin/sh
[ "$4" = fake-host ] && [ "$7" = "$STACK/current/mcr/tools/ensure-role-accounts.mjs" ] || exit 9
shift 7
if [ "$2" = check ]; then
  cat >/dev/null
  echo '{"code":"READINESS_FAILED"}'
  exit 0
fi
exec node "$CLI" "$@"
`, { mode: 0o755 });
    const envFile = join(directory, ".env");
    const original = "APP_NAME=basic-dev\nDOCKER_MODE=staging\nDB=mariadb\n";
    await writeFile(envFile, original, { mode: 0o644 });
    await writeFile(join(directory, ".env.bak-old"), "legacy");
    const archive = join(directory, ".archive");
    await fs.mkdir(archive);
    await chmod(archive, 0o755);
    const run = (...args) => new Promise((resolve) => execFile(process.execPath, [cli, ...args], { timeout: 120000,
      env: { ...process.env, STACK: directory, CLI: cli, PATH: `${bin}:${process.env.PATH}`, MCR_ENSURE_ALLOW_EXEC_RUNTIME: "1" } },
    (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));
    const args = ["--persona-operation", "provision", "--opt-in", "--environment", "dev", "--registry", registry, "--runtime", `exec:${script}`, "--ssh", "fake-host", "--stack-dir", directory];
    const first = await run(...args);
    assert.equal(first.code, 2);
    assert.match(first.stderr, /deploy-admin\.sh <environment> <stack> again\), then run this command again \(nothing registered yet\)/);
    assert.doesNotMatch(first.stderr, /--rotate/, "a plain provisioning does not talk about rotation");
    const env = await readFile(envFile, "utf8");
    assert.match(env, /^MAIL_PERSONAS=1$/m);
    assert.ok(env.startsWith("APP_NAME=basic-dev\nDOCKER_MODE=staging\nDB=mariadb\n"), "the host's own lines stay as they were");
    assert.equal(/^NGINX_PORT=/m.test(env), false, "a CD host gains only the persona keys, never other template defaults");
    for (const role of ["admin", "editorial", "contact"]) {
      assert.match(env, new RegExp(`^MAIL_PERSONA_${role.toUpperCase()}=qa-${role}-dev@example\\.invalid$`, "m"), "the ensured address is the login");
      assert.match(env, new RegExp(`^MAIL_PERSONA_${role.toUpperCase()}_PASSWORD=[0-9a-f]{32}$`, "m"), "a generated mailbox password");
    }
    const passwords = [...env.matchAll(/^MAIL_PERSONA_[A-Z]+_PASSWORD=(.+)$/gm)].map((m) => m[1]);
    assert.equal(new Set(passwords).size, 3);
    const backups = await readdir(archive);
    assert.equal(backups.length, 1);
    assert.match(backups[0], /^\d{8}-\d{6}-env$/);
    const backup = join(archive, backups[0]);
    assert.equal(await readFile(backup, "utf8"), original);
    assert.equal((await stat(archive)).mode & 0o777, 0o700);
    assert.equal((await stat(backup)).mode & 0o777, 0o600);
    assert.ok(first.stderr.includes(backup));
    assert.deepEqual((await files()).filter((name) => name.includes(".bak")), [".env.bak-old"]);
    assert.equal(await readFile(join(directory, ".env.bak-old"), "utf8"), "legacy");
    const accounts = (await read()).accounts;
    assert.equal(accounts.filter((a) => a.id.startsWith("mail-imap-")).length, 0, "no mailbox is registered before readiness");
    assert.equal(accounts.filter((a) => a.id.startsWith("qa-")).length, 3, "the role accounts are ensured first");
    const registered = await readFile(registry);
    const second = await run(...args);
    assert.deepEqual(await readdir(archive), backups);
    assert.doesNotMatch(second.stderr, /Environment backup/);
    assert.equal(second.code, 2, "an unreachable sink fails the readiness check");
    assert.match(second.stderr, /persona provisioning or protocol checks failed/);
    assert.equal(await readFile(envFile, "utf8"), env, "an unchanged configuration is not rewritten");
    assert.deepEqual(await readFile(registry), registered, "a failed readiness registers nothing");
    await assert.rejects(readFile(routed), "the routing fixture never runs before successful provisioning");
    for (const output of [first, second]) {
      for (const secret of [...passwords, "synthetic-app-qa-admin-dev"]) assert.equal(`${output.stdout}${output.stderr}`.includes(secret), false);
    }
  });

  test("the CLI registers through an exec runtime, prints no password and refuses production and foreign containers", async () => {
    const script = join(directory, "fake-console.mjs");
    await writeFile(script, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] !== "app:staff:ensure") process.exit(3);
process.stdin.resume(); process.stdin.on("data", () => {});
process.stdin.on("end", () => console.log(JSON.stringify({ status: "created", password: "synthetic-test-password-cli" })));
`, { mode: 0o755 });
    const extraEnv = {};
    const run = (...args) => new Promise((resolve) => execFile(process.execPath, [cli, ...args], { env: { ...process.env, MCR_ENSURE_ALLOW_EXEC_RUNTIME: "1", ...extraEnv } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));
    const ok = await run("--registry", registry, "--environment", "dev", "--runtime", `exec:${script}`);
    assert.equal(ok.code, 0);
    assert.match(ok.stdout, /dev admin \(qa-admin-dev\): created/);
    assert.equal(`${ok.stdout}${ok.stderr}`.includes("synthetic-test-password"), false);
    assert.equal(await valid(), true);
    assert.equal((await run("--registry", registry, "--environment", "production", "--runtime", `exec:${script}`)).code, 2);
    assert.equal((await run("--registry", registry, "--environment", "stage", "--runtime", "docker:basic_php")).code, 2);
    for (const environment of ["local-native", "local-docker", "dev", "stage"]) {
      for (const suffix of ["dev", "stage", "prod", "production"]) {
        if (environment === suffix) continue;
        const container = `acme-${suffix}_php`;
        const foreign = await run("--registry", registry, "--environment", environment, "--runtime", `docker:${container}`);
        assert.equal(foreign.code, 2);
        assert.equal(foreign.stderr.trim(), `Account operation failed: container ${container} does not belong to environment ${environment}`);
      }
    }
    assert.equal((await run("--registry", registry, "--environment", "dev", "--runtime", "native")).code, 2);
    assert.equal((await run("--environment", "dev", "--runtime", "native")).code, 2);
    extraEnv.MCR_ENSURE_ALLOW_EXEC_RUNTIME = "";
    const refused = await run("--registry", registry, "--environment", "dev", "--runtime", `exec:${script}`);
    assert.equal(refused.code, 2, "the exec runtime is refused without the test-only variable");
    assert.match(refused.stderr, /self-tests only/);
    assert.equal(basename(registry), ".accounts.json");
  });
});
