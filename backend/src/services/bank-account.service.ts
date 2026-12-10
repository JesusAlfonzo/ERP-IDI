import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import {
  normalizeAccountNumber,
  parseEndDateUtc,
  parseStartDateUtc,
} from '../schemas/bank-account.schema.js';

function createHttpError(
  statusCode: number,
  message: string,
  status?: string
): Error {
  const err = new Error(message) as Error & {
    statusCode?: number;
    status?: string;
  };
  err.statusCode = statusCode;
  if (status) err.status = status;
  return err;
}

function toDecimal2(value: Prisma.Decimal | number | string): Prisma.Decimal {
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function normalizeCurrencyCode(raw: string): string {
  const code = raw.trim().toUpperCase();
  return code === 'VES' ? 'VED' : code;
}

async function lockBankAccountRow(
  tx: Prisma.TransactionClient,
  id: number
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM bank_accounts WHERE id = ${id} FOR UPDATE`;
}

async function assertUniqueAccountNumber(
  tx: Prisma.TransactionClient,
  accountNumber: string | null | undefined,
  excludeId?: number
): Promise<void> {
  if (!accountNumber || accountNumber.trim() === '') {
    return;
  }

  const normalized = normalizeAccountNumber(accountNumber);
  if (!normalized) {
    return;
  }

  // Serializar concurrencia de creación/edición con el mismo número normalizado
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(730201, hashtext(${normalized}))`;

  const duplicates = await tx.$queryRaw<Array<{ id: number; bank_name: string }>>`
    SELECT id, bank_name
    FROM bank_accounts
    WHERE account_number IS NOT NULL
      AND upper(regexp_replace(account_number, '[^0-9A-Za-z]', '', 'g')) = ${normalized}
      ${excludeId !== undefined ? Prisma.sql`AND id <> ${excludeId}` : Prisma.empty}
    LIMIT 1
  `;

  if (duplicates.length > 0) {
    throw createHttpError(
      409,
      `Ya existe una cuenta bancaria registrada con el número "${accountNumber.trim()}" (${duplicates[0]!.bank_name}).`,
      'CONFLICT'
    );
  }
}

async function countAccountDependencies(
  tx: Prisma.TransactionClient,
  id: number
): Promise<{
  orderPayments: number;
  directPayments: number;
  treasuryPaymentLines: number;
  movements: number;
  total: number;
}> {
  const [orderPayments, directPayments, treasuryPaymentLines, movements] =
    await Promise.all([
      tx.orderPayment.count({ where: { sourceAccountId: id } }),
      tx.directPayment.count({ where: { sourceAccountId: id } }),
      tx.treasuryPaymentLine.count({ where: { sourceAccountId: id } }),
      tx.bankAccountMovement.count({ where: { bankAccountId: id } }),
    ]);

  return {
    orderPayments,
    directPayments,
    treasuryPaymentLines,
    movements,
    total: orderPayments + directPayments + treasuryPaymentLines + movements,
  };
}

export interface CreateBankAccountDTO {
  bankName: string;
  accountNumber?: string | null;
  type: string;
  currency: string;
  holderName: string;
  holderId: string;
  isActive?: boolean;
}

export interface UpdateBankAccountDTO {
  bankName?: string;
  accountNumber?: string | null;
  type?: string;
  currency?: string;
  holderName?: string;
  holderId?: string;
  isActive?: boolean;
}

export interface ListBankAccountsFilters {
  activeOnly?: boolean;
  currency?: string;
}

export interface ListBankAccountMovementsFilters {
  startDate?: string;
  endDate?: string;
  type?: 'INGRESO' | 'EGRESO' | 'REVERSO';
  limit?: number;
}

export interface CreateBankAccountMovementDTO {
  type: 'INGRESO' | 'EGRESO';
  amount: number;
  movementDate?: string;
  referenceNumber?: string | null;
  description: string;
  createdById: number;
}

const USER_BASIC_SELECT = {
  id: true,
  fullName: true,
  email: true,
  department: true,
};

export class BankAccountService {
  static async listAccounts(filters?: ListBankAccountsFilters | boolean) {
    const activeOnly =
      typeof filters === 'boolean' ? filters : Boolean(filters?.activeOnly);
    const currency =
      typeof filters === 'object' && filters?.currency
        ? normalizeCurrencyCode(filters.currency)
        : undefined;

    const where: Prisma.BankAccountWhereInput = {};
    if (activeOnly) where.isActive = true;
    if (currency) where.currency = currency;

    return prisma.bankAccount.findMany({
      where: Object.keys(where).length > 0 ? where : undefined,
      orderBy: { id: 'asc' },
    });
  }

  static async getAccountById(id: number) {
    return prisma.bankAccount.findUnique({
      where: { id },
      include: {
        payments: {
          take: 10,
          orderBy: { createdAt: 'desc' },
        },
      },
    });
  }

  static async createAccount(data: CreateBankAccountDTO) {
    const cleanAccountNumber = data.accountNumber
      ? data.accountNumber.trim()
      : null;

    return prisma.$transaction(async (tx) => {
      await assertUniqueAccountNumber(tx, cleanAccountNumber);

      return tx.bankAccount.create({
        data: {
          bankName: data.bankName.trim(),
          accountNumber: cleanAccountNumber,
          type: data.type.trim().toUpperCase(),
          currency: normalizeCurrencyCode(data.currency),
          holderName: data.holderName.trim(),
          holderId: data.holderId.trim(),
          isActive: data.isActive !== undefined ? data.isActive : true,
          currentBalance: new Prisma.Decimal(0),
        },
      });
    });
  }

  static async updateAccount(id: number, data: UpdateBankAccountDTO) {
    return prisma.$transaction(async (tx) => {
      await lockBankAccountRow(tx, id);

      const existing = await tx.bankAccount.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(404, 'Cuenta bancaria no encontrada', 'NOT_FOUND');
      }

      if (data.currency !== undefined) {
        const nextCurrency = normalizeCurrencyCode(data.currency);
        const currentCurrency = normalizeCurrencyCode(existing.currency);
        if (nextCurrency !== currentCurrency) {
          const deps = await countAccountDependencies(tx, id);
          if (deps.total > 0) {
            throw createHttpError(
              409,
              'No se puede cambiar la moneda de una cuenta bancaria que ya posee movimientos, pagos directos o liquidaciones asociadas.',
              'CONFLICT'
            );
          }
        }
      }

      const cleanAccountNumber =
        data.accountNumber !== undefined
          ? data.accountNumber
            ? data.accountNumber.trim()
            : null
          : undefined;

      if (cleanAccountNumber !== undefined && cleanAccountNumber !== null) {
        await assertUniqueAccountNumber(tx, cleanAccountNumber, id);
      }

      return tx.bankAccount.update({
        where: { id },
        data: {
          bankName: data.bankName !== undefined ? data.bankName.trim() : undefined,
          accountNumber: cleanAccountNumber,
          type:
            data.type !== undefined ? data.type.trim().toUpperCase() : undefined,
          currency:
            data.currency !== undefined
              ? normalizeCurrencyCode(data.currency)
              : undefined,
          holderName:
            data.holderName !== undefined ? data.holderName.trim() : undefined,
          holderId: data.holderId !== undefined ? data.holderId.trim() : undefined,
          isActive: data.isActive !== undefined ? data.isActive : undefined,
        },
      });
    });
  }

  static async deleteAccount(id: number) {
    return prisma.$transaction(async (tx) => {
      await lockBankAccountRow(tx, id);

      const existing = await tx.bankAccount.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(404, 'Cuenta bancaria no encontrada', 'NOT_FOUND');
      }

      const deps = await countAccountDependencies(tx, id);
      if (deps.total > 0) {
        throw createHttpError(
          409,
          'No se puede eliminar la cuenta bancaria porque tiene movimientos, pagos directos o liquidaciones asociadas. Desactívela mediante actualización (isActive: false) para preservar la integridad contable.',
          'CONFLICT'
        );
      }

      return tx.bankAccount.delete({
        where: { id },
      });
    });
  }

  static async listMovements(
    bankAccountId: number,
    filters?: ListBankAccountMovementsFilters
  ) {
    const account = await prisma.bankAccount.findUnique({
      where: { id: bankAccountId },
      select: {
        id: true,
        bankName: true,
        currency: true,
        isActive: true,
        currentBalance: true,
      },
    });

    if (!account) {
      throw createHttpError(404, 'Cuenta bancaria no encontrada', 'NOT_FOUND');
    }

    const where: Prisma.BankAccountMovementWhereInput = {
      bankAccountId,
    };

    if (filters?.type) {
      where.type = filters.type;
    }

    if (filters?.startDate || filters?.endDate) {
      const dateFilter: Prisma.DateTimeFilter = {};
      if (filters.startDate) {
        dateFilter.gte = parseStartDateUtc(filters.startDate);
      }
      if (filters.endDate) {
        dateFilter.lte = parseEndDateUtc(filters.endDate);
      }
      where.movementDate = dateFilter;
    }

    const movements = await prisma.bankAccountMovement.findMany({
      where,
      include: {
        createdBy: { select: USER_BASIC_SELECT },
        paymentLine: {
          include: {
            payment: {
              include: {
                paymentOrder: {
                  select: {
                    id: true,
                    paymentOrderNumber: true,
                    beneficiaryName: true,
                    sourceType: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ movementDate: 'desc' }, { id: 'desc' }],
      take: filters?.limit ?? 50,
    });

    return {
      account,
      movements,
    };
  }

  static async createMovement(
    bankAccountId: number,
    data: CreateBankAccountMovementDTO
  ) {
    return prisma.$transaction(async (tx) => {
      // Bloqueo pesimista a nivel de fila para serializar egresos/ingresos concurrentes
      await lockBankAccountRow(tx, bankAccountId);

      const account = await tx.bankAccount.findUnique({
        where: { id: bankAccountId },
      });

      if (!account) {
        throw createHttpError(404, 'Cuenta bancaria no encontrada', 'NOT_FOUND');
      }

      if (!account.isActive) {
        throw createHttpError(
          400,
          `La cuenta bancaria "${account.bankName}" se encuentra inactiva o cerrada y no admite movimientos.`,
          'BAD_REQUEST'
        );
      }

      const amountDec = toDecimal2(data.amount);
      if (amountDec.lte(0)) {
        throw createHttpError(
          400,
          'El monto del movimiento debe ser mayor a 0',
          'VALIDATION_ERROR'
        );
      }

      const currentBalance = toDecimal2(account.currentBalance);
      let nextBalance: Prisma.Decimal;

      if (data.type === 'EGRESO') {
        if (amountDec.gt(currentBalance)) {
          throw createHttpError(
            409,
            `Saldo insuficiente en la cuenta "${account.bankName}". Saldo disponible: ${currentBalance.toFixed(2)} ${account.currency}, egreso solicitado: ${amountDec.toFixed(2)} ${account.currency}.`,
            'CONFLICT'
          );
        }
        nextBalance = toDecimal2(currentBalance.minus(amountDec));
      } else {
        nextBalance = toDecimal2(currentBalance.plus(amountDec));
      }

      const effectiveDate = data.movementDate
        ? parseStartDateUtc(data.movementDate)
        : new Date();

      const movement = await tx.bankAccountMovement.create({
        data: {
          bankAccountId: account.id,
          movementDate: effectiveDate,
          type: data.type,
          currency: account.currency,
          amount: amountDec,
          exchangeRateValue: new Prisma.Decimal(1),
          equivalentDebtAmount: amountDec,
          referenceNumber: data.referenceNumber
            ? data.referenceNumber.trim()
            : null,
          description: data.description.trim(),
          createdById: data.createdById,
        },
        include: {
          createdBy: { select: USER_BASIC_SELECT },
        },
      });

      const updatedAccount = await tx.bankAccount.update({
        where: { id: account.id },
        data: { currentBalance: nextBalance },
      });

      return {
        movement,
        currentBalance: updatedAccount.currentBalance,
        account: updatedAccount,
      };
    });
  }
}
