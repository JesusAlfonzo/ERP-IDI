-- Non-destructive migration: add current_balance to bank_accounts and composite indexes on bank_account_movements
ALTER TABLE "bank_accounts"
ADD COLUMN IF NOT EXISTS "current_balance" DECIMAL(18, 2) NOT NULL DEFAULT 0.00;

CREATE INDEX IF NOT EXISTS "bank_account_movements_bank_account_id_movement_date_idx"
ON "bank_account_movements"("bank_account_id", "movement_date");

CREATE INDEX IF NOT EXISTS "bank_account_movements_bank_account_id_created_at_idx"
ON "bank_account_movements"("bank_account_id", "created_at");
