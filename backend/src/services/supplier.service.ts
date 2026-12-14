import { prisma } from '../config/prisma.js';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  SupplierType,
} from '@prisma/client';
import { serializeBigInt } from '../utils/serializer.js';
import { PurchaseFinanceService } from './purchase-finance.service.js';
import {
  normalizeAndValidatePhone,
  normalizeAndValidateRif,
} from '../utils/venezuela-formatters.js';
import { normalizeSupplierName } from '../schemas/supplier.schema.js';

function createHttpError(
  statusCode: number,
  message: string,
  status?: string
): Error & { statusCode: number; status?: string; existingSupplier?: unknown } {
  const err = new Error(message) as Error & {
    statusCode: number;
    status?: string;
    existingSupplier?: unknown;
  };
  err.statusCode = statusCode;
  if (status) err.status = status;
  return err;
}

export interface CreateSupplierDTO {
  rifOrId: string;
  name: string;
  supplierType?: SupplierType;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
}

export interface UpdateSupplierDTO {
  rifOrId?: string;
  name?: string;
  supplierType?: SupplierType;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  isActive?: boolean;
}

export interface RegisterSupplierPaymentDTO {
  supplierId: number;
  amountUsd?: number;
  amount?: number;
  amountPaid?: number;
  method?: string;
  paymentMethod?: PaymentMethod | string;
  sourceAccountId?: number | null;
  transactionCurrency?: string;
  exchangeRate?: number | null;
  bankName?: string | null;
  referenceNumber?: string | null;
  paymentDate?: Date;
  notes?: string | null;
  receiptImageUrl?: string | null;
  reviewedBy?: string | null;
  authorizedBy?: string | null;
  approvedBy?: string | null;
  registeredById: number;
}

export class SupplierService {
  private static normalizePaymentToUsd(
    amount: number,
    currencyId: number | null,
    exchangeRate: number
  ) {
    const effectiveCurrencyId = currencyId ?? 1;
    return effectiveCurrencyId === 1
      ? amount
      : exchangeRate > 0
        ? amount / exchangeRate
        : amount;
  }

  private static summarizeOrder(order: {
    total: unknown;
    totalAmount?: unknown;
    totalAmountBs?: unknown;
    totalAmountUsd?: unknown;
    currency?: string | null;
    currencyId: number;
    exchangeRate: unknown;
    payments: {
      amount: unknown;
      amountPaid?: unknown;
      currencyId: number | null;
      transactionCurrency?: string | null;
      exchangeRate: unknown;
      paymentDate?: Date;
    }[];
  }) {
    let orderCurrency = (order.currency || 'USD').trim().toUpperCase();
    if (orderCurrency === 'VES') orderCurrency = 'VED';

    // Monto pactado en su propia moneda
    const totalAgreed = Number(
      orderCurrency === 'VED'
        ? (order.totalAmountBs ?? order.total ?? 0)
        : orderCurrency === 'EUR'
          ? (order.total ?? 0)
          : (order.totalAmountUsd ?? order.total ?? 0)
    );

    // Total en USD referencial
    const totalUsd = Number(
      order.totalAmountUsd != null && Number(order.totalAmountUsd) > 0
        ? order.totalAmountUsd
        : orderCurrency === 'USD'
          ? totalAgreed
          : Number(order.exchangeRate) > 0
            ? totalAgreed / Number(order.exchangeRate)
            : totalAgreed
    );

    // Calcular cuánto se ha abonado en la moneda pactada
    let paidAgreed = 0;
    let paidUsd = 0;

    for (const p of order.payments) {
      let pCurr = (p.transactionCurrency || (p.currencyId === 1 ? 'USD' : 'VED')).trim().toUpperCase();
      if (pCurr === 'VES') pCurr = 'VED';

      const pAmt = Number(p.amountPaid ?? p.amount ?? 0);
      const pRate = Number(p.exchangeRate || 1.0);

      // Conversión a la moneda de la orden
      if (pCurr === orderCurrency) {
        paidAgreed += pAmt;
      } else if (orderCurrency === 'VED' && pCurr === 'USD') {
        paidAgreed += pRate > 0 ? pAmt * pRate : pAmt;
      } else if (orderCurrency === 'USD' && pCurr === 'VED') {
        paidAgreed += pRate > 0 ? pAmt / pRate : pAmt;
      } else {
        paidAgreed += pAmt;
      }

      // Conversión a USD referencial
      if (pCurr === 'USD') {
        paidUsd += pAmt;
      } else if (pRate > 0) {
        paidUsd += pAmt / pRate;
      } else {
        paidUsd += pAmt;
      }
    }

    const balanceAgreed = Math.max(0, Math.round((totalAgreed - paidAgreed) * 100) / 100);
    const balanceUsd = Math.max(0, Math.round((totalUsd - paidUsd) * 100) / 100);

    return {
      orderCurrency,
      totalAgreed: Math.round(totalAgreed * 100) / 100,
      paidAgreed: Math.round(paidAgreed * 100) / 100,
      balanceAgreed,
      totalUsd: Math.round(totalUsd * 100) / 100,
      paidUsd: Math.round(paidUsd * 100) / 100,
      balanceUsd,
    };
  }

