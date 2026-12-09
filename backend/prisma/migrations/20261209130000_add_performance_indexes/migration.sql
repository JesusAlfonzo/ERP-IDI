-- Non-destructive performance indexes for FEFO, Kardex, Notifications, and Orders
CREATE INDEX IF NOT EXISTS "orders_status_created_at_idx" ON "orders"("status", "created_at");
CREATE INDEX IF NOT EXISTS "orders_supplier_id_idx" ON "orders"("supplier_id");

CREATE INDEX IF NOT EXISTS "purchase_requisitions_created_by_id_status_updated_at_idx" ON "purchase_requisitions"("created_by_id", "status", "updated_at");
CREATE INDEX IF NOT EXISTS "purchase_requisitions_status_updated_at_idx" ON "purchase_requisitions"("status", "updated_at");

CREATE INDEX IF NOT EXISTS "stock_batches_product_id_status_expiration_date_idx" ON "stock_batches"("product_id", "status", "expiration_date");
CREATE INDEX IF NOT EXISTS "stock_batches_status_expiration_date_idx" ON "stock_batches"("status", "expiration_date");

CREATE INDEX IF NOT EXISTS "stock_movements_created_at_idx" ON "stock_movements"("created_at");
CREATE INDEX IF NOT EXISTS "stock_movements_type_created_at_idx" ON "stock_movements"("type", "created_at");

CREATE INDEX IF NOT EXISTS "requests_user_id_status_updated_at_idx" ON "requests"("user_id", "status", "updated_at");
CREATE INDEX IF NOT EXISTS "requests_status_updated_at_idx" ON "requests"("status", "updated_at");
