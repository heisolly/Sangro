CREATE INDEX "Product_full_text_search_idx"
  ON "Product"
  USING GIN (
    to_tsvector(
      'simple'::regconfig,
      coalesce("name", '') || ' ' || coalesce("description", '')
    )
  );
