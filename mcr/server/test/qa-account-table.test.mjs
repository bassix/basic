import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { accountTable, sharedAddressEnvironments } from "../../frontend/scripts/lib/qa-account-table.js";

const account = (id, label, username, role = "ROLE_USER", environment = "stage") => ({
  id,
  environment,
  label,
  username,
  role,
});

describe("accountTable", () => {
  test("returns separate website and mailbox lists, ordering known roles first and naming mailboxes by person", () => {
    const { website, mailboxes } = accountTable([
      account("mb-contact", "IMAP mailbox (Contact)", "contact@example.test", "IMAP"),
      account("mb-shared", "IMAP mailbox (Shared)", "shared@example.test", "IMAP"),
      account("contact", "Contact sign-in", "contact@example.test", "ROLE_CONTACT"),
      account("mb-admin", "IMAP mailbox (Admin)", "admin@example.test", "IMAP"),
      account("editorial", "Editorial sign-in", "editorial@example.test", "ROLE_EDITORIAL"),
      account("admin", "Admin sign-in", "admin@example.test", "ROLE_ADMIN"),
      account("mb-editorial", "IMAP mailbox (Editorial)", "editorial@example.test", "IMAP"),
    ]);

    assert.deepEqual(
      website.map(({ who, username, account: item }) => [who, username, item.id]),
      [
        ["Administrator", "admin@example.test", "admin"],
        ["Editorial", "editorial@example.test", "editorial"],
        ["Contact requests", "contact@example.test", "contact"],
      ],
    );
    assert.deepEqual(
      mailboxes.map(({ who, username, account: item }) => [who, username, item.id]),
      [
        ["Administrator", "admin@example.test", "mb-admin"],
        ["Editorial", "editorial@example.test", "mb-editorial"],
        ["Contact requests", "contact@example.test", "mb-contact"],
        ["Shared mailbox", "shared@example.test", "mb-shared"],
      ],
    );
  });

  test("places standalone mailboxes in the mailbox list with label Shared mailbox", () => {
    const { website, mailboxes } = accountTable([
      account("mb-1", "IMAP mailbox (Info)", "info@example.test", "IMAP"),
      account("mb-2", "IMAP mailbox (Alerts)", "alerts@example.test", "IMAP"),
    ]);

    assert.deepEqual(website, []);
    assert.deepEqual(
      mailboxes.map(({ who, username, account: item }) => [who, username, item.id]),
      [
        ["Shared mailbox", "info@example.test", "mb-1"],
        ["Shared mailbox", "alerts@example.test", "mb-2"],
      ],
    );
  });

  test("uses the account label for unknown roles after known roles and names matching mailboxes after them", () => {
    const { website, mailboxes } = accountTable([
      account("mb-shared", "IMAP mailbox (Shared)", "shared@example.test", "IMAP"),
      account("mb-reviewer", "IMAP mailbox (Reviewer)", "review@example.test", "IMAP"),
      account("auditor", "Audit viewer", "audit@example.test", "ROLE_AUDITOR"),
      account("reviewer", "Content reviewer", "review@example.test", "ROLE_REVIEWER"),
      account("admin", "Admin sign-in", "admin@example.test", "ROLE_ADMIN"),
    ]);

    assert.deepEqual(
      website.map(({ who, account: item }) => [who, item.id]),
      [
        ["Administrator", "admin"],
        ["Audit viewer", "auditor"],
        ["Content reviewer", "reviewer"],
      ],
    );
    assert.deepEqual(
      mailboxes.map(({ who, account: item }) => [who, item.id]),
      [
        ["Content reviewer", "mb-reviewer"],
        ["Shared mailbox", "mb-shared"],
      ],
    );
  });

  test("keeps two sign-ins with the same address as two separate website rows", () => {
    const { website, mailboxes } = accountTable([
      account("sign-1", "Primary sign-in", "same@example.test", "ROLE_ADMIN"),
      account("sign-2", "Secondary sign-in", "same@example.test", "ROLE_CUSTOM"),
      account("mb-1", "IMAP mailbox (Primary)", "same@example.test", "IMAP"),
    ]);

    assert.deepEqual(
      website.map(({ who, username, account: item }) => [who, username, item.id]),
      [
        ["Administrator", "same@example.test", "sign-1"],
        ["Secondary sign-in", "same@example.test", "sign-2"],
      ],
    );
    assert.deepEqual(
      mailboxes.map(({ who, username, account: item }) => [who, username, item.id]),
      [
        ["Administrator", "same@example.test", "mb-1"],
      ],
    );
  });

  test("keeps a second mailbox with the same address as its own mailbox row named for that person", () => {
    const { website, mailboxes } = accountTable([
      account("admin", "Admin sign-in", "admin@example.test", "ROLE_ADMIN"),
      account("mb-1", "IMAP mailbox (Admin)", "admin@example.test", "IMAP"),
      account("mb-2", "IMAP mailbox (Admin backup)", "admin@example.test", "IMAP"),
    ]);

    assert.deepEqual(
      website.map(({ who, username, account: item }) => [who, username, item.id]),
      [
        ["Administrator", "admin@example.test", "admin"],
      ],
    );
    assert.deepEqual(
      mailboxes.map(({ who, username, account: item }) => [who, username, item.id]),
      [
        ["Administrator", "admin@example.test", "mb-1"],
        ["Administrator", "admin@example.test", "mb-2"],
      ],
    );
  });

  test("returns empty website and mailbox lists for empty input", () => {
    assert.deepEqual(accountTable([]), { website: [], mailboxes: [] });
    assert.deepEqual(accountTable(), { website: [], mailboxes: [] });
  });

  test("every account id appears exactly once across website and mailbox lists", () => {
    const input = [
      account("mb-extra", "IMAP mailbox (Admin 2)", "admin@example.test", "IMAP"),
      account("mb-shared", "IMAP mailbox (Shared)", "shared@example.test", "IMAP"),
      account("other-1", "Other 1", "dup@example.test", "ROLE_OTHER"),
      account("other-2", "Other 2", "dup@example.test", "ROLE_OTHER"),
      account("contact", "Contact sign-in", "contact@example.test", "ROLE_CONTACT"),
      account("mb-admin", "IMAP mailbox (Admin 1)", "admin@example.test", "IMAP"),
      account("admin", "Admin sign-in", "admin@example.test", "ROLE_ADMIN"),
      account("mb-dup", "IMAP mailbox (Dup)", "dup@example.test", "IMAP"),
      account("editorial", "Editorial sign-in", "editorial@example.test", "ROLE_EDITORIAL"),
    ];
    const { website, mailboxes } = accountTable(input);
    const seen = [...website, ...mailboxes].map((row) => row.account.id);
    assert.equal(seen.length, input.length);
    assert.equal(new Set(seen).size, input.length);
    assert.deepEqual([...seen].sort(), input.map(({ id }) => id).sort());
  });

  test("maps real QA account shapes to Administrator, Editorial, Contact requests and Shared mailbox in order", () => {
    const { website, mailboxes } = accountTable([
      { id: "mail-imap-stage", environment: "stage", label: "IMAP mailbox: Basic", username: "basic-stage", role: "Test mail: INBOX / Sent" },
      { id: "qa-contact-stage", environment: "stage", label: "ROLE_CONTACT", username: "qa-contact@example.org", role: "role_contact" },
      { id: "mail-imap-editorial", environment: "stage", label: "IMAP mailbox: Editorial", username: "qa-editorial@example.org", role: "Test mail: INBOX / Sent" },
      { id: "qa-editorial-stage", environment: "stage", label: "ROLE_EDITORIAL", username: "qa-editorial@example.org", role: "role_editorial" },
      { id: "mail-imap-admin", environment: "stage", label: "IMAP mailbox: Admin", username: "qa-admin@example.org", role: "Test mail: INBOX / Sent" },
      { id: "qa-0575b2e265d54f5c", environment: "stage", label: "ROLE_ADMIN", username: "qa-admin@example.org", role: "role_admin" },
      { id: "mail-imap-contact", environment: "stage", label: "IMAP mailbox: Contact", username: "qa-contact@example.org", role: "Test mail: INBOX / Sent" },
    ]);

    assert.deepEqual(
      website.map(({ who, username, account: item }) => [who, username, item.id]),
      [
        ["Administrator", "qa-admin@example.org", "qa-0575b2e265d54f5c"],
        ["Editorial", "qa-editorial@example.org", "qa-editorial-stage"],
        ["Contact requests", "qa-contact@example.org", "qa-contact-stage"],
      ],
    );
    assert.deepEqual(
      mailboxes.map(({ who, username, account: item }) => [who, username, item.id]),
      [
        ["Administrator", "qa-admin@example.org", "mail-imap-admin"],
        ["Editorial", "qa-editorial@example.org", "mail-imap-editorial"],
        ["Contact requests", "qa-contact@example.org", "mail-imap-contact"],
        ["Shared mailbox", "basic-stage", "mail-imap-stage"],
      ],
    );
  });

  test("resolves known roles from either role or label in upper and lower case", () => {
    const byLowerRole = accountTable([
      account("contact", "Contact sign-in", "contact@example.org", "role_contact"),
      account("editorial", "Editorial sign-in", "editorial@example.org", "role_editorial"),
      account("admin", "Admin sign-in", "admin@example.org", "role_admin"),
    ]);
    const byUpperLabel = accountTable([
      account("contact", "ROLE_CONTACT", "contact@example.org", "Website"),
      account("editorial", "ROLE_EDITORIAL", "editorial@example.org", "Website"),
      account("admin", "ROLE_ADMIN", "admin@example.org", "Website"),
    ]);
    const byLowerLabel = accountTable([
      account("contact", "role_contact", "contact@example.org", "Website"),
      account("editorial", "role_editorial", "editorial@example.org", "Website"),
      account("admin", "role_admin", "admin@example.org", "Website"),
    ]);

    const expected = ["Administrator", "Editorial", "Contact requests"];
    assert.deepEqual(byLowerRole.website.map(({ who }) => who), expected);
    assert.deepEqual(byUpperLabel.website.map(({ who }) => who), expected);
    assert.deepEqual(byLowerLabel.website.map(({ who }) => who), expected);
  });

  test("matches mailbox owner addresses case-insensitively", () => {
    const { mailboxes } = accountTable([
      account("admin", "Admin sign-in", "admin@example.test", "ROLE_ADMIN"),
      account("mb-admin", "IMAP mailbox (Admin)", "ADMIN@EXAMPLE.TEST", "IMAP"),
    ]);

    assert.deepEqual(
      mailboxes.map(({ who, username, account: item }) => [who, username, item.id]),
      [["Administrator", "ADMIN@EXAMPLE.TEST", "mb-admin"]],
    );
  });
});

