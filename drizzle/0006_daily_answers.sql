CREATE TABLE IF NOT EXISTS daily_attempt_answers (
  day TEXT NOT NULL,
  player TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 9),
  question_id TEXT,
  subject TEXT,
  field TEXT,
  question TEXT NOT NULL,
  submitted_answer TEXT NOT NULL,
  correct_answer TEXT NOT NULL,
  answer_result TEXT NOT NULL CHECK (answer_result IN ('correct', 'incorrect', 'skipped')),
  answer_points INTEGER NOT NULL CHECK (answer_points IN (0, 10)),
  submitted_at TEXT NOT NULL,
  PRIMARY KEY(day, player, position),
  FOREIGN KEY(day, player) REFERENCES daily_attempts(day, player) ON DELETE CASCADE
);

CREATE VIEW IF NOT EXISTS daily_answer_overview AS
SELECT r.day,
       account.login_name,
       profile.username AS display_name,
       r.position + 1 AS question_number,
       r.question_id,
       r.subject,
       r.field,
       r.question,
       r.submitted_answer,
       r.correct_answer,
       r.answer_result,
       r.answer_points,
       CASE WHEN attempt.status = 'void' THEN 0 ELSE r.answer_points END AS counted_points,
       attempt.points AS attempt_points,
       CASE WHEN attempt.status = 'active' AND attempt.deadline <= unixepoch() * 1000
            THEN 'finished' ELSE attempt.status END AS attempt_status,
       r.submitted_at
FROM daily_attempt_answers r
JOIN daily_attempts attempt ON attempt.day = r.day AND attempt.player = r.player
JOIN daily_accounts account ON account.player = r.player
LEFT JOIN daily_profiles profile ON profile.player = r.player;
