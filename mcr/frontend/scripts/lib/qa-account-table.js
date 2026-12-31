// Pure row model for one environment's QA accounts view and cross-environment address lookup.

const ROLE_ORDER = [
  ["ROLE_ADMIN", "Administrator"],
  ["ROLE_EDITORIAL", "Editorial"],
  ["ROLE_CONTACT", "Contact requests"],
];

const ENVIRONMENT_ORDER = ["local-native", "local-docker", "dev", "stage"];

const ROLE_INFO = new Map(ROLE_ORDER.map(([role, who], rank) => [role, { who, rank }]));
const ENV_RANK = new Map(ENVIRONMENT_ORDER.map((environment, rank) => [environment, rank]));
const isMailbox = (account) => typeof account?.label === "string" && account.label.startsWith("IMAP mailbox");
const lookupRole = (value) => (typeof value === "string" ? ROLE_INFO.get(value.trim().toUpperCase()) : undefined);
const roleInfo = (account) => lookupRole(account?.role) ?? lookupRole(account?.label);
const normalizeAddress = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");

export function accountTable(accounts = []) {
  const websiteRows = [];
  const rawMailboxes = [];

  for (const account of accounts) {
    if (isMailbox(account)) {
      rawMailboxes.push(account);
      continue;
    }
    const info = roleInfo(account);
    websiteRows.push({
      who: info ? info.who : account.label,
      username: account.username,
      account,
      rank: info ? info.rank : ROLE_ORDER.length,
      index: websiteRows.length,
    });
  }

  websiteRows.sort((a, b) => (a.rank - b.rank) || (a.index - b.index));

  const ownerByAddress = new Map();
  for (const row of websiteRows) {
    const key = normalizeAddress(row.username);
    if (key && !ownerByAddress.has(key)) ownerByAddress.set(key, row);
  }

  const mailboxRows = rawMailboxes.map((account, index) => {
    const owner = ownerByAddress.get(normalizeAddress(account.username));
    return {
      who: owner ? owner.who : "Shared mailbox",
      username: account.username,
      account,
      rank: owner ? owner.rank : ROLE_ORDER.length + 1,
      ownerIndex: owner ? owner.index : index,
      index,
    };
  });

  mailboxRows.sort((a, b) => (a.rank - b.rank) || (a.ownerIndex - b.ownerIndex) || (a.index - b.index));

  return {
    website: websiteRows.map(({ who, username, account }) => ({ who, username, account })),
    mailboxes: mailboxRows.map(({ who, username, account }) => ({ who, username, account })),
  };
}

export function sharedAddressEnvironments(account, allAccounts = []) {
  if (!account || isMailbox(account)) return [];
  const target = normalizeAddress(account.username);
  if (!target) return [];

  const others = new Map();
  for (const candidate of allAccounts) {
    if (!candidate || isMailbox(candidate)) continue;
    const environment = candidate.environment;
    if (typeof environment !== "string" || !environment || environment === account.environment) continue;
    if (normalizeAddress(candidate.username) !== target) continue;
    if (!others.has(environment)) others.set(environment, others.size);
  }

  return [...others.entries()]
    .sort(([envA, indexA], [envB, indexB]) =>
      ((ENV_RANK.get(envA) ?? ENVIRONMENT_ORDER.length) - (ENV_RANK.get(envB) ?? ENVIRONMENT_ORDER.length)) || (indexA - indexB),
    )
    .map(([environment]) => environment);
}
