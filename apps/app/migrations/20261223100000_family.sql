ALTER TABLE items ADD COLUMN family TEXT;
ALTER TABLE items ADD COLUMN whom TEXT CHECK (whom IS NULL OR family IS NOT NULL);
CREATE INDEX items_family ON items (family) WHERE family IS NOT NULL;
