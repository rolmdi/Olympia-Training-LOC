CREATE TABLE IF NOT EXISTS daily_question_sets (
  day TEXT PRIMARY KEY NOT NULL,
  questions TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_profiles (
  player TEXT PRIMARY KEY NOT NULL,
  username TEXT,
  username_key TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS daily_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL REFERENCES daily_profiles(player),
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS daily_sessions_expiry ON daily_sessions(expires_at);
