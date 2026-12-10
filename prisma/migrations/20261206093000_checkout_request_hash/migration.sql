ALTER TABLE "OrderGroup"
  ADD COLUMN "checkoutRequestHash" VARCHAR(64)
  CHECK ("checkoutRequestHash" IS NULL OR "checkoutRequestHash" ~ '^[0-9a-f]{64}$');