describe("sharedAddressEnvironments", () => {
  test("returns other environments that have a website account with the same address", () => {
    const stageAdmin = account("stage-admin", "ROLE_ADMIN", "qa-admin@example.org", "role_admin", "stage");
    const devAdmin = account("dev-admin", "ROLE_ADMIN", "qa-admin@example.org", "role_admin", "dev");
    const devEditorial = account("dev-editorial", "ROLE_EDITORIAL", "qa-editorial@example.org", "role_editorial", "dev");

    assert.deepEqual(sharedAddressEnvironments(stageAdmin, [stageAdmin, devAdmin, devEditorial]), ["dev"]);
    assert.deepEqual(sharedAddressEnvironments(devAdmin, [stageAdmin, devAdmin, devEditorial]), ["stage"]);
    assert.deepEqual(sharedAddressEnvironments(devEditorial, [stageAdmin, devAdmin, devEditorial]), []);
  });

  test("deduplicates environments, ignores mailboxes, matches case-insensitively and preserves canonical order", () => {
    const stageAdmin = account("stage-admin", "ROLE_ADMIN", "qa-admin@example.org", "role_admin", "stage");
    const all = [
      stageAdmin,
      account("stage-dup", "Backup", "qa-admin@example.org", "ROLE_CUSTOM", "stage"),
      account("dev-1", "ROLE_ADMIN", " QA-ADMIN@example.org ", "role_admin", "dev"),
      account("dev-2", "Second", "qa-admin@example.org", "ROLE_CUSTOM", "dev"),
      account("native-mailbox", "IMAP mailbox: Admin", "qa-admin@example.org", "IMAP", "local-native"),
      account("docker-admin", "ROLE_ADMIN", "qa-admin@example.org", "role_admin", "local-docker"),
    ];

    assert.deepEqual(sharedAddressEnvironments(stageAdmin, all), ["local-docker", "dev"]);
    assert.deepEqual(sharedAddressEnvironments(all[4], all), []);
  });

  test("returns an empty list for missing or empty addresses", () => {
    const empty = account("stage-empty", "ROLE_ADMIN", "   ", "role_admin", "stage");
    const otherEmpty = account("dev-empty", "ROLE_ADMIN", "", "role_admin", "dev");

    assert.deepEqual(sharedAddressEnvironments(empty, [empty, otherEmpty]), []);
    assert.deepEqual(sharedAddressEnvironments(null, [empty]), []);
  });
});
