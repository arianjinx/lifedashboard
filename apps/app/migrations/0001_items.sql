CREATE TABLE items (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
  area TEXT NOT NULL CHECK (area IN ('do', 'buy', 'routine', 'dont', 'idea', 'journal')),
  priority TEXT NOT NULL CHECK (priority IN ('open', 'low', 'medium', 'high')),
  created INTEGER NOT NULL,
  cleared INTEGER
) STRICT;

CREATE INDEX items_open ON items (owner, created) WHERE cleared IS NULL;
CREATE INDEX items_cleared ON items (owner, cleared) WHERE cleared IS NOT NULL;
