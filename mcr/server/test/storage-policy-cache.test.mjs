import { test } from "node:test";
import assert from "node:assert/strict";
import { SafeTextCache, createStoragePolicy } from "../storage-secrets.mjs";

const secret = "canary2761secret";
// Assembled so the secret scan does not take the made-up value for a real one.
const token = "ghp_" + "1234567890".repeat(2);

test("mixed values yield identical results across repeated passes, orderings, and fresh policies", () => {
  const repeatedPlain = "Repeated ordinary text with Unicode Grüße 日本語";
  const formattedJson = '{\n  "title": "Issue 2761",\n  "tags": [ "perf", "mcr" ]\n}\n';
  const values = [
    repeatedPlain,
    "",
    "Plain message without secrets, count=42, path=mcr/server/store.mjs",
    `Found token ${token} in build output`,
    "Key sk-abcdefghijklmnopqrstuvwx in log",
    `Configured ${secret} inside prose`,
    "Clone https://bot:pass2761secret@git.example.test/org/repo.git now",
    'Header line\n{"public": "keep", "note": "two words"}\nFooter line',
    'Header line\n{"password": "inline-password", "public": "keep"}\nFooter line',
    formattedJson,
    '{\n  "token": "inline-secret",\n  "ok": true\n}\n',
    { [`private-${secret}`]: { detail: "hidden" }, public: "visible" },
    { "password=key-secret-2761": "hidden", public: "visible" },
    { [token]: "hidden", public: "visible" },
    { public: "shared-plain", password: "shared-plain" },
    { password: "shared-plain-2", public: "shared-plain-2" },
    repeatedPlain,
    formattedJson,
    {
      items: [
        {
          id: 1,
          label: repeatedPlain,
          meta: {
            url: "https://u:pw@host.test/p",
            doc: formattedJson,
            list: [repeatedPlain, token, null, 42, true],
          },
        },
      ],
    },
  ];

  const expected = values.map((value) => createStoragePolicy({ secrets: [secret] })(value));
  const warm = createStoragePolicy({ secrets: [secret] });

  assert.deepEqual(values.map((value) => warm(value)), expected);
  assert.deepEqual(values.map((value) => warm(value)), expected);

  const reversed = [...values].reverse();
  const freshReversed = createStoragePolicy({ secrets: [secret] });
  assert.deepEqual(reversed.map((value) => warm(value)), reversed.map((value) => freshReversed(value)));
  assert.deepEqual(reversed.map((value) => warm(value)).reverse(), expected);
  assert.equal(warm(formattedJson), '{"title":"Issue 2761","tags":["perf","mcr"]}');
});

test("texts with configured credentials or token patterns are masked every time and never kept", () => {
  const sanitize = createStoragePolicy({ secrets: [secret] });
  const cases = [
    [`entry containing ${secret} value`, "entry containing [REDACTED] value"],
    [`entry containing ${token} value`, "entry containing [REDACTED] value"],
    ["https://user:pass2761@example.test/repo", "https://user:[REDACTED]@example.test/repo"],
    [JSON.stringify({ note: secret, keep: "yes" }), '{"note":"[REDACTED]","keep":"yes"}'],
  ];

  for (const [input, expected] of cases) {
    assert.equal(sanitize(input), expected);
    assert.equal(sanitize(input), expected);
    // privateNameOf checks whether sanitize(name) increments redactions; a cached hit would not.
    assert.deepEqual(sanitize({ [input]: "private-entry-value", public: "kept" }), { "[REDACTED]": "[REDACTED]", public: "kept" });
  }

  const plain = "ordinary-non-secret-value";
  const bare = createStoragePolicy();
  assert.deepEqual(bare({ password: plain }), { password: "[REDACTED]" });
  assert.deepEqual(bare({ public: plain }), { public: plain });
  assert.deepEqual(bare({ password: plain }), { password: "[REDACTED]" });

  const collision = '{"password=a":1,"password=b":2}';
  assert.throws(() => sanitize(collision), { code: "CREDENTIAL_KEY_COLLISION" });
  assert.throws(() => sanitize(collision), { code: "CREDENTIAL_KEY_COLLISION" });
  assert.equal(sanitize("still works"), "still works");
});

test("policies do not share memory across different credential sets", () => {
  const secretA = "alpha-secret-2761";
  const secretB = "beta-secret-2761";
  const policyA = createStoragePolicy({ secrets: [secretA] });
  const policyB = createStoragePolicy({ secrets: [secretB] });

  assert.equal(policyA(secretB), secretB);
  assert.equal(policyB(secretB), "[REDACTED]");
  assert.equal(policyB(secretA), secretA);
  assert.equal(policyA(secretA), "[REDACTED]");
});

