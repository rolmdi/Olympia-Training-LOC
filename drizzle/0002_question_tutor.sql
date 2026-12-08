CREATE TABLE IF NOT EXISTS tutor_explanations (
  cache_key TEXT PRIMARY KEY,
  explanation TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tutor_quota (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  day INTEGER NOT NULL,
  minute INTEGER NOT NULL,
  daily_calls INTEGER NOT NULL,
  minute_calls INTEGER NOT NULL
);
