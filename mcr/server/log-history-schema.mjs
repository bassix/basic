// Applied by an ordered database migration; recent snapshot/feed retention never prunes this archive.
export const LOG_HISTORY_SCHEMA = String.raw`
  CREATE TABLE log_history_state(
    id INTEGER PRIMARY KEY CHECK(id=1), parser_version INTEGER NOT NULL DEFAULT 1,
    manifest TEXT, cursor INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
    complete INTEGER NOT NULL DEFAULT 0, started_at TEXT, backfilled_at TEXT,
    generation INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO log_history_state(id) VALUES(1);
  CREATE TABLE log_history_events(
    id TEXT PRIMARY KEY, at TEXT NOT NULL, epoch_ms INTEGER NOT NULL, day TEXT NOT NULL,
    agent TEXT NOT NULL, sender TEXT NOT NULL, recipient TEXT, model TEXT,
    kind TEXT, issue INTEGER, session TEXT, thread TEXT, pr INTEGER, head_sha TEXT, role TEXT,
    tokens TEXT, counted INTEGER, answer INTEGER NOT NULL, prompt INTEGER NOT NULL,
    client_prompt INTEGER NOT NULL, legacy INTEGER NOT NULL, supersedes TEXT, identity_key TEXT,
    active INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX log_history_day ON log_history_events(day,agent,active);
  CREATE INDEX log_history_active ON log_history_events(active,id);
  CREATE INDEX log_history_issue ON log_history_events(issue,epoch_ms,id);
  CREATE INDEX log_history_time ON log_history_events(active,epoch_ms,agent);
  CREATE INDEX log_history_agent_time ON log_history_events(active,agent,epoch_ms,id);
  CREATE INDEX log_history_issue_time ON log_history_events(active,issue,epoch_ms,id);
  CREATE INDEX log_history_supersedes ON log_history_events(supersedes);
  CREATE INDEX log_history_identity ON log_history_events(identity_key,active);
  CREATE TABLE log_history_files(
    name TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, event_id TEXT REFERENCES log_history_events(id),
    reason TEXT, legacy INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX log_history_file_event ON log_history_files(event_id,name);
  CREATE TABLE log_history_rollups(
    day TEXT NOT NULL, agent TEXT NOT NULL, events INTEGER NOT NULL,
    prompts INTEGER NOT NULL, client_prompts INTEGER NOT NULL,
    measured INTEGER NOT NULL, missing INTEGER NOT NULL, counted INTEGER,
    input INTEGER, output INTEGER, cache_read INTEGER, cache_creation INTEGER,
    cached_input INTEGER, reasoning_output INTEGER, total INTEGER,
    PRIMARY KEY(day,agent)
  );
`;
