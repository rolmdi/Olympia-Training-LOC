CREATE TABLE IF NOT EXISTS daily_attempts (
  day TEXT NOT NULL,
  player TEXT NOT NULL,
  browser_id TEXT NOT NULL,
  deadline INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  incidents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished', 'void')),
  PRIMARY KEY(day, player)
);

CREATE INDEX IF NOT EXISTS daily_attempts_player ON daily_attempts(player, status);
