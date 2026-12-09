CREATE TABLE IF NOT EXISTS daily_accounts (
  login_name TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_iterations INTEGER NOT NULL
);
