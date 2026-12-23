ALTER TABLE items ADD COLUMN level TEXT CHECK (level IN ('easy', 'normal', 'hard'));
CREATE TABLE people (
  owner TEXT PRIMARY KEY,
  goals TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(goals)),
  ai_key TEXT,
  sort_day INTEGER NOT NULL DEFAULT 0,
  sorts INTEGER NOT NULL DEFAULT 0
) STRICT;
