import {
  PaymentOrderSourceType,
  PaymentOrderStatus,
  Prisma,
  ServiceOrderStatus,
  SupplierType,
} from '@prisma/client';
import { prisma } from '../config/prisma.js';
import {
  generateNextPaymentOrderNumber,
  normalizeCurrency,
} from './treasury.service.js';
import {
  normalizeAndValidatePhone,
  normalizeAndValidateRif,
} from '../utils/venezuela-formatters.js';
import {
  parseEndDateUtc,
  parseStartDateUtc,
} from '../schemas/direct-payment.schema.js';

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

function toDecimal4(value: Prisma.Decimal | number | string): Prisma.Decimal {
  return new Prisma.Decimal(value).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

export interface InlineNewServiceSupplierDTO {
  rifOrId: string;
  name: string;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  supplierType?: SupplierType;
  promoteIfExists?: boolean;
}

export interface CreateDirectPaymentDTO {
  concept: string;
  beneficiary?: string | null;
  supplierId?: number | null;
  newSupplier?: InlineNewServiceSupplierDTO | null;
  departmentId?: number | null;
  estimatedDate?: Date | null;
  supportUrl?: string | null;
  method?: string;
  sourceAccountId?: number | null;
  destinationAccount?: string | null;
  referenceNumber?: string | null;
  paymentDate?: Date;
  amountPaid: number;
  transactionCurrency?: string;
  exchangeRate?: number | null;
  notes?: string | null;
  receiptImageUrl?: string | null;
  reviewedBy?: string | null;
  authorizedBy?: string | null;
  approvedBy?: string | null;
  registeredById: number;
  immediateSettlement?: boolean;
}

export interface RegisterServicePaymentDTO {
  method?: string;
  sourceAccountId?: number | null;
  destinationAccount?: string | null;
  referenceNumber: string;
  paymentDate?: Date;
  amountPaid?: number;
  transactionCurrency?: string;
  exchangeRate?: number | null;
  receiptImageUrl?: string | null;
  notes?: string | null;
  reviewedBy?: string | null;
  authorizedBy?: string | null;
  approvedBy?: string | null;
}

const USER_BASIC_SELECT = {
  id: true,
  fullName: true,
  email: true,
  department: true,
};

const DIRECT_PAYMENT_INCLUDE = {
  supplier: {
    select: {
      id: true,
      name: true,
      rifOrId: true,
      supplierType: true,
      contactName: true,
      phone: true,
      email: true,
      address: true,
    },
  },
  department: {
    select: {
      id: true,
      code: true,
      name: true,
    },
  },
  sourceAccount: true,
  registeredBy: { select: USER_BASIC_SELECT },
  approvedByUser: { select: USER_BASIC_SELECT },
  rejectedByUser: { select: USER_BASIC_SELECT },
  paymentOrderIssuedBy: { select: USER_BASIC_SELECT },
  paymentOrders: {
    select: {
      id: true,
      paymentOrderNumber: true,
      status: true,
      debtCurrency: true,
      totalDebtAmount: true,
      paidAmount: true,
      remainingBalance: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' as const },
  },
};

function parseStrictCurrency(rawCurrency?: string): 'USD' | 'VED' | 'EUR' {
  const code = (rawCurrency || 'USD').trim().toUpperCase();
  if (code === 'USD') return 'USD';
  if (code === 'VES' || code === 'VED') return 'VED';
  if (code === 'EUR') return 'EUR';
  throw createHttpError(
    400,
    `Moneda inválida (${code}). Valores permitidos: USD, VED, VES, EUR.`,
    'VALIDATION_ERROR'
  );
}

async function computeExchangeAndUsd(
  tx: Prisma.TransactionClient,
  amount: number,
  rawCurrency?: string,
  rawRate?: number | null
): Promise<{
  txCurrency: 'USD' | 'VED' | 'EUR';
  effectiveRate: Prisma.Decimal;
  equivalentAmountUsd: Prisma.Decimal;
}> {
  const txCurrency = parseStrictCurrency(rawCurrency);
  const amountDec = toDecimal2(amount);

  if (amountDec.lte(0)) {
    throw createHttpError(
      400,
      'El monto del servicio debe ser mayor a 0',
      'VALIDATION_ERROR'
    );
  }

  if (rawRate !== undefined && rawRate !== null) {
    const parsedRate = Number(rawRate);
    if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
      throw createHttpError(
        400,
        'La tasa de cambio debe ser un número finito mayor a 0',
        'VALIDATION_ERROR'
      );
    }
  }

  if (txCurrency === 'USD') {
    if (
      rawRate !== undefined &&
      rawRate !== null &&
      Math.abs(Number(rawRate) - 1) > 1e-6
    ) {
      throw createHttpError(
        400,
        'Para transacciones en USD, la tasa de cambio debe ser 1 o omitirse',
        'VALIDATION_ERROR'
      );
    }
    return {
      txCurrency: 'USD',
      effectiveRate: toDecimal4(1),
      equivalentAmountUsd: amountDec,
    };
  }

  if (txCurrency === 'VED') {
    let effectiveRate: Prisma.Decimal;
    if (rawRate !== undefined && rawRate !== null) {
      effectiveRate = toDecimal4(rawRate);
    } else {
      const vesCurrency = await tx.currency.findFirst({
        where: { code: { in: ['VES', 'VED'] } },
        include: {
          exchanges: {
            orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
            take: 1,
          },
        },
      });
      const dbRate = vesCurrency?.exchanges[0]?.rate;
      if (!dbRate || new Prisma.Decimal(dbRate).lte(0)) {
        throw createHttpError(
          400,
          'No existe una tasa de cambio vigente registrada para Bolívares (VES/VED). Registre la tasa BCV o suministre una tasa válida.'
        );
      }
      effectiveRate = toDecimal4(dbRate);
    }

    const equivalentAmountUsd = toDecimal2(amountDec.div(effectiveRate));
    return { txCurrency: 'VED', effectiveRate, equivalentAmountUsd };
  }

  // txCurrency === 'EUR'
  let effectiveRate: Prisma.Decimal;
  if (rawRate !== undefined && rawRate !== null) {
    effectiveRate = toDecimal4(rawRate);
  } else {
    const eurCurrency = await tx.currency.findFirst({
      where: { code: 'EUR' },
      include: {
        exchanges: {
          orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
    });
    const dbRate = eurCurrency?.exchanges[0]?.rate;
    if (!dbRate || new Prisma.Decimal(dbRate).lte(0)) {
      throw createHttpError(
        400,
        'No existe una tasa de cambio vigente registrada para Euros (EUR). Registre la tasa BCV o suministre una tasa válida.'
      );
    }
    effectiveRate = toDecimal4(dbRate);
  }

  const vesCurrency = await tx.currency.findFirst({
    where: { code: { in: ['VES', 'VED'] } },
    include: {
      exchanges: {
        orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
        take: 1,
      },
    },
  });
  const bcvUsdRate = vesCurrency?.exchanges[0]?.rate;
  if (!bcvUsdRate || new Prisma.Decimal(bcvUsdRate).lte(0)) {
    throw createHttpError(
      400,
      'No existe una tasa de cambio vigente USD/VES para calcular el equivalente en USD de un pago en EUR.'
    );
  }

  const bcvUsd = toDecimal4(bcvUsdRate);
  const equivalentAmountUsd = toDecimal2(amountDec.mul(effectiveRate).div(bcvUsd));
  return { txCurrency: 'EUR', effectiveRate, equivalentAmountUsd };
}

async function resolveAndValidateBankAccount(
  tx: Prisma.TransactionClient,
  sourceAccountId: number,
  txCurrency: 'USD' | 'VED' | 'EUR'
) {
  const acc = await tx.bankAccount.findUnique({
    where: { id: Number(sourceAccountId) },
  });
  if (!acc) {
    throw createHttpError(
      404,
      'La cuenta bancaria de origen seleccionada no existe',
      'NOT_FOUND'
    );
  }
  if (!acc.isActive) {
    throw createHttpError(
      400,
      `La cuenta bancaria "${acc.bankName}" se encuentra inactiva y no puede utilizarse para pagos.`
    );
  }
  const accountCurrency = normalizeCurrency(acc.currency);
  if (accountCurrency !== txCurrency) {
    throw createHttpError(
      400,
      `La moneda de la cuenta bancaria (${accountCurrency}) no coincide con la moneda del pago (${txCurrency}).`
    );
  }
  return acc;
}

async function assertUniqueBankReference(
  tx: Prisma.TransactionClient,
  sourceAccountId: number | null,
  referenceNumber: string | null | undefined,
  excludeDirectPaymentId?: bigint
): Promise<void> {
  if (!sourceAccountId || !referenceNumber || referenceNumber.trim() === '') {
    return;
  }
  const cleanRef = referenceNumber.trim();
  const lockKey = `${sourceAccountId}:${cleanRef.toUpperCase()}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(730101, hashtext(${lockKey}))`;

  const duplicate = await tx.directPayment.findFirst({
    where: {
      sourceAccountId,
      status: ServiceOrderStatus.PAGADA,
      referenceNumber: { equals: cleanRef, mode: 'insensitive' },
      ...(excludeDirectPaymentId ? { id: { not: excludeDirectPaymentId } } : {}),
    },
    select: { id: true, serviceOrderNumber: true, referenceNumber: true },
  });

  if (duplicate) {
    throw createHttpError(
      409,
      `Ya existe un pago directo liquidado (${duplicate.serviceOrderNumber || `#${duplicate.id}`}) con el número de referencia "${cleanRef}" en la misma cuenta bancaria.`,
      'CONFLICT'
    );
  }
}

async function lockDirectPaymentRow(
  tx: Prisma.TransactionClient,
  id: bigint
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM direct_payments WHERE id = ${id} FOR UPDATE`;
}

export class DirectPaymentService {
  /**
   * Listar órdenes de servicio / pagos directos con filtros
   */
  static async listDirectPayments(filters?: {
    search?: string;
    status?: string;
    departmentId?: number;
    supplierId?: number;
    method?: string;
    currency?: string;
    startDate?: string | Date;
    endDate?: string | Date;
    sourceAccountId?: number;
  }) {
    const where: Record<string, unknown> = {};

    if (filters?.search && filters.search.trim() !== '') {
      const s = filters.search.trim();
      where.OR = [
        { serviceOrderNumber: { contains: s, mode: 'insensitive' } },
        { paymentOrderNumber: { contains: s, mode: 'insensitive' } },
        { concept: { contains: s, mode: 'insensitive' } },
        { beneficiary: { contains: s, mode: 'insensitive' } },
        { referenceNumber: { contains: s, mode: 'insensitive' } },
        { destinationAccount: { contains: s, mode: 'insensitive' } },
      ];
    }

    if (filters?.status && filters.status.trim() !== '') {
      where.status = filters.status.trim().toUpperCase() as ServiceOrderStatus;
    }

    if (filters?.departmentId) {
      where.departmentId = Number(filters.departmentId);
    }

    if (filters?.supplierId) {
      where.supplierId = Number(filters.supplierId);
    }

    if (filters?.method && filters.method.trim() !== '') {
      where.method = filters.method.trim().toUpperCase();
    }

    if (filters?.currency && filters.currency.trim() !== '') {
      let c = filters.currency.trim().toUpperCase();
      if (c === 'VES') c = 'VED';
      where.transactionCurrency = c;
    }

    if (filters?.sourceAccountId) {
      where.sourceAccountId = filters.sourceAccountId;
    }

    if (filters?.startDate || filters?.endDate) {
      const dateFilter: Record<string, Date> = {};
      if (filters.startDate) {
        dateFilter.gte =
          filters.startDate instanceof Date
            ? filters.startDate
            : parseStartDateUtc(filters.startDate);
      }
      if (filters.endDate) {
        dateFilter.lte =
          filters.endDate instanceof Date
            ? filters.endDate
            : parseEndDateUtc(filters.endDate);
      }
      where.createdAt = dateFilter;
    }

    return prisma.directPayment.findMany({
      where,
      include: DIRECT_PAYMENT_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  /**
   * Obtener una orden de servicio por su ID
   */
  static async getDirectPaymentById(id: bigint) {
    return prisma.directPayment.findUnique({
      where: { id },
      include: DIRECT_PAYMENT_INCLUDE,
    });
  }

  /**
   * Etapa 1: Crear una nueva Orden de Servicio (inicia en BORRADOR)
   * Mantiene soporte para `immediateSettlement: true` (restringido por RBAC a Administración/Admin).
   */
  static async createDirectPayment(data: CreateDirectPaymentDTO) {
    if (!data.concept || data.concept.trim() === '') {
      throw createHttpError(
        400,
        'El concepto del servicio o egreso es obligatorio',
        'VALIDATION_ERROR'
      );
    }

    let resolvedBeneficiary = (data.beneficiary || '').trim();
    let resolvedSupplierId: number | null = null;
    let validatedNewSupplier: {
      rifOrId: string;
      name: string;
      contactName: string | null;
      phone: string | null;
      email: string | null;
      address: string | null;
      supplierType: SupplierType;
      promoteIfExists: boolean;
    } | null = null;

    if (data.supplierId) {
      const supplier = await prisma.supplier.findUnique({
        where: { id: Number(data.supplierId) },
      });
      if (!supplier) {
        throw createHttpError(
          404,
          'El proveedor seleccionado no existe',
          'NOT_FOUND'
        );
      }
      if (!supplier.isActive) {
        throw createHttpError(
          400,
          `El proveedor "${supplier.name}" se encuentra inactivo`
        );
      }
      resolvedSupplierId = supplier.id;
      if (!resolvedBeneficiary) {
        resolvedBeneficiary = `${supplier.name} (${supplier.rifOrId})`;
      }
    } else if (data.newSupplier) {
      const ns = data.newSupplier;
      if (!ns.name || !ns.name.trim()) {
        throw createHttpError(
          400,
          'La razón social o nombre del proveedor de servicio es obligatoria'
        );
      }
      const cleanRif = normalizeAndValidateRif(ns.rifOrId);
      const cleanPhone = normalizeAndValidatePhone(ns.phone);
      const cleanName = ns.name.trim();
      const targetType =
        ns.supplierType && Object.values(SupplierType).includes(ns.supplierType)
          ? ns.supplierType
          : SupplierType.SERVICIOS;

      const existing = await prisma.supplier.findUnique({
        where: { rifOrId: cleanRif },
      });

      if (existing && !existing.isActive) {
        throw createHttpError(
          409,
          `El proveedor "${existing.name}" (${cleanRif}) se encuentra inactivo. Reactívelo desde el módulo de Proveedores antes de asociarlo a una orden de servicio.`,
          'CONFLICT'
        );
      }

      if (existing && !ns.promoteIfExists) {
        const error: any = createHttpError(
          409,
          `El RIF/ID ${cleanRif} ya pertenece al proveedor "${existing.name}" (${existing.supplierType}). Puede vincularlo directamente a esta orden.`,
          'CONFLICT'
        );
        error.existingSupplier = existing;
        throw error;
      }

      validatedNewSupplier = {
        rifOrId: cleanRif,
        name: cleanName,
        contactName: ns.contactName ? ns.contactName.trim() : null,
        phone: cleanPhone,
        email: ns.email ? ns.email.trim().toLowerCase() : null,
        address: ns.address ? ns.address.trim() : null,
        supplierType: targetType,
        promoteIfExists: Boolean(ns.promoteIfExists),
      };
      resolvedBeneficiary = `${existing ? existing.name : cleanName} (${cleanRif})`;
    } else {
      if (!resolvedBeneficiary) {
        throw createHttpError(
          400,
          'El beneficiario o proveedor del servicio es obligatorio'
        );
      }

      const rifPattern = /\b([JVEGPC]-?\d{6,9}(?:-?\d)?)\b/i;
      const rifMatch = resolvedBeneficiary.match(rifPattern);
      const hasRif = Boolean(rifMatch);

      if (hasRif && rifMatch?.[1]) {
        try {
          const extractedRif = normalizeAndValidateRif(rifMatch[1]);
          const matchedByRif = await prisma.supplier.findUnique({
            where: { rifOrId: extractedRif },
          });
          if (matchedByRif) {
            if (!matchedByRif.isActive) {
              throw createHttpError(
                400,
                `El proveedor "${matchedByRif.name}" se encuentra inactivo`
              );
            }
            resolvedSupplierId = matchedByRif.id;
          }
        } catch (err: any) {
          if (err?.statusCode === 400 && err?.message?.includes('inactivo')) {
            throw err;
          }
          // Si el fragmento no era un RIF normalizable, continuar validación estándar
        }
      } else {
        const registeredSupplier = await prisma.supplier.findFirst({
          where: {
            OR: [
              { name: { equals: resolvedBeneficiary, mode: 'insensitive' } },
              { contactName: { equals: resolvedBeneficiary, mode: 'insensitive' } },
            ],
          },
        });

        if (registeredSupplier) {
          if (!registeredSupplier.isActive) {
            throw createHttpError(
              400,
              `El proveedor "${registeredSupplier.name}" se encuentra inactivo`
            );
          }
          resolvedSupplierId = registeredSupplier.id;
        } else {
          throw createHttpError(
            400,
            'Para beneficiarios o proveedores no registrados, es obligatorio suministrar el RIF o documento de identidad fiscal (ej. J-12345678-9, V-12345678, G-20000000-1).'
          );
        }
      }
    }

    let resolvedDepartmentId: number | null = null;
    if (data.departmentId) {
      const dept = await prisma.department.findUnique({
        where: { id: Number(data.departmentId) },
      });
      if (!dept) {
        throw createHttpError(
          404,
          'El departamento o área solicitante no existe',
          'NOT_FOUND'
        );
      }
      if (!dept.isActive) {
        throw createHttpError(
          400,
          `El departamento "${dept.name}" se encuentra inactivo`
        );
      }
      resolvedDepartmentId = dept.id;
    }

    const amount = Number(data.amountPaid);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw createHttpError(
        400,
        'El monto del servicio debe ser mayor a 0',
        'VALIDATION_ERROR'
      );
    }

    const isImmediate = Boolean(data.immediateSettlement);

    return prisma.$transaction(async (tx) => {
      const { txCurrency, effectiveRate, equivalentAmountUsd } =
        await computeExchangeAndUsd(
          tx,
          amount,
          data.transactionCurrency,
          data.exchangeRate
        );

      let sourceAccountId: number | null = null;
      if (data.sourceAccountId != null) {
        const acc = await resolveAndValidateBankAccount(
          tx,
          Number(data.sourceAccountId),
          txCurrency
        );
        sourceAccountId = acc.id;
      }

      if (isImmediate) {
        await assertUniqueBankReference(tx, sourceAccountId, data.referenceNumber);
      }

      if (validatedNewSupplier) {
        const existing = await tx.supplier.findUnique({
          where: { rifOrId: validatedNewSupplier.rifOrId },
        });
        if (existing) {
          if (!existing.isActive) {
            throw createHttpError(
              409,
              `El proveedor "${existing.name}" (${existing.rifOrId}) se encuentra inactivo. Reactívelo desde el módulo de Proveedores antes de asociarlo a una orden de servicio.`,
              'CONFLICT'
            );
          }
          const updatedSup = await tx.supplier.update({
            where: { id: existing.id },
            data: {
              supplierType:
                existing.supplierType === SupplierType.VENTAS
                  ? SupplierType.AMBOS
                  : existing.supplierType,
              ...(!existing.contactName && validatedNewSupplier.contactName
                ? { contactName: validatedNewSupplier.contactName }
                : {}),
              ...(!existing.phone && validatedNewSupplier.phone
                ? { phone: validatedNewSupplier.phone }
                : {}),
              ...(!existing.email && validatedNewSupplier.email
                ? { email: validatedNewSupplier.email }
                : {}),
              ...(!existing.address && validatedNewSupplier.address
                ? { address: validatedNewSupplier.address }
                : {}),
            },
          });
          resolvedSupplierId = updatedSup.id;
          resolvedBeneficiary = `${updatedSup.name} (${updatedSup.rifOrId})`;
        } else {
          const createdSup = await tx.supplier.create({
            data: {
              rifOrId: validatedNewSupplier.rifOrId,
              name: validatedNewSupplier.name,
              supplierType: validatedNewSupplier.supplierType,
              contactName: validatedNewSupplier.contactName,
              phone: validatedNewSupplier.phone,
              email: validatedNewSupplier.email,
              address: validatedNewSupplier.address,
              isActive: true,
            },
          });
          resolvedSupplierId = createdSup.id;
          resolvedBeneficiary = `${createdSup.name} (${createdSup.rifOrId})`;
        }
      }

      // Serializar generación de correlativo OS-YYYY-XXXX
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(730100)`;
      const currentYear = new Date().getFullYear();
      const latest = await tx.directPayment.findFirst({
        where: { serviceOrderNumber: { startsWith: `OS-${currentYear}-` } },
        orderBy: { serviceOrderNumber: 'desc' },
      });

      let nextNum = 1;
      if (latest?.serviceOrderNumber) {
        const parts = latest.serviceOrderNumber.split('-');
        const lastSeq = Number(parts[2]);
        if (!Number.isNaN(lastSeq)) nextNum = lastSeq + 1;
      }
      const serviceOrderNumber = `OS-${currentYear}-${String(nextNum).padStart(4, '0')}`;

      const amountDec = toDecimal2(amount);
      const effectivePaymentDate = data.paymentDate ?? new Date();

      const record = await tx.directPayment.create({
        data: {
          serviceOrderNumber,
          status: isImmediate ? ServiceOrderStatus.PAGADA : ServiceOrderStatus.BORRADOR,
          concept: data.concept.trim(),
          beneficiary: resolvedBeneficiary,
          supplierId: resolvedSupplierId,
          departmentId: resolvedDepartmentId,
          estimatedDate: data.estimatedDate ?? null,
          supportUrl: data.supportUrl ? data.supportUrl.trim() : null,
          method: (data.method || 'TRANSFERENCIA').toUpperCase(),
          sourceAccountId,
          destinationAccount: data.destinationAccount
            ? data.destinationAccount.trim()
            : null,
          referenceNumber: data.referenceNumber ? data.referenceNumber.trim() : null,
          paymentDate: effectivePaymentDate,
          amountPaid: amountDec,
          transactionCurrency: txCurrency,
          exchangeRate: effectiveRate,
          equivalentAmountUsd,
          notes: data.notes ? data.notes.trim() : null,
          receiptImageUrl: data.receiptImageUrl ? data.receiptImageUrl.trim() : null,
          reviewedBy: data.reviewedBy ? data.reviewedBy.trim() : null,
          authorizedBy: data.authorizedBy ? data.authorizedBy.trim() : null,
          approvedBy: data.approvedBy ? data.approvedBy.trim() : null,
          registeredById: data.registeredById,
        },
        include: DIRECT_PAYMENT_INCLUDE,
      });

      if (isImmediate) {
        const refCode = `EGR-${Date.now()}-${record.id}`;
        const symbol = txCurrency === 'VED' ? 'Bs.' : txCurrency === 'EUR' ? '€' : '$';
        await tx.stockMovement.create({
          data: {
            referenceNumber: refCode,
            type: 'EGRESO_DIRECTO',
            notes: `Egreso Directo (${record.serviceOrderNumber}): ${record.concept} | Beneficiario: ${record.beneficiary} | Monto: ${symbol} ${amountDec.toFixed(2)} ${txCurrency} (Eq. $${equivalentAmountUsd.toFixed(2)} USD) | Ref: ${record.referenceNumber || 'S/R'}`,
            createdById: data.registeredById,
          },
        });

        if (sourceAccountId) {
          await tx.bankAccountMovement.create({
            data: {
              bankAccountId: sourceAccountId,
              movementDate: effectivePaymentDate,
              type: 'EGRESO',
              currency: txCurrency,
              amount: amountDec,
              exchangeRateValue: effectiveRate,
              equivalentDebtAmount: equivalentAmountUsd,
              referenceNumber: record.referenceNumber,
              description: `Pago Directo (${record.serviceOrderNumber}): ${record.concept} | Beneficiario: ${record.beneficiary}`,
              createdById: data.registeredById,
            },
          });
        }
      }

      return record;
    });
  }

  /**
   * Etapa 1 -> 2: Enviar Orden de Servicio a Aprobación (BORRADOR / RECHAZADA -> EN_APROBACION)
   */
  static async submitForApproval(id: bigint) {
    return prisma.$transaction(async (tx) => {
      await lockDirectPaymentRow(tx, id);
      const existing = await tx.directPayment.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(404, 'Orden de servicio no encontrada', 'NOT_FOUND');
      }

      if (
        existing.status !== ServiceOrderStatus.BORRADOR &&
        existing.status !== ServiceOrderStatus.RECHAZADA
      ) {
        throw createHttpError(
          400,
          `Solo se pueden enviar a aprobación órdenes en estado BORRADOR o RECHAZADA. Estado actual: ${existing.status}.`
        );
      }

      return tx.directPayment.update({
        where: { id },
        data: {
          status: ServiceOrderStatus.EN_APROBACION,
          rejectedByUserId: null,
          rejectedAt: null,
          rejectionReason: null,
        },
        include: DIRECT_PAYMENT_INCLUDE,
      });
    });
  }

  /**
   * Etapa 2: Aprobar Orden de Servicio (EN_APROBACION -> APROBADA)
   */
  static async approveServiceOrder(id: bigint, userId: number, notes?: string) {
    return prisma.$transaction(async (tx) => {
      await lockDirectPaymentRow(tx, id);
      const existing = await tx.directPayment.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(404, 'Orden de servicio no encontrada', 'NOT_FOUND');
      }

      if (existing.status !== ServiceOrderStatus.EN_APROBACION) {
        throw createHttpError(
          400,
          `Solo se pueden aprobar órdenes en estado EN_APROBACION. Estado actual: ${existing.status}.`
        );
      }

      const approver = await tx.user.findUnique({
        where: { id: userId },
        select: { fullName: true },
      });

      return tx.directPayment.update({
        where: { id },
        data: {
          status: ServiceOrderStatus.APROBADA,
          approvedByUserId: userId,
          approvedAt: new Date(),
          approvalNotes: notes?.trim() || null,
          approvedBy: approver?.fullName || existing.approvedBy,
        },
        include: DIRECT_PAYMENT_INCLUDE,
      });
    });
  }

  /**
   * Etapa 2 (alterna): Rechazar Orden de Servicio (EN_APROBACION -> RECHAZADA)
   */
  static async rejectServiceOrder(id: bigint, userId: number, reason: string) {
    if (!reason || reason.trim().length < 5) {
      throw createHttpError(
        400,
        'El motivo de rechazo es obligatorio y debe tener al menos 5 caracteres.',
        'VALIDATION_ERROR'
      );
    }

    return prisma.$transaction(async (tx) => {
      await lockDirectPaymentRow(tx, id);
      const existing = await tx.directPayment.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(404, 'Orden de servicio no encontrada', 'NOT_FOUND');
      }

      if (existing.status !== ServiceOrderStatus.EN_APROBACION) {
        throw createHttpError(
          400,
          `Solo se pueden rechazar órdenes en estado EN_APROBACION. Estado actual: ${existing.status}.`
        );
      }

      return tx.directPayment.update({
        where: { id },
        data: {
          status: ServiceOrderStatus.RECHAZADA,
          rejectedByUserId: userId,
          rejectedAt: new Date(),
          rejectionReason: reason.trim(),
        },
        include: DIRECT_PAYMENT_INCLUDE,
      });
    });
  }

  /**
   * Etapa 3: Generar Orden de Pago (APROBADA -> ORDEN_PAGO) con correlativo OP-YYYY-XXXX
   * Crea y vincula la entidad unificada PaymentOrder en Tesorería en estado APROBADA.
   */
  static async generatePaymentOrder(id: bigint, userId: number, notes?: string) {
    return prisma.$transaction(async (tx) => {
      await lockDirectPaymentRow(tx, id);
      const existing = await tx.directPayment.findUnique({
        where: { id },
        include: { supplier: true },
      });
      if (!existing) {
        throw createHttpError(404, 'Orden de servicio no encontrada', 'NOT_FOUND');
      }

      if (existing.status !== ServiceOrderStatus.APROBADA) {
        throw createHttpError(
          400,
          `Solo se puede generar Orden de Pago para órdenes en estado APROBADA. Estado actual: ${existing.status}.`
        );
      }

      const paymentOrderNumber = await generateNextPaymentOrderNumber(tx);

      const issuer = await tx.user.findUnique({
        where: { id: userId },
        select: { fullName: true },
      });

      const debtCurrency = normalizeCurrency(existing.transactionCurrency);
      const totalDebt = toDecimal2(existing.amountPaid);

      // Crear la Orden de Pago unificada en Tesorería (lista para pagar)
      await tx.paymentOrder.create({
        data: {
          paymentOrderNumber,
          sourceType: PaymentOrderSourceType.SERVICE_ORDER,
          serviceOrderId: existing.id,
          supplierId: existing.supplierId,
          beneficiaryName: existing.supplier?.name || existing.beneficiary,
          concept: existing.concept,
          debtCurrency,
          totalDebtAmount: totalDebt,
          paidAmount: new Prisma.Decimal(0),
          remainingBalance: totalDebt,
          status: PaymentOrderStatus.APROBADA,
          notes: notes?.trim() || null,
          createdById: userId,
          approvedById: userId,
          approvedAt: new Date(),
          approvalNotes: notes?.trim() || 'Emitida desde Orden de Servicio aprobada',
        },
      });

      return tx.directPayment.update({
        where: { id },
        data: {
          status: ServiceOrderStatus.ORDEN_PAGO,
          paymentOrderNumber,
          paymentOrderIssuedAt: new Date(),
          paymentOrderIssuedById: userId,
          paymentOrderNotes: notes?.trim() || null,
          authorizedBy: issuer?.fullName || existing.authorizedBy,
        },
        include: DIRECT_PAYMENT_INCLUDE,
      });
    });
  }

  /**
   * Etapa 4: Registrar Pago efectivo contra Orden de Pago (ORDEN_PAGO -> PAGADA)
   */
  static async registerServicePayment(
    id: bigint,
    userId: number,
    payload: RegisterServicePaymentDTO
  ) {
    if (!payload.referenceNumber || payload.referenceNumber.trim() === '') {
      throw createHttpError(
        400,
        'El número de referencia o comprobante de pago es obligatorio',
        'VALIDATION_ERROR'
      );
    }

    return prisma.$transaction(async (tx) => {
      await lockDirectPaymentRow(tx, id);
      const existing = await tx.directPayment.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(404, 'Orden de servicio no encontrada', 'NOT_FOUND');
      }

      if (existing.status !== ServiceOrderStatus.ORDEN_PAGO) {
        throw createHttpError(
          existing.status === ServiceOrderStatus.PAGADA ? 409 : 400,
          `Solo se puede registrar pago para órdenes en estado ORDEN_PAGO. Estado actual: ${existing.status}.`,
          existing.status === ServiceOrderStatus.PAGADA ? 'CONFLICT' : 'BAD_REQUEST'
        );
      }

      if (payload.amountPaid !== undefined) {
        const providedAmount = Number(payload.amountPaid);
        if (!Number.isFinite(providedAmount) || providedAmount <= 0) {
          throw createHttpError(
            400,
            'El monto pagado debe ser mayor a 0',
            'VALIDATION_ERROR'
          );
        }
      }

      const amount =
        payload.amountPaid !== undefined
          ? Number(payload.amountPaid)
          : Number(existing.amountPaid);

      if (!Number.isFinite(amount) || amount <= 0) {
        throw createHttpError(
          400,
          'El monto pagado debe ser mayor a 0',
          'VALIDATION_ERROR'
        );
      }

      const existingCurrency = parseStrictCurrency(existing.transactionCurrency);
      const targetCurrency = parseStrictCurrency(
        payload.transactionCurrency || existing.transactionCurrency
      );

      // Solo heredar tasa previa si la moneda no cambió; si cambió, resolver tasa vigente
      const rateInput =
        payload.exchangeRate !== undefined && payload.exchangeRate !== null
          ? payload.exchangeRate
          : targetCurrency === existingCurrency
            ? Number(existing.exchangeRate)
            : null;

      const { txCurrency, effectiveRate, equivalentAmountUsd } =
        await computeExchangeAndUsd(tx, amount, targetCurrency, rateInput);

      let sourceAccountId: number | null = existing.sourceAccountId;
      if (payload.sourceAccountId !== undefined) {
        sourceAccountId = payload.sourceAccountId ? Number(payload.sourceAccountId) : null;
      }

      if (sourceAccountId != null) {
        const acc = await resolveAndValidateBankAccount(tx, sourceAccountId, txCurrency);
        sourceAccountId = acc.id;
      }

      await assertUniqueBankReference(tx, sourceAccountId, payload.referenceNumber, id);

      const method = (payload.method || existing.method || 'TRANSFERENCIA').toUpperCase();
      const amountDec = toDecimal2(amount);
      const effectivePaymentDate = payload.paymentDate ?? new Date();
      const cleanRef = payload.referenceNumber.trim();

      const updated = await tx.directPayment.update({
        where: { id },
        data: {
          status: ServiceOrderStatus.PAGADA,
          method,
          sourceAccountId,
          destinationAccount:
            payload.destinationAccount !== undefined
              ? payload.destinationAccount?.trim() || null
              : existing.destinationAccount,
          referenceNumber: cleanRef,
          paymentDate: effectivePaymentDate,
          amountPaid: amountDec,
          transactionCurrency: txCurrency,
          exchangeRate: effectiveRate,
          equivalentAmountUsd,
          receiptImageUrl:
            payload.receiptImageUrl !== undefined
              ? payload.receiptImageUrl?.trim() || null
              : existing.receiptImageUrl,
          notes:
            payload.notes && payload.notes.trim()
              ? existing.notes
                ? `${existing.notes}\n[Pago]: ${payload.notes.trim()}`
                : payload.notes.trim()
              : existing.notes,
          reviewedBy: payload.reviewedBy?.trim() || existing.reviewedBy,
          authorizedBy: payload.authorizedBy?.trim() || existing.authorizedBy,
          approvedBy: payload.approvedBy?.trim() || existing.approvedBy,
        },
        include: DIRECT_PAYMENT_INCLUDE,
      });

      // Sincronizar Orden de Pago unificada en Tesorería si existe
      await tx.paymentOrder.updateMany({
        where: {
          serviceOrderId: id,
          status: {
            in: [
              PaymentOrderStatus.APROBADA,
              PaymentOrderStatus.PAGADA_PARCIALMENTE,
              PaymentOrderStatus.PENDIENTE_APROBACION,
            ],
          },
        },
        data: {
          paidAmount: existing.amountPaid,
          remainingBalance: new Prisma.Decimal(0),
          status: PaymentOrderStatus.PAGADA,
        },
      });

      // Asentar egreso financiero en Kardex General (StockMovement)
      const refCode = `EGR-${Date.now()}-${updated.id}`;
      const symbol = txCurrency === 'VED' ? 'Bs.' : txCurrency === 'EUR' ? '€' : '$';
      await tx.stockMovement.create({
        data: {
          referenceNumber: refCode,
          type: 'EGRESO_DIRECTO',
          notes: `Egreso Directo (${updated.serviceOrderNumber || `#${updated.id}`} / ${updated.paymentOrderNumber || 'OP'}): ${updated.concept} | Beneficiario: ${updated.beneficiary} | Monto: ${symbol} ${amountDec.toFixed(2)} ${txCurrency} (Eq. $${equivalentAmountUsd.toFixed(2)} USD) | Ref: ${cleanRef}`,
          createdById: userId,
        },
      });

      // Asentar movimiento bancario atómico si se especificó cuenta de origen
      if (sourceAccountId) {
        await tx.bankAccountMovement.create({
          data: {
            bankAccountId: sourceAccountId,
            movementDate: effectivePaymentDate,
            type: 'EGRESO',
            currency: txCurrency,
            amount: amountDec,
            exchangeRateValue: effectiveRate,
            equivalentDebtAmount: equivalentAmountUsd,
            referenceNumber: cleanRef,
            description: `Pago de Orden de Servicio (${updated.serviceOrderNumber || `#${updated.id}`} / ${updated.paymentOrderNumber || 'OP'}): ${updated.concept} | Beneficiario: ${updated.beneficiary}`,
            createdById: userId,
          },
        });
      }

      return updated;
    });
  }

  /**
   * Cancelar Orden de Servicio (antes de ser pagada)
   */
  static async cancelServiceOrder(id: bigint, userId: number, reason?: string) {
    return prisma.$transaction(async (tx) => {
      await lockDirectPaymentRow(tx, id);
      const existing = await tx.directPayment.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(404, 'Orden de servicio no encontrada', 'NOT_FOUND');
      }

      if (
        existing.status === ServiceOrderStatus.PAGADA ||
        existing.status === ServiceOrderStatus.CANCELADA
      ) {
        throw createHttpError(
          400,
          `No se puede cancelar una orden de servicio en estado ${existing.status}.`
        );
      }

      await tx.paymentOrder.updateMany({
        where: {
          serviceOrderId: id,
          status: {
            in: [
              PaymentOrderStatus.BORRADOR,
              PaymentOrderStatus.PENDIENTE_APROBACION,
              PaymentOrderStatus.APROBADA,
            ],
          },
          paidAmount: { lte: 0 },
        },
        data: {
          status: PaymentOrderStatus.ANULADA,
          rejectedById: userId,
          rejectedAt: new Date(),
          rejectionReason: reason?.trim() || 'Orden de servicio cancelada',
        },
      });

      return tx.directPayment.update({
        where: { id },
        data: {
          status: ServiceOrderStatus.CANCELADA,
          rejectedByUserId: userId,
          rejectedAt: new Date(),
          rejectionReason: reason?.trim() || 'Cancelada por usuario autorizado',
        },
        include: DIRECT_PAYMENT_INCLUDE,
      });
    });
  }

  /**
   * Eliminar una orden de servicio / pago directo (Solo ADMINISTRADOR)
   */
  static async deleteDirectPayment(
    id: bigint,
    deletedByUserId?: number,
    reason?: string
  ) {
    return prisma.$transaction(async (tx) => {
      await lockDirectPaymentRow(tx, id);
      const existing = await tx.directPayment.findUnique({ where: { id } });
      if (!existing) {
        throw createHttpError(404, 'Orden de servicio no encontrada', 'NOT_FOUND');
      }

      const actorUserId = deletedByUserId || existing.registeredById;

      if (existing.status === ServiceOrderStatus.PAGADA) {
        const symbol =
          existing.transactionCurrency === 'VED'
            ? 'Bs.'
            : existing.transactionCurrency === 'EUR'
              ? '€'
              : '$';

        await tx.stockMovement.create({
          data: {
            referenceNumber: `REV-EGR-${Date.now()}-${existing.id}`,
            type: 'EGRESO_DIRECTO',
            notes: `ANULACIÓN Y REVERSO de Orden de Servicio #${existing.serviceOrderNumber || existing.id} | Concepto: ${existing.concept} | Beneficiario: ${existing.beneficiary} | Monto Revertido: ${symbol} ${Number(existing.amountPaid).toFixed(2)} ${existing.transactionCurrency} (Eq. $${Number(existing.equivalentAmountUsd).toFixed(2)} USD) | Ref: ${existing.referenceNumber || 'S/R'}${reason ? ` | Motivo: ${reason.trim()}` : ''}`,
            createdById: actorUserId,
          },
        });

        if (existing.sourceAccountId) {
          await tx.bankAccountMovement.create({
            data: {
              bankAccountId: existing.sourceAccountId,
              movementDate: new Date(),
              type: 'REVERSO',
              currency: existing.transactionCurrency,
              amount: existing.amountPaid,
              exchangeRateValue: existing.exchangeRate,
              equivalentDebtAmount: existing.equivalentAmountUsd,
              referenceNumber: existing.referenceNumber,
              description: `REVERSO por eliminación de Orden de Servicio ${existing.serviceOrderNumber || `#${existing.id}`}: ${existing.concept} | Beneficiario: ${existing.beneficiary}${reason ? ` | Motivo: ${reason.trim()}` : ''}`,
              createdById: actorUserId,
            },
          });
        }
      }

      // Desvincular PaymentOrders asociadas para evitar violación FK (P2003)
      await tx.paymentOrder.updateMany({
        where: { serviceOrderId: id },
        data: {
          serviceOrderId: null,
          ...(existing.status === ServiceOrderStatus.PAGADA
            ? {}
            : {
                status: PaymentOrderStatus.ANULADA,
                rejectedById: actorUserId,
                rejectedAt: new Date(),
                rejectionReason:
                  reason?.trim() || 'Orden de servicio eliminada por Administrador',
              }),
        },
      });

      return tx.directPayment.delete({
        where: { id },
      });
    });
  }
}
