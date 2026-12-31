import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { storageSafe } from "../storage-secrets.mjs";

const secret = "synthetic-credential-643 with spaces, quotes\" and \\slashes\nsecond line";
test("quoted JSON credential keys and complete escaped string values are masked in surrounding task text", () => {
  for (const key of ["password", "passwd", "token", "secret", "authorization", "api_key", "apiKey", "accessToken", "refreshToken", "qaPassword", "DB_PASSWORD"]) {
    const json = JSON.stringify({ public: "ordinary", nested: { [key]: secret }, after: "retained" });
    const safe = storageSafe(`Prompt header\n${json}\nPrompt footer`);
    assert.equal(safe.includes(secret), false, key);
    assert.equal(safe.includes("synthetic-credential-643"), false, key);
    assert.equal(safe.includes("second line"), false, key);
    assert.ok(safe.startsWith("Prompt header\n") && safe.endsWith("\nPrompt footer"));
    const parsed = JSON.parse(safe.split("\n")[1]);
    assert.equal(parsed.nested[key], "[REDACTED]");
    assert.equal(parsed.after, "retained");
    assert.equal(storageSafe(safe), safe, key);
  }
});

test("escaped JSON keys and structured credential values cannot bypass masking", () => {
  for (const input of [
    String.raw`{"pass\u0077ord":"synthetic-credential-643"}`,
    JSON.stringify({ password: { item: secret, array: [secret] }, after: "retained" }),
    JSON.stringify({ token: [secret, { value: secret }], after: "retained" }),
    JSON.stringify({ note: `password=${secret}`, after: "retained" }),
    JSON.stringify({ password: 123, after: "retained" }),
  ]) {
    const safe = storageSafe(input);
    assert.equal(safe.includes("synthetic-credential-643"), false);
    assert.equal(storageSafe(safe), safe);
    assert.doesNotThrow(() => JSON.parse(safe));
    if (input.includes("retained")) assert.equal(JSON.parse(safe).after, "retained");
  }
});

test("plaintext and single-quoted assignments, auth schemes and unfinished quoted values are masked fully", () => {
  for (const input of [
    "note: password=synthetic-credential-643",
    '"ordinary\npassword=synthetic-credential-643\n": value',
    "'ordinary\npassword=synthetic-credential-643\n': value",
    '"ordinary password=synthetic-credential-643": value',
    '"prefix password=synthetic-credential-643_password": value',
    "password=,synthetic-credential-643",
    "password=;synthetic-credential-643",
    "password=[REDACTED]synthetic-credential-643",
    "password=[REDACTED_SECRET]synthetic-credential-643",
    'password="synthetic-credential-643 multiple words"; after=retained',
    "'token': 'synthetic-credential-643 multiple words'",
    "authorization: bearer synthetic-credential-643",
    "Authorization: Bearer synthetic-credential-643",
    "AUTHORIZATION: BASIC synthetic-credential-643",
    'password="synthetic-credential-643 unfinished',
    'password="synthetic-credential-643 trailing\\',
  ]) {
    const safe = storageSafe(input);
    assert.equal(safe.includes("synthetic-credential-643"), false);
    assert.equal(safe.includes("multiple words"), false);
    assert.equal(storageSafe(safe), safe);
  }
});

test("ordinary prose preserves its bytes and recognized JSON is canonical", () => {
  for (const text of [
    'Keep Unicode Grüße 日本語 🧪\r\n{"name":"ordinary","note":"two words"}\nlast',
    "message: ordinary prose\ncount=17\nfile: example.txt",
    "if (name === 'ordinary') return {state: 'open'};",
  ]) assert.deepEqual(Buffer.from(storageSafe(text)), Buffer.from(text));
  const formatted = '{\n  "name": "ordinary", "value": [1, 2]\n}\n';
  assert.equal(storageSafe(formatted), JSON.stringify(JSON.parse(formatted)));
});


test("an unterminated escaped-quote prefix cannot cause quadratic assignment scanning", () => {
  const moduleUrl = new URL("../storage-secrets.mjs", import.meta.url).href;
  const code = `import { storageSafe } from ${JSON.stringify(moduleUrl)};
    const prefix = String.fromCharCode(34) + String.fromCharCode(92,34).repeat(200000);
    const result = storageSafe(prefix + '\\n' + JSON.stringify({password:'synthetic-credential-643'}));
    const publicLine = "Public goal stays.\\n";
    const wrapped = storageSafe(publicLine + prefix + String.fromCharCode(10) + "password=" + "synthetic-credential-643" + String.fromCharCode(10,34) + ": value");
    console.log(JSON.stringify({masked:!result.includes('synthetic-credential-643'),prefixRetained:result.startsWith(prefix),wrappedMasked:!wrapped.includes('synthetic-credential-643'),wrappedPublicRetained:wrapped.startsWith(publicLine),wrappedContainerRemoved:!wrapped.includes(prefix)}));`;
  const result = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 5000 }));
  assert.deepEqual(result, { masked: true, prefixRetained: true, wrappedMasked: true, wrappedPublicRetained: true, wrappedContainerRemoved: true });
});


test("credential-bearing JSON property names redact the whole entry and collisions fail closed", () => {
  const suffix = "synthetic-key-suffix-643";
  for (const name of [`password=${suffix}`, `prefix password=${suffix}_password`]) {
    const safe = storageSafe(JSON.stringify({ [name]: "private-entry-value", public: "goal" }));
    assert.equal(safe.includes(suffix), false);
    assert.equal(safe.includes("private-entry-value"), false);
    assert.deepEqual(JSON.parse(safe), { "[REDACTED]": "[REDACTED]", public: "goal" });
    assert.equal(storageSafe(safe), safe);
  }
  assert.throws(() => storageSafe({ "password=first": 1, "password=second": 2 }), { code: "CREDENTIAL_KEY_COLLISION" });
});