  static async listDebts() {
    const suppliers = await prisma.supplier.findMany({
      where: { isActive: true },
      include: {
        orders: {
          where: { status: { not: OrderStatus.CANCELADA } },
          select: {
            id: true,
            orderNumber: true,
            currency: true,
            total: true,
            totalAmount: true,
            totalAmountBs: true,
            totalAmountUsd: true,
            currencyId: true,
            exchangeRate: true,
            paymentStatus: true,
            createdAt: true,
            payments: {
              select: {
                amount: true,
                amountPaid: true,
                currencyId: true,
                transactionCurrency: true,
                exchangeRate: true,
                paymentDate: true,
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    return suppliers.map((supplier) => {
      let totalPurchasedBs = 0;
      let totalPaidBs = 0;
      let balanceBs = 0;

      let totalPurchasedUsd = 0;
      let totalPaidUsd = 0;
      let balanceUsd = 0;

      let totalPurchasedEur = 0;
      let totalPaidEur = 0;
      let balanceEur = 0;

      const orders = supplier.orders.map((order) => {
        const sum = this.summarizeOrder(order);
        if (sum.orderCurrency === 'VED') {
          totalPurchasedBs += sum.totalAgreed;
          totalPaidBs += sum.paidAgreed;
          balanceBs += sum.balanceAgreed;
        } else if (sum.orderCurrency === 'EUR') {
          totalPurchasedEur += sum.totalAgreed;
          totalPaidEur += sum.paidAgreed;
          balanceEur += sum.balanceAgreed;
        } else {
          totalPurchasedUsd += sum.totalAgreed;
          totalPaidUsd += sum.paidAgreed;
          balanceUsd += sum.balanceAgreed;
        }
        return {
          ...order,
          ...sum,
        };
      });

      const hasDebt = balanceBs > 0.01 || balanceUsd > 0.01 || balanceEur > 0.01;

      return {
        id: supplier.id,
        name: supplier.name,
        rifOrId: supplier.rifOrId,
        // Balances separados en las 3 Monedas
        balanceBs: Math.round(balanceBs * 100) / 100,
        balanceUsd: Math.round(balanceUsd * 100) / 100,
        balanceEur: Math.round(balanceEur * 100) / 100,
        totalPurchasedBs: Math.round(totalPurchasedBs * 100) / 100,
        totalPaidBs: Math.round(totalPaidBs * 100) / 100,
        totalPurchasedUsd: Math.round(totalPurchasedUsd * 100) / 100,
        totalPaidUsd: Math.round(totalPaidUsd * 100) / 100,
        totalPurchasedEur: Math.round(totalPurchasedEur * 100) / 100,
        totalPaidEur: Math.round(totalPaidEur * 100) / 100,
        totalPaidThisMonthUsd: 0,
        status: hasDebt ? 'CON_DEUDA' : 'SOLVENTE',
      };
    });
  }

  static async getStatement(id: number) {
    const supplier = await prisma.supplier.findUnique({
      where: { id },
      include: {
        orders: {
          where: { status: { not: OrderStatus.CANCELADA } },
          include: {
            currencyRel: true,
            payments: {
              include: {
                currency: true,
                registeredBy: { select: { fullName: true, username: true } },
              },
              orderBy: { paymentDate: 'desc' },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!supplier) {
      throw createHttpError(404, 'Proveedor no encontrado', 'NOT_FOUND');
    }

    let totalPurchasedBs = 0;
    let totalPaidBs = 0;
    let balanceBs = 0;

    let totalPurchasedUsd = 0;
    let totalPaidUsd = 0;
    let balanceUsd = 0;

    let totalPurchasedEur = 0;
    let totalPaidEur = 0;
    let balanceEur = 0;

    const orders = supplier.orders.map((order) => {
      const sum = this.summarizeOrder(order);
      if (sum.orderCurrency === 'VED') {
        totalPurchasedBs += sum.totalAgreed;
        totalPaidBs += sum.paidAgreed;
        balanceBs += sum.balanceAgreed;
      } else if (sum.orderCurrency === 'EUR') {
        totalPurchasedEur += sum.totalAgreed;
        totalPaidEur += sum.paidAgreed;
        balanceEur += sum.balanceAgreed;
      } else {
        totalPurchasedUsd += sum.totalAgreed;
        totalPaidUsd += sum.paidAgreed;
        balanceUsd += sum.balanceAgreed;
      }
      return {
        ...order,
        ...sum,
      };
    });

    return {
      supplier: {
        id: supplier.id,
        name: supplier.name,
        rifOrId: supplier.rifOrId,
      },
      orders,
      balanceBs: Math.round(balanceBs * 100) / 100,
      balanceUsd: Math.round(balanceUsd * 100) / 100,
      balanceEur: Math.round(balanceEur * 100) / 100,
      totalPurchasedBs: Math.round(totalPurchasedBs * 100) / 100,
      totalPaidBs: Math.round(totalPaidBs * 100) / 100,
      totalPurchasedUsd: Math.round(totalPurchasedUsd * 100) / 100,
      totalPaidUsd: Math.round(totalPaidUsd * 100) / 100,
      totalPurchasedEur: Math.round(totalPurchasedEur * 100) / 100,
      totalPaidEur: Math.round(totalPaidEur * 100) / 100,
    };
  }

  static async registerPayment(data: RegisterSupplierPaymentDTO) {
    const rawAmount =
      data.amountPaid !== undefined && data.amountPaid !== null
        ? Number(data.amountPaid)
        : data.amount !== undefined && data.amount !== null
          ? Number(data.amount)
          : Number(data.amountUsd || 0);

    if (rawAmount <= 0) {
      throw new Error('El monto del pago debe ser mayor que 0');
    }

    const supplier = await prisma.supplier.findUnique({
      where: { id: data.supplierId },
      include: {
        orders: {
          where: { status: { not: OrderStatus.CANCELADA } },
          include: { payments: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!supplier) {
      throw createHttpError(404, 'Proveedor no encontrado', 'NOT_FOUND');
    }

    const targetCurr = (data.transactionCurrency || 'USD').trim().toUpperCase() === 'VES' ? 'VED' : (data.transactionCurrency || 'USD').trim().toUpperCase();

    // Buscar primero una orden pendiente en la misma moneda del pago
    let target = supplier.orders.find((order) => {
      const summary = this.summarizeOrder(order);
      return summary.orderCurrency === targetCurr && summary.balanceAgreed > 0.009;
    });

    // Si no hay en la misma moneda, tomar la primera con saldo pendiente
    if (!target) {
      target = supplier.orders.find((order) => {
        const summary = this.summarizeOrder(order);
        return summary.balanceAgreed > 0.009;
      });
    }
    if (!target) {
      throw createHttpError(
        409,
        'El proveedor no tiene saldo pendiente',
        'CONFLICT'
      );
    }

    return PurchaseFinanceService.registerPayment({
      orderId: target.id,
      method: data.method,
      paymentMethod: data.paymentMethod as any,
      sourceAccountId: data.sourceAccountId,
      amount: rawAmount,
      amountPaid: rawAmount,
      transactionCurrency: data.transactionCurrency || 'USD',
      exchangeRate: data.exchangeRate,
      bankName: data.bankName,
      referenceNumber: data.referenceNumber,
      paymentDate: data.paymentDate ?? new Date(),
      receiptImageUrl: data.receiptImageUrl ?? data.notes,
      reviewedBy: data.reviewedBy,
      authorizedBy: data.authorizedBy,
      approvedBy: data.approvedBy,
      registeredById: data.registeredById,
    });
  }
  static async listSuppliers(
    search?: string,
    includeInactive = false,
    type?: SupplierType,
    exactType?: SupplierType
  ) {
    const typeFilter = exactType
      ? { supplierType: exactType }
      : type === SupplierType.VENTAS
        ? { supplierType: { in: [SupplierType.VENTAS, SupplierType.AMBOS] } }
        : type === SupplierType.SERVICIOS
          ? {
              supplierType: {
                in: [SupplierType.SERVICIOS, SupplierType.AMBOS],
              },
            }
          : type === SupplierType.AMBOS
            ? { supplierType: SupplierType.AMBOS }
            : {};

    return prisma.supplier.findMany({
      where: {
        ...(includeInactive ? {} : { isActive: true }),
        ...typeFilter,
        ...(search
          ? {
              OR: [
                { rifOrId: { contains: search, mode: 'insensitive' } },
                { name: { contains: search, mode: 'insensitive' } },
                { contactName: { contains: search, mode: 'insensitive' } },
                { phone: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { name: 'asc' },
    });
  }

  static async getSupplierById(id: number) {
    const supplier = await prisma.supplier.findUnique({
      where: { id },
      include: {
        _count: {
          select: { orders: true, directPayments: true },
        },
        orders: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            orderNumber: true,
            status: true,
            paymentStatus: true,
            receptionStatus: true,
            total: true,
            totalAmountUsd: true,
            totalAmountBs: true,
            currency: true,
            createdAt: true,
          },
        },
        directPayments: {
          take: 10,
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            serviceOrderNumber: true,
            paymentOrderNumber: true,
            concept: true,
            status: true,
            amountPaid: true,
            transactionCurrency: true,
            equivalentAmountUsd: true,
            createdAt: true,
          },
        },
      },
    });

    if (!supplier) {
      const error: any = new Error('Proveedor no encontrado');
      error.statusCode = 404;
      error.status = 'NOT_FOUND';
      throw error;
    }

    return serializeBigInt({
      ...supplier,
      rif: supplier.rifOrId,
    });
  }

  static async createSupplier(data: CreateSupplierDTO) {
    const cleanRif = normalizeAndValidateRif(data.rifOrId);
    const cleanPhone = normalizeAndValidatePhone(data.phone);
    const cleanName = normalizeSupplierName(data.name);

    if (!cleanName) {
      throw createHttpError(
        400,
        'La razón social (nombre) es obligatoria y no puede estar vacía',
        'VALIDATION_ERROR'
      );
    }

    const resolvedType =
      data.supplierType &&
      Object.values(SupplierType).includes(data.supplierType)
        ? data.supplierType
        : SupplierType.VENTAS;

    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(730200)`;

      const existingByRif = await tx.supplier.findUnique({
        where: { rifOrId: cleanRif },
      });

      if (existingByRif) {
        const error = createHttpError(
          409,
          `Ya existe un proveedor registrado con el RIF/ID ${cleanRif} (${existingByRif.name})`,
          'CONFLICT'
        );
        error.existingSupplier = existingByRif;
        throw error;
      }

      const existingByName = await tx.supplier.findFirst({
        where: {
          name: { equals: cleanName, mode: 'insensitive' },
        },
      });

      if (existingByName) {
        const error = createHttpError(
          409,
          `Ya existe un proveedor registrado con la razón social "${existingByName.name}" (${existingByName.rifOrId})`,
          'CONFLICT'
        );
        error.existingSupplier = existingByName;
        throw error;
      }

      return tx.supplier.create({
        data: {
          rifOrId: cleanRif,
          name: cleanName,
          supplierType: resolvedType,
          contactName: data.contactName ? data.contactName.trim() : null,
          phone: cleanPhone,
          email: data.email ? data.email.trim().toLowerCase() : null,
          address: data.address ? data.address.trim() : null,
        },
      });
    });
  }

  static async updateSupplier(id: number, data: UpdateSupplierDTO) {
    const cleanPhone =
      data.phone !== undefined ? normalizeAndValidatePhone(data.phone) : undefined;

    const resolvedType =
      data.supplierType !== undefined &&
      Object.values(SupplierType).includes(data.supplierType)
        ? data.supplierType
        : undefined;

    let cleanRif: string | undefined;
    if (data.rifOrId !== undefined) {
      cleanRif = normalizeAndValidateRif(data.rifOrId);
    }

    let cleanName: string | undefined;
    if (data.name !== undefined) {
      cleanName = normalizeSupplierName(data.name);
      if (!cleanName) {
        throw createHttpError(
          400,
          'La razón social (nombre) no puede estar vacía',
          'VALIDATION_ERROR'
        );
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(730200)`;

      const supplier = await tx.supplier.findUnique({ where: { id } });

      if (!supplier) {
        throw createHttpError(404, 'Proveedor no encontrado', 'NOT_FOUND');
      }

      if (cleanRif !== undefined) {
        const duplicateRif = await tx.supplier.findFirst({
          where: {
            rifOrId: cleanRif,
            id: { not: id },
          },
        });

        if (duplicateRif) {
          throw createHttpError(
            409,
            'Ya existe otro proveedor registrado con este RIF o identificación',
            'CONFLICT'
          );
        }
      }

      if (cleanName !== undefined) {
        const duplicateName = await tx.supplier.findFirst({
          where: {
            name: { equals: cleanName, mode: 'insensitive' },
            id: { not: id },
          },
        });

        if (duplicateName) {
          throw createHttpError(
            409,
            `Ya existe otro proveedor registrado con la razón social "${duplicateName.name}"`,
            'CONFLICT'
          );
        }
      }

      return tx.supplier.update({
        where: { id },
        data: {
          ...(cleanRif !== undefined ? { rifOrId: cleanRif } : {}),
          ...(cleanName !== undefined ? { name: cleanName } : {}),
          ...(resolvedType !== undefined ? { supplierType: resolvedType } : {}),
          ...(data.contactName !== undefined
            ? { contactName: data.contactName ? data.contactName.trim() : null }
            : {}),
          ...(cleanPhone !== undefined ? { phone: cleanPhone } : {}),
          ...(data.email !== undefined
            ? { email: data.email ? data.email.trim().toLowerCase() : null }
            : {}),
          ...(data.address !== undefined
            ? { address: data.address ? data.address.trim() : null }
            : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        },
        include: {
          _count: {
            select: { orders: true, directPayments: true },
          },
        },
      });
    });

    return serializeBigInt({
      ...updated,
      rif: updated.rifOrId,
    });
  }

  static async deleteSupplier(id: number) {
    const supplier = await prisma.supplier.findUnique({
      where: { id },
      include: {
        _count: {
          select: { orders: true, directPayments: true, paymentOrders: true },
        },
      },
    });

    if (!supplier) {
      const error: any = new Error('Proveedor no encontrado');
      error.statusCode = 404;
      error.status = 'NOT_FOUND';
      throw error;
    }

    if (supplier._count.orders > 0) {
      const error: any = new Error(
        'No se puede eliminar el proveedor porque tiene órdenes de compra en el historial. Inactívelo en su lugar.'
      );
      error.statusCode = 409;
      error.status = 'CONFLICT';
      throw error;
    }

    if (
      supplier._count.directPayments > 0 ||
      supplier._count.paymentOrders > 0
    ) {
      const error: any = new Error(
        'No se puede eliminar el proveedor porque tiene órdenes de servicio o pago en el historial. Inactívelo en su lugar.'
      );
      error.statusCode = 409;
      error.status = 'CONFLICT';
      throw error;
    }

    return prisma.supplier.delete({
      where: { id },
    });
  }
}
