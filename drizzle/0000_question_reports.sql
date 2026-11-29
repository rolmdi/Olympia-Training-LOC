CREATE TABLE question_reports (
  report_number INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  submitted_at TEXT NOT NULL,
  game_mode TEXT NOT NULL,
  question TEXT NOT NULL,
  player_answer TEXT NOT NULL,
  correct_answer TEXT NOT NULL,
  awarded_points INTEGER NOT NULL,
  reason TEXT NOT NULL,
  suggestion TEXT NOT NULL
);
