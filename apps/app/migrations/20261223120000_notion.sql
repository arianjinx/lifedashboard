ALTER TABLE people ADD COLUMN notion_token TEXT;
ALTER TABLE people ADD COLUMN notion_until INTEGER NOT NULL DEFAULT 0;
CREATE TABLE notion_links (
  owner TEXT NOT NULL,
  source TEXT NOT NULL,
  page TEXT NOT NULL,
  item TEXT NOT NULL,
  item_was TEXT NOT NULL CHECK (json_valid(item_was)),
  page_was TEXT NOT NULL CHECK (json_valid(page_was)),
  PRIMARY KEY (owner, page),
  UNIQUE (owner, source, item)
) STRICT;