test("SafeTextCache bounds memory with two generations, promotes previous hits, and skips oversized texts", () => {
  const cache = new SafeTextCache({ maxGenerationChars: 10, maxEntryChars: 6 });
  assert.equal(cache.set("", ""), true);
  assert.equal(cache.get(""), "");
  assert.equal(cache.has(""), true);
  assert.equal(cache.set("1234567", "too-long"), false);
  assert.equal(cache.has("1234567"), false);
  assert.equal(cache.get("1234567"), undefined);

  assert.equal(cache.set("12345", "val-1"), true);
  assert.equal(cache.set("67890", "val-2"), true);
  assert.equal(cache.chars, 10);

  // Adding 2 chars crosses 10: previous holds { "", 12345, 67890 }, current holds { ab }.
  assert.equal(cache.set("ab", "val-3"), true);
  assert.equal(cache.chars, 12);

  // A hit in previous moves "12345" into current so it survives the next rotation.
  assert.equal(cache.get("12345"), "val-1");
  assert.equal(cache.chars, 12);

  // Adding 5 chars crosses 10 again: previous becomes { ab, 12345 }, dropping "67890".
  assert.equal(cache.set("cdefg", "val-4"), true);
  assert.equal(cache.has("67890"), false);
  assert.equal(cache.get("67890"), undefined);
  assert.equal(cache.get("12345"), "val-1");
  assert.equal(cache.get("ab"), "val-3");
  assert.equal(cache.get("cdefg"), "val-4");

  const bounded = new SafeTextCache({ maxGenerationChars: 1000, maxEntryChars: 200 });
  for (let i = 0; i < 500; i++) {
    const key = String(i).padStart(100, "0");
    const value = `canon-${i}`;
    assert.equal(bounded.set(key, value), true);
    assert.ok(bounded.chars <= 2000);
    assert.ok(bounded.size <= 20);
    assert.equal(bounded.get(key), value);
  }
  assert.equal(bounded.has(String(0).padStart(100, "0")), false);
  assert.equal(bounded.get(String(499).padStart(100, "0")), "canon-499");

  const defaults = new SafeTextCache();
  const atLimit = "0".repeat(1_000_000);
  const overLimit = "0".repeat(1_000_001);
  assert.equal(defaults.set(overLimit, overLimit), false);
  assert.equal(defaults.has(overLimit), false);
  assert.equal(defaults.size, 0);
  assert.equal(defaults.set(atLimit, atLimit), true);
  assert.equal(defaults.has(atLimit), true);
  assert.equal(defaults.chars, 1_000_000);
});

test("createStoragePolicy stays correct across oversized texts and generation rollovers", () => {
  const sanitize = createStoragePolicy({ secrets: [secret] });
  const bigClean = "0".repeat(1_000_001);
  assert.equal(sanitize(bigClean), bigClean);
  const bigSecret = `${"0".repeat(1_000_000)}${secret}`;
  assert.equal(sanitize(bigSecret), `${"0".repeat(1_000_000)}[REDACTED]`);

  const pad = "0".repeat(999_992);
  for (let i = 0; i < 70; i++) {
    const text = `${String(i).padStart(8, "0")}${pad}`;
    assert.equal(sanitize(text), text);
  }
  assert.equal(sanitize('{\n  "ok": 1\n}'), '{"ok":1}');
  assert.equal(sanitize(`after rollover ${secret}`), "after rollover [REDACTED]");
});

function assertNotInMemory(memory, forbidden) {
  for (const needle of forbidden) {
    assert.equal(memory.has(needle), false, `memory.has(${needle})`);
    for (const [key, value] of memory.entries()) {
      assert.equal(key.includes(needle), false, `memory key leaked ${needle}`);
      assert.equal(value.includes(needle), false, `memory value leaked ${needle}`);
    }
  }
}

