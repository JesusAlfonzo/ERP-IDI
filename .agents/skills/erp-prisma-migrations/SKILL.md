---
name: erp-prisma-migrations
description: >-
  Use this skill when modifying backend/prisma/schema.prisma, adding PostgreSQL
  indexes, or creating database migrations in ERP-IDI. Enforces non-destructive
  migrations, BigInt/Decimal conventions, and safe Prisma Client regeneration.
---

# ERP-IDI Prisma Schema & Migrations Workflow

Follow these rules whenever changing `backend/prisma/schema.prisma` or creating SQL migrations.

## Schema Conventions

- **IDs:** High-volume transactional tables (`Order`, `Request`, `StockBatch`, `StockMovement`, `Product`, etc.) use `BigInt @id @default(autoincrement())`. Master/small lookup tables use `Int`.
- **Money & Quantities:** Always use `@db.Decimal(18, 2)` for currency totals, `@db.Decimal(18, 4)` for unit costs/rates, and `@db.Decimal(12, 2)` for stock quantities. Never use `Float` for financial data.
- **Dates:** Use `@db.Date` for calendar-only fields (`expirationDate`, `effectiveDate`) and normalize inputs to UTC midnight (`YYYY-MM-DDT00:00:00.000Z`).
- **Snake_case DB mapping:** Always add `@map("snake_case")` on camelCase fields and `@@map("plural_table_name")` on models.
- **Indexes:** Add composite `@@index([...])` for any new query filtering/sorting on `status`, `createdAt`, `updatedAt`, `expirationDate`, or foreign keys.

## Creating & Applying Safe Migrations

1. Prefer non-destructive SQL migrations (`CREATE INDEX IF NOT EXISTS`, `ADD COLUMN ... DEFAULT ...`) in `backend/prisma/migrations/<YYYYMMDDHHMMSS>_<name>/migration.sql`.
2. Apply migrations to PostgreSQL:
   ```powershell
   pnpm --filter backend exec prisma migrate deploy
   ```
3. Regenerate Prisma Client (if models/fields changed):
   ```powershell
   pnpm --filter backend db:generate
   ```
   > Note on Windows: if `prisma generate` fails with `EPERM` on `query_engine-windows.dll.node`, stop any running `tsx watch` / Node backend process holding the DLL and retry.

## Verification

1. `pnpm --filter backend exec prisma validate`
2. `pnpm --filter backend build`
