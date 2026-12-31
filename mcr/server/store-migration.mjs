import { parseStorageJson } from "./storage-json.mjs";
// One resumable legacy import. Originals remain untouched; every committed chunk records its cursor.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { regular, StoreError } from "./database.mjs";

export const LEGACY_FILES = ["latest.json", "events.jsonl", "seen.json", "sources.json", "retention.json", "history.json"];
const CHUNK = 100;
function readUtf8(path) {
  const bytes = readFileSync(path);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new StoreError("IMPORT_UTF8"); }
}
function backupText(store, file, text) {
  if (file === "events.jsonl") {
    // Frame before masking. A malformed assignment may consume the rest of its
    // own line, but must never consume a neighbouring JSON record.
    return text.split(/(\r?\n)/).map((line, index) => {
      if (index % 2 || !line) return line;
      let parsed;
      try { parsed = parseStorageJson(line); } catch (error) { if (!(error instanceof SyntaxError)) throw error; return store.safe(line); }
      const safe = store.safeSource(parsed);
      return JSON.stringify(safe);
    }).join("");
  } else {
    let parsed;
    try { parsed = parseStorageJson(text); } catch { throw new StoreError("IMPORT_JSON"); }
    if (file === "seen.json") {
      if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== "string" || store.safe(id) !== id)) throw new StoreError("IDENTITY");
    }
    if (file === "sources.json" && Object.keys(parsed ?? {}).some((id) => store.safe(id) !== id)) throw new StoreError("IDENTITY");
    store.safeSource(parsed);
  }
  return store.safe(text);
}
export function importLegacy(store) {
  const { db, jail } = store;
  const progress = (name) => db.prepare("SELECT * FROM import_progress WHERE name=?").get(name);
  if (progress("legacy")?.complete) return;
  const snapshotNames = lstatSync(jail.path("snapshots"), { throwIfNoEntry: false })
    ? readdirSync(jail.path("snapshots")).filter((name) => /^\d+\.json$/.test(name)).sort((a, b) => parseInt(a) - parseInt(b)) : [];
  const files = [...LEGACY_FILES.filter((name) => regular(jail, name)), ...snapshotNames.map((name) => join("snapshots", name))];
  if (!progress("legacy")) store.write(() => db.prepare("INSERT INTO import_progress(name,complete,backup) VALUES('legacy',?,?)").run(Number(files.length === 0), files.length ? `legacy-backup-${Date.now()}` : null));
  if (progress("legacy").complete) return;
  const folder = progress("legacy").backup;
  if (!/^legacy-backup-\d+$/.test(folder)) throw new StoreError("IMPORT_PATH");
  jail.mkdirs(join(folder, "snapshots"));
  if (!progress("backup")?.complete) {
    for (const file of files) {
      regular(jail, file);
      const target = join(folder, file);
      regular(jail, target);
      const text = readUtf8(jail.path(file));
      jail.replace(target, backupText(store, file, text));
    }
    store.write(() => db.prepare("INSERT OR REPLACE INTO import_progress(name,complete) VALUES('backup',1)").run());
  }
  const read = (name, fallback) => {
    const path = join(folder, name);
    if (!regular(jail, path)) return fallback;
    const text = readUtf8(jail.path(path));
    // Resume may use a backup created under an earlier credential policy.
    // Revalidate identities without rewriting that existing private input.
    backupText(store, name, text);
    return parseStorageJson(text);
  };
  const chunked = (name, rows, insert) => {
    if (progress(name)?.complete) return;
    let cursor = progress(name)?.cursor ?? 0;
    do {
      const end = Math.min(cursor + CHUNK, rows.length);
      store.write(() => {
        for (let i = cursor; i < end; i++) insert(rows[i]);
        db.prepare("INSERT OR REPLACE INTO import_progress(name,cursor,complete) VALUES(?,?,?)").run(name, end, Number(end === rows.length));
      });
      cursor = end;
    } while (cursor < rows.length);
  };
  const snapshots = readdirSync(jail.path(join(folder, "snapshots"))).filter((name) => /^\d+\.json$/.test(name)).sort((a, b) => parseInt(a) - parseInt(b));
  chunked("snapshots", snapshots, (name) => {
    const snapshot = read(join("snapshots", name));
    if (snapshot.revision !== parseInt(name)) throw new StoreError("IMPORT_REVISION");
    store.insertSnapshot(snapshot, lstatSync(jail.path(join("snapshots", name))).mtimeMs, true);
  });
  const eventPath = join(folder, "events.jsonl");
  const eventText = regular(jail, eventPath) ? readUtf8(jail.path(eventPath)) : "";
  backupText(store, "events.jsonl", eventText);
  const events = eventText.split("\n").filter(Boolean).flatMap((line) => {
    try { return [parseStorageJson(line)]; } catch { return []; } // Legacy rotation already tolerated incomplete lines.
  });
  chunked("events", events, (event) => store.insertEvent(event));
  chunked("seen", read("seen.json", []), (id) => store.insertSeen(id));
  chunked("sources", Object.entries(read("sources.json", {})), ([id, saved]) => store.insertSource(id, saved, true));
  chunked("source_records", Object.entries(read("sources.json", {})).flatMap(([id, saved]) => store.sourceRows(id, saved)), (row) => {
    db.prepare("INSERT OR IGNORE INTO source_records VALUES(?,?,?,?,?,?)").run(...row);
  });
  chunked("history", read("history.json", []).filter((e) => Number.isInteger(e?.revision) && e.summary && typeof e.published_at === "string"), (entry) => store.insertHistory(entry));
  store.write(() => {
    const latest = read("latest.json", {}), retention = read("retention.json", {});
    const highest = Math.max(latest.revision ?? 0, 0, ...snapshots.map((name) => parseInt(name)));
    const current = db.prepare("SELECT revision FROM snapshots WHERE revision=?").get(latest.revision ?? highest)?.revision ?? null;
    db.prepare("UPDATE store_state SET highest_revision=max(highest_revision,?), current_revision=coalesce(current_revision,?), events_rotated_total=max(events_rotated_total,?) WHERE id=1").run(highest, current, retention.events_rotated_total ?? 0);
    db.prepare("UPDATE import_progress SET complete=1 WHERE name='legacy'").run();
  });
}
