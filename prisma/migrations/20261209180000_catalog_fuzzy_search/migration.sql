CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "Product_name_trigram_search_idx"
  ON "Product"
  USING GIN (lower("name") gin_trgm_ops);
