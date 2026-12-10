-- Drop redundant non-unique index (replaced by unique index)
DROP INDEX IF EXISTS "stock_batches_product_id_lot_number_location_id_idx";

-- Enforce uniqueness of (product_id, lot_number, location_id) at PostgreSQL level
CREATE UNIQUE INDEX IF NOT EXISTS "stock_batches_product_id_lot_number_location_id_key"
  ON "stock_batches"("product_id", "lot_number", "location_id");

-- Enforce non-negative stock quantity at PostgreSQL level
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stock_batches_current_quantity_non_negative'
  ) THEN
    ALTER TABLE "stock_batches"
      ADD CONSTRAINT "stock_batches_current_quantity_non_negative"
      CHECK ("current_quantity" >= 0);
  END IF;
END $$;