test("fragments from masked texts and private object entries never enter memory", () => {
  // Assembled from two parts so the secret scan does not mistake made-up values for real credentials.
  const dqVal = "canary2761-" + "doubleQuoted";
  const sqVal = "canary2761-" + "singleQuoted";
  const bareVal = "canary2761-" + "unquotedVal";
  const proseObjVal = "canary2761-" + "proseJsonVal";
  const docObjVal = "canary2761-" + "docJsonVal";
  const nestedStrVal = "canary2761-" + "nestedJsonVal";
  const privNameVal = "canary2761-" + "privNameVal";
  const privEntryVal = "canary2761-" + "privEntryVal";
  const fieldVal = "canary2761-" + "fieldVal";
  const pemBegin = "-----BEGIN " + "PRIVATE KEY-----";
  const pemEnd = "-----END " + "PRIVATE KEY-----";
  const pemVal = "canary2761-" + "pemBlockVal";
  const quotedConfigVal = "canary2761-" + "quotedConfig";

  const memory = new SafeTextCache();
  const sanitize = createStoragePolicy({ secrets: [quotedConfigVal], memory });

  const textCases = [
    {
      label: "prose double-quoted assignment",
      input: `login password="${dqVal}"`,
      expected: 'login password="[REDACTED]"',
      forbidden: [dqVal],
    },
    {
      label: "prose single-quoted assignment",
      input: `login password='${sqVal}'`,
      expected: 'login password="[REDACTED]"',
      forbidden: [sqVal],
    },
    {
      label: "prose unquoted assignment",
      input: `login password=${bareVal}`,
      expected: 'login password="[REDACTED]"',
      forbidden: [bareVal],
    },
    {
      label: "JSON object inside prose",
      input: `Header ${JSON.stringify({ password: proseObjVal, note: `password="${proseObjVal}"`, public: "kept" })} Footer`,
      expected: `Header ${JSON.stringify({ password: "[REDACTED]", note: 'password="[REDACTED]"', public: "kept" })} Footer`,
      forbidden: [proseObjVal],
    },
    {
      label: "complete JSON document as text",
      input: JSON.stringify({ password: docObjVal, note: `password="${docObjVal}"`, public: "kept" }),
      expected: JSON.stringify({ password: "[REDACTED]", note: 'password="[REDACTED]"', public: "kept" }),
      forbidden: [docObjVal],
    },
    {
      label: "escaped JSON string inside JSON string",
      input: JSON.stringify(JSON.stringify(`password="${nestedStrVal}"`)),
      expected: JSON.stringify(JSON.stringify('password="[REDACTED]"')),
      forbidden: [nestedStrVal],
    },
    {
      label: "configured credential inside quoted string",
      input: `quote "${quotedConfigVal}"`,
      expected: 'quote "[REDACTED]"',
      forbidden: [quotedConfigVal],
    },
  ];

  for (const { label, input, expected, forbidden } of textCases) {
    for (let pass = 1; pass <= 2; pass++) {
      const output = sanitize(input);
      assert.equal(output, expected, `${label} pass ${pass}`);
      for (const needle of forbidden) assert.equal(output.includes(needle), false, `${label} pass ${pass}`);
      assertNotInMemory(memory, forbidden);
    }
  }
  assert.equal(memory.size, 0);

  const objectCases = [
    {
      label: "object with private property key",
      input: { [`password="${privNameVal}"`]: privEntryVal, public: "kept" },
      expected: { "[REDACTED]": "[REDACTED]", public: "kept" },
      forbidden: [privNameVal, privEntryVal],
    },
    {
      label: "object with secret property key",
      input: { password: fieldVal, public: "kept" },
      expected: { password: "[REDACTED]", public: "kept" },
      forbidden: [fieldVal],
    },
    {
      label: "object with private key block",
      input: { pem: `${pemBegin}\n${pemVal}\n${pemEnd}`, public: "kept" },
      expected: { pem: "[REDACTED PRIVATE KEY]", public: "kept" },
      forbidden: [pemVal, pemBegin],
    },
  ];

  const allForbidden = [...textCases, ...objectCases].flatMap((entry) => entry.forbidden);
  for (const { label, input, expected, forbidden } of objectCases) {
    for (let pass = 1; pass <= 2; pass++) {
      const output = sanitize(input);
      assert.deepEqual(output, expected, `${label} pass ${pass}`);
      assertNotInMemory(memory, forbidden);
    }
  }
  assertNotInMemory(memory, allForbidden);
});

test("harmless complete texts, object fields, and texts after an error are remembered", () => {
  const memory = new SafeTextCache();
  const sanitize = createStoragePolicy({ memory });

  const plainText = "Harmless complete text 2761";
  const fieldText = "Harmless object field 2761";
  const arrayText = "Harmless array entry 2761";

  assert.equal(sanitize(plainText), plainText);
  assert.deepEqual(sanitize({ note: fieldText, items: [arrayText] }), { note: fieldText, items: [arrayText] });

  assert.equal(memory.has(plainText), true);
  assert.equal(memory.has(fieldText), true);
  assert.equal(memory.has(arrayText), true);
  const remembered = new Map(memory.entries());
  assert.equal(remembered.get(plainText), plainText);
  assert.equal(remembered.get(fieldText), fieldText);
  assert.equal(remembered.get(arrayText), arrayText);

  const errorMemory = new SafeTextCache();
  const errorSanitize = createStoragePolicy({ memory: errorMemory });
  const collision = '{"password=a":1,"password=b":2}';
  assert.throws(() => errorSanitize(collision), { code: "CREDENTIAL_KEY_COLLISION" });
  assert.equal(errorMemory.size, 0);

  const afterError = "Complete text remembered after collision";
  assert.equal(errorSanitize(afterError), afterError);
  assert.equal(errorMemory.has(afterError), true);
  assert.deepEqual([...errorMemory.entries()], [[afterError, afterError]]);
});
