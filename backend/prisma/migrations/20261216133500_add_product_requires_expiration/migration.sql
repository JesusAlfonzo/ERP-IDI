-- Add non-destructive perishability flag to products (default true to protect existing supplies/reagents)
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "requires_expiration" BOOLEAN NOT NULL DEFAULT true;
