import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import {
  OrderStatus,
  PaymentStatus,
  PurchaseRequisitionStatus,
  ReceptionStatus,
  BatchStatus,
  StockMovementType,
  SupplierType,
  Prisma,
} from '@prisma/client';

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

export interface ReceiveOrderItemDTO {
  orderItemId: bigint;
  quantityReceived: number;
  lotNumber: string;
  expirationDate?: Date | null;
  locationId?: number;
  requiresQuarantine?: boolean;
}

export interface ReceiveOrderDTO {
  orderId: bigint;
  receivedById: number;
  notes?: string | null;
  items: ReceiveOrderItemDTO[];
}

export interface CreateOrderItemDTO {
  productId: bigint;
  unitId: number;
  quantityOrdered: number;
  unitPrice: number;
  isExempt?: boolean;
}

export interface CreateOrderDTO {
  supplierId: number;
  currencyId?: number;
  currency?: string;
  exchangeRate?: number;
  requisitionId?: bigint | null;
  notes?: string | null;
  createdById: number;
  items: CreateOrderItemDTO[];
}

export interface UpdateOrderDTO {
  supplierId: number;
  currencyId?: number;
  currency?: string;
  exchangeRate?: number;
  requisitionId?: bigint | null;
  notes?: string | null;
  items: CreateOrderItemDTO[];
}

export class OrderService {
  static async listOrders(filter?: { status?: string; search?: string }) {
    const whereClause: Prisma.OrderWhereInput = {
      ...(filter?.status &&
      Object.values(OrderStatus).includes(filter.status as OrderStatus)
        ? { status: filter.status as OrderStatus }
        : {}),
      ...(filter?.search
        ? {
            OR: [
              { orderNumber: { contains: filter.search, mode: 'insensitive' } },
              {
                supplier: {
                  name: { contains: filter.search, mode: 'insensitive' },
                },
              },
              {
                supplier: {
                  rifOrId: { contains: filter.search, mode: 'insensitive' },
                },
              },
            ],
          }
        : {}),
    };

    return prisma.order.findMany({
      where: whereClause,
      include: {
        supplier: true,
        currencyRel: true,
        requisition: {
          select: {
            id: true,
            requisitionNumber: true,
            departmentSection: true,
          },
        },
        createdBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
        items: {
          include: {
            product: {
              include: { baseUnit: true, purchaseUnit: true },
            },
            unit: true,
          },
        },
        payments: true,
        invoices: true,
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
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  static async getOrderById(id: bigint) {
    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        supplier: true,
        currencyRel: true,
        requisition: {
          select: {
            id: true,
            requisitionNumber: true,
            departmentSection: true,
          },
        },
        createdBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
        items: {
          include: {
            product: {
              include: { baseUnit: true, purchaseUnit: true },
            },
            unit: true,
          },
        },
        payments: {
          include: {
            sourceAccount: true,
          },
          orderBy: { paymentDate: 'desc' },
        },
        invoices: true,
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
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!order) {
      throw createHttpError(404, 'Orden de compra no encontrada', 'NOT_FOUND');
    }

    return order;
  }

  static async computeOrderCalculations(data: {
    supplierId: number;
    currency?: string;
    currencyId?: number;
    exchangeRate?: number;
    items: CreateOrderItemDTO[];
  }) {
    if (!data.supplierId || Number(data.supplierId) <= 0) {
      throw new Error('Debe seleccionar un proveedor registrado para la orden de compra');
    }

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
        409,
        'El proveedor seleccionado se encuentra inactivo y no puede utilizarse en órdenes de compra',
        'CONFLICT'
      );
    }

    if (supplier.supplierType === SupplierType.SERVICIOS) {
      throw createHttpError(
        400,
        'El proveedor seleccionado es exclusivo de SERVICIOS y no puede utilizarse en órdenes de compra de inventario físico'
      );
    }

    if (!data.items || data.items.length === 0) {
      throw new Error('La orden de compra debe incluir al menos un renglón/ítem');
    }

    let currencyCode = (data.currency || '').trim().toUpperCase();
    if (currencyCode === 'VES') currencyCode = 'VED';

    let currency = null;
    if (data.currencyId !== undefined) {
      currency = await prisma.currency.findUnique({
        where: { id: data.currencyId },
        include: {
          exchanges: {
            orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
            take: 1,
          },
        },
      });
      if (!currency) {
        throw createHttpError(
          404,
          `La moneda con ID ${data.currencyId} no existe`,
          'NOT_FOUND'
        );
      }
      if (!currencyCode) {
        currencyCode = currency.code === 'VES' ? 'VED' : currency.code;
      }
    }

    if (!currency && currencyCode) {
      currency = await prisma.currency.findFirst({
        where: {
          OR: [
            { code: currencyCode },
            ...(currencyCode === 'VED' ? [{ code: 'VES' }] : []),
          ],
        },
        include: {
          exchanges: {
            orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
            take: 1,
          },
        },
      });
      if (!currency) {
        throw createHttpError(
          404,
          `La moneda "${currencyCode}" no existe en el sistema`,
          'NOT_FOUND'
        );
      }
    }

    if (!currencyCode) {
      currencyCode = 'USD';
    }

    if (
      data.exchangeRate !== undefined &&
      (!Number.isFinite(Number(data.exchangeRate)) ||
        Number(data.exchangeRate) <= 0)
    ) {
      throw createHttpError(
        400,
        'La tasa de cambio debe ser un número mayor a 0'
      );
    }

    const resolvedCurrencyId =
      currency?.id ??
      (currencyCode === 'VED' || currencyCode === 'VES' ? 2 : currencyCode === 'EUR' ? 3 : 1);

    // Obtener tasa BCV oficial USD -> Bs.
    const vesCurrency = await prisma.currency.findFirst({
      where: { code: { in: ['VES', 'VED'] } },
      include: {
        exchanges: {
          orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
    });
    const defaultBcvUsdRate = vesCurrency?.exchanges[0]?.rate
      ? Number(vesCurrency.exchanges[0].rate)
      : 75.0;

    let exchangeRate = Number(data.exchangeRate || 0);
    if (!exchangeRate || exchangeRate <= 0) {
      if (currencyCode === 'VED' || currencyCode === 'VES') {
        exchangeRate = defaultBcvUsdRate;
      } else if (currencyCode === 'EUR') {
        const eurCurrency = await prisma.currency.findUnique({
          where: { code: 'EUR' },
          include: {
            exchanges: {
              orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
              take: 1,
            },
          },
        });
        exchangeRate = eurCurrency?.exchanges[0]?.rate
          ? Number(eurCurrency.exchanges[0].rate)
          : 81.5;
      } else {
        // USD
        exchangeRate = defaultBcvUsdRate;
      }
    }

    let taxableAmount = 0;
    let exemptAmount = 0;

    const processedItems: {
      productId: bigint;
      unitId: number;
      quantityOrdered: number;
      multiplier: number;
      baseQuantity: number;
      unitPrice: number;
      taxRate: number;
      isExempt: boolean;
      totalLine: number;
    }[] = [];

    for (const item of data.items) {
      if (
        !Number.isFinite(item.quantityOrdered) ||
        item.quantityOrdered <= 0
      ) {
        throw createHttpError(
          400,
          'La cantidad ordenada (quantityOrdered) debe ser mayor a 0'
        );
      }

      if (!Number.isFinite(item.unitPrice) || item.unitPrice <= 0) {
        throw createHttpError(
          400,
          'El precio unitario (unitPrice) debe ser mayor a 0'
        );
      }

      const product = await prisma.product.findUnique({
        where: { id: item.productId },
      });

      if (!product) {
        throw createHttpError(
          404,
          `Producto con ID ${item.productId} no encontrado`,
          'NOT_FOUND'
        );
      }

      if (!product.isActive) {
        throw createHttpError(
          409,
          `El producto "${product.name}" está deshabilitado y no puede incluirse en nuevas órdenes de compra.`,
          'CONFLICT'
        );
      }

      const unit = await prisma.unit.findUnique({
        where: { id: item.unitId },
        select: { id: true },
      });
      if (!unit) {
        throw createHttpError(
          404,
          `La unidad de medida con ID ${item.unitId} no existe`,
          'NOT_FOUND'
        );
      }

      let multiplier = 1.0;
      if (product.baseUnitId !== item.unitId) {
        multiplier =
          Number(product.conversionFactor) > 0
            ? Number(product.conversionFactor)
            : 1.0;
      }

      const baseQuantity = item.quantityOrdered * multiplier;
      if (!Number.isFinite(baseQuantity) || baseQuantity >= 10_000_000_000) {
        throw createHttpError(
          400,
          'La cantidad base resultante (quantityOrdered × factor de conversión) excede el límite permitido'
        );
      }
      const isExempt = item.isExempt ?? product.isTaxExempt;
      const taxRate = isExempt ? 0.0 : 16.0;
      const lineSubtotal =
        Math.round(item.quantityOrdered * item.unitPrice * 100) / 100;
      const lineTax = isExempt
        ? 0.0
        : Math.round(lineSubtotal * 0.16 * 100) / 100;
      const totalLine = Math.round((lineSubtotal + lineTax) * 100) / 100;
      if (!Number.isFinite(totalLine) || totalLine >= 1e16) {
        throw createHttpError(
          400,
          'El monto de línea excede el límite máximo permitido'
        );
      }

      if (isExempt) {
        exemptAmount += lineSubtotal;
      } else {
        taxableAmount += lineSubtotal;
      }

      processedItems.push({
        productId: item.productId,
        unitId: item.unitId,
        quantityOrdered: item.quantityOrdered,
        multiplier,
        baseQuantity,
        unitPrice: item.unitPrice,
        taxRate,
        isExempt,
        totalLine,
      });
    }

    taxableAmount = Math.round(taxableAmount * 100) / 100;
    exemptAmount = Math.round(exemptAmount * 100) / 100;
    const taxAmount = Math.round(taxableAmount * 0.16 * 100) / 100;
    const totalAmount =
      Math.round((taxableAmount + exemptAmount + taxAmount) * 100) / 100;

    let totalAmountBs = 0;
    let totalAmountUsd = 0;
    let taxableAmountUsd = 0;
    let exemptAmountUsd = 0;
    let taxAmountUsd = 0;

    if (currencyCode === 'VED' || currencyCode === 'VES') {
      // Orden en Bolívares
      totalAmountBs = totalAmount;
      totalAmountUsd =
        exchangeRate > 0
          ? Math.round((totalAmount / exchangeRate) * 100) / 100
          : totalAmount;
      taxableAmountUsd =
        exchangeRate > 0
          ? Math.round((taxableAmount / exchangeRate) * 100) / 100
          : taxableAmount;
      exemptAmountUsd =
        exchangeRate > 0
          ? Math.round((exemptAmount / exchangeRate) * 100) / 100
          : exemptAmount;
      taxAmountUsd =
        exchangeRate > 0
          ? Math.round((taxAmount / exchangeRate) * 100) / 100
          : taxAmount;
    } else if (currencyCode === 'EUR') {
      // Orden en Euros
      totalAmountBs = Math.round(totalAmount * exchangeRate * 100) / 100;
      totalAmountUsd =
        defaultBcvUsdRate > 0
          ? Math.round((totalAmountBs / defaultBcvUsdRate) * 100) / 100
          : totalAmount;
      const factor = totalAmount > 0 ? totalAmountUsd / totalAmount : 1.0;
      taxableAmountUsd = Math.round(taxableAmount * factor * 100) / 100;
      exemptAmountUsd = Math.round(exemptAmount * factor * 100) / 100;
      taxAmountUsd = Math.round(taxAmount * factor * 100) / 100;
    } else {
      // Orden en USD
      totalAmountUsd = totalAmount;
      totalAmountBs = Math.round(totalAmount * exchangeRate * 100) / 100;
      taxableAmountUsd = taxableAmount;
      exemptAmountUsd = exemptAmount;
      taxAmountUsd = taxAmount;
    }

    const subtotal = Math.round((taxableAmount + exemptAmount) * 100) / 100;
    const taxTotal = taxAmount;
    const total = totalAmount;

    if (
      !Number.isFinite(totalAmount) ||
      !Number.isFinite(totalAmountBs) ||
      !Number.isFinite(totalAmountUsd) ||
      totalAmount >= 1e16 ||
      totalAmountBs >= 1e16 ||
      totalAmountUsd >= 1e16
    ) {
      throw createHttpError(
        400,
        'El monto total calculado de la orden excede el límite máximo permitido'
      );
    }

    return {
      supplierId: Number(data.supplierId),
      currencyCode,
      resolvedCurrencyId,
      exchangeRate,
      subtotal,
      taxTotal,
      total,
      taxableAmount,
      exemptAmount,
      taxAmount,
      totalAmount,
      taxableAmountUsd,
      exemptAmountUsd,
      taxAmountUsd,
      totalAmountUsd,
      totalAmountBs,
      processedItems,
    };
  }

  static async createOrderInTx(
    tx: Prisma.TransactionClient,
    data: CreateOrderDTO,
    precomputed?: Awaited<ReturnType<typeof OrderService.computeOrderCalculations>>
  ) {
    const calc =
      precomputed ??
      (await this.computeOrderCalculations({
        supplierId: data.supplierId,
        currency: data.currency,
        currencyId: data.currencyId,
        exchangeRate: data.exchangeRate,
        items: data.items,
      }));

    // Orden global de bloqueos: SIEMPRE bloquear primero purchase_requisitions FOR UPDATE
    // y luego pg_advisory_xact_lock(7001001) para prevenir deadlocks ABBA (40P01).
    if (data.requisitionId) {
      const reqRows = await tx.$queryRaw<
        { id: bigint; status: PurchaseRequisitionStatus }[]
      >`SELECT id, status FROM purchase_requisitions WHERE id = ${data.requisitionId} FOR UPDATE`;
      const req = reqRows[0];
      if (!req) {
        throw createHttpError(
          404,
          `La requisición con ID ${data.requisitionId} no existe`,
          'NOT_FOUND'
        );
      }
      if (req.status !== PurchaseRequisitionStatus.EN_COTIZACION) {
        throw createHttpError(
          409,
          `La requisición #${data.requisitionId} se encuentra en estado ${req.status} y solo puede adjudicarse desde EN_COTIZACION`,
          'CONFLICT'
        );
      }
    }

    // Serializar la asignación de correlativo anual para evitar colisiones P2002
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7001001)`;

    const currentYear = new Date().getFullYear();
    const latestOrder = await tx.order.findFirst({
      where: { orderNumber: { startsWith: `ORD-${currentYear}-` } },
      orderBy: { orderNumber: 'desc' },
    });

    let nextSeq = 1;
    if (latestOrder) {
      const parts = latestOrder.orderNumber.split('-');
      const seqStr = parts[2];
      const seq = seqStr ? parseInt(seqStr, 10) : NaN;
      if (!isNaN(seq)) nextSeq = seq + 1;
    }
    const orderNumber = `ORD-${currentYear}-${String(nextSeq).padStart(4, '0')}`;

    const createdOrder = await tx.order.create({
      data: {
        orderNumber,
        supplierId: calc.supplierId,
        currency: calc.currencyCode,
        currencyId: calc.resolvedCurrencyId,
        exchangeRate: calc.exchangeRate,
        status: OrderStatus.BORRADOR,
        paymentStatus: PaymentStatus.PENDIENTE,
        receptionStatus: ReceptionStatus.PENDIENTE,
        subtotal: calc.subtotal,
        taxTotal: calc.taxTotal,
        total: calc.total,
        taxableAmount: calc.taxableAmount,
        exemptAmount: calc.exemptAmount,
        taxAmount: calc.taxAmount,
        totalAmount: calc.totalAmount,
        taxableAmountUsd: calc.taxableAmountUsd,
        exemptAmountUsd: calc.exemptAmountUsd,
        taxAmountUsd: calc.taxAmountUsd,
        totalAmountUsd: calc.totalAmountUsd,
        totalAmountBs: calc.totalAmountBs,
        requisitionId: data.requisitionId ?? null,
        notes: data.notes ?? null,
        createdById: data.createdById,
        items: {
          create: calc.processedItems.map((pi) => ({
            productId: pi.productId,
            unitId: pi.unitId,
            quantityOrdered: pi.quantityOrdered,
            multiplier: pi.multiplier,
            baseQuantity: pi.baseQuantity,
            unitPrice: pi.unitPrice,
            taxRate: pi.taxRate,
            isExempt: pi.isExempt,
            totalLine: pi.totalLine,
          })),
        },
      },
      include: {
        items: {
          include: {
            product: {
              include: { baseUnit: true, purchaseUnit: true },
            },
            unit: true,
          },
        },
        supplier: true,
        currencyRel: true,
        requisition: {
          select: {
            id: true,
            requisitionNumber: true,
            departmentSection: true,
          },
        },
      },
    });

    if (data.requisitionId) {
      await tx.purchaseRequisition.update({
        where: { id: data.requisitionId },
        data: { status: PurchaseRequisitionStatus.ADJUDICADA },
      });
    }

    return createdOrder;
  }

  static async createOrder(data: CreateOrderDTO) {
    const calc = await this.computeOrderCalculations({
      supplierId: data.supplierId,
      currency: data.currency,
      currencyId: data.currencyId,
      exchangeRate: data.exchangeRate,
      items: data.items,
    });

    return prisma.$transaction((tx) => this.createOrderInTx(tx, data, calc));
  }

  static async updateOrder(orderId: bigint, data: UpdateOrderDTO) {
    const existing = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        _count: {
          select: {
            invoices: true,
            payments: true,
            paymentOrders: true,
            stockMovements: true,
          },
        },
      },
    });

    if (!existing) {
      throw createHttpError(404, 'Orden de compra no encontrada', 'NOT_FOUND');
    }

    if (existing.status !== OrderStatus.BORRADOR) {
      throw createHttpError(
        409,
        `Solo se pueden modificar órdenes de compra en estado BORRADOR. La orden actual se encuentra en estado ${existing.status}.`,
        'CONFLICT'
      );
    }

    if (
      existing._count.invoices > 0 ||
      existing._count.payments > 0 ||
      existing._count.paymentOrders > 0 ||
      existing._count.stockMovements > 0
    ) {
      throw createHttpError(
        409,
        'No se puede modificar una orden que ya posee recepciones, facturas, pagos u órdenes de pago asociadas',
        'CONFLICT'
      );
    }

    const calc = await this.computeOrderCalculations({
      supplierId: data.supplierId,
      currency: data.currency,
      currencyId: data.currencyId,
      exchangeRate: data.exchangeRate,
      items: data.items,
    });

    return prisma.$transaction(async (tx) => {
      // Eliminar renglones anteriores
      await tx.orderItem.deleteMany({
        where: { orderId },
      });

      // Actualizar cabecera e insertar nuevos renglones
      const updatedOrder = await tx.order.update({
        where: { id: orderId },
        data: {
          supplierId: calc.supplierId,
          currency: calc.currencyCode,
          currencyId: calc.resolvedCurrencyId,
          exchangeRate: calc.exchangeRate,
          subtotal: calc.subtotal,
          taxTotal: calc.taxTotal,
          total: calc.total,
          taxableAmount: calc.taxableAmount,
          exemptAmount: calc.exemptAmount,
          taxAmount: calc.taxAmount,
          totalAmount: calc.totalAmount,
          taxableAmountUsd: calc.taxableAmountUsd,
          exemptAmountUsd: calc.exemptAmountUsd,
          taxAmountUsd: calc.taxAmountUsd,
          totalAmountUsd: calc.totalAmountUsd,
          totalAmountBs: calc.totalAmountBs,
          requisitionId: data.requisitionId !== undefined ? data.requisitionId : existing.requisitionId,
          notes: data.notes !== undefined ? (data.notes ? String(data.notes) : null) : existing.notes,
          items: {
            create: calc.processedItems.map((pi) => ({
              productId: pi.productId,
              unitId: pi.unitId,
              quantityOrdered: pi.quantityOrdered,
              multiplier: pi.multiplier,
              baseQuantity: pi.baseQuantity,
              unitPrice: pi.unitPrice,
              taxRate: pi.taxRate,
              isExempt: pi.isExempt,
              totalLine: pi.totalLine,
            })),
          },
        },
        include: {
          items: {
            include: {
              product: {
                include: { baseUnit: true, purchaseUnit: true },
              },
              unit: true,
            },
          },
          supplier: true,
          currencyRel: true,
          requisition: {
            select: {
              id: true,
              requisitionNumber: true,
              departmentSection: true,
            },
          },
        },
      });

      return updatedOrder;
    });
  }

  static async sendOrder(orderId: bigint) {
    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw createHttpError(404, 'Orden de compra no encontrada', 'NOT_FOUND');
      }

      const order = await tx.order.findUnique({
        where: { id: orderId },
      });

      if (!order) {
        throw createHttpError(404, 'Orden de compra no encontrada', 'NOT_FOUND');
      }

      if (order.status !== OrderStatus.BORRADOR) {
        throw createHttpError(
          409,
          `Solo se pueden enviar órdenes que se encuentren en estado BORRADOR. El estado actual es ${order.status}.`,
          'CONFLICT'
        );
      }

      return tx.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.ENVIADA,
        },
        include: {
          items: {
            include: {
              product: {
                include: { baseUnit: true, purchaseUnit: true },
              },
              unit: true,
            },
          },
          supplier: true,
          currencyRel: true,
          requisition: {
            select: {
              id: true,
              requisitionNumber: true,
              departmentSection: true,
            },
          },
          payments: {
            include: {
              sourceAccount: true,
            },
            orderBy: { paymentDate: 'desc' },
          },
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
            orderBy: { createdAt: 'desc' },
          },
        },
      });
    });
  }

  static async receiveOrder(data: ReceiveOrderDTO) {
    if (!data.items || data.items.length === 0) {
      throw new Error('Debe proporcionar al menos un ítem para recibir');
    }

    return prisma.$transaction(async (tx) => {
      // Bloqueo pesimista de fila para evitar doble ingreso de stock/lotes en concurrencia
      const locked = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM orders WHERE id = ${data.orderId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw createHttpError(404, 'Orden no encontrada', 'NOT_FOUND');
      }

      const order = await tx.order.findUnique({
        where: { id: data.orderId },
        include: { items: { include: { product: true } } },
      });

      if (!order) {
        throw createHttpError(404, 'Orden no encontrada', 'NOT_FOUND');
      }

      if (order.status === OrderStatus.BORRADOR) {
        throw createHttpError(
          409,
          'La orden de compra se encuentra en estado BORRADOR. Debe marcarla como ENVIADA antes de recibir mercancía física.',
          'CONFLICT'
        );
      }

      if (order.status === OrderStatus.CANCELADA) {
        throw createHttpError(
          409,
          'No se puede recibir mercancía de una orden cancelada',
          'CONFLICT'
        );
      }

      if (
        order.status === OrderStatus.COMPLETADA ||
        order.receptionStatus === ReceptionStatus.COMPLETO
      ) {
        throw createHttpError(
          409,
          'Esta orden ya fue recibida en su totalidad',
          'CONFLICT'
        );
      }

      const now = new Date();
      const todayUtc = Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate()
      );

      const seenOrderItemIds = new Set<string>();
      const requestedLocationIds = new Set<number>();
      for (const receivedItem of data.items) {
        const key = receivedItem.orderItemId.toString();
        if (seenOrderItemIds.has(key)) {
          throw createHttpError(
            400,
            `El ítem de orden #${key} está duplicado en la misma recepción`
          );
        }
        seenOrderItemIds.add(key);

        if (
          !Number.isFinite(receivedItem.quantityReceived) ||
          receivedItem.quantityReceived <= 0
        ) {
          throw createHttpError(
            400,
            'La cantidad recibida (quantityReceived) debe ser mayor a 0'
          );
        }

        if (!receivedItem.lotNumber || receivedItem.lotNumber.trim().length === 0) {
          throw createHttpError(
            400,
            'El número de lote (lotNumber) es obligatorio y no puede estar vacío'
          );
        }

        const matchedOrderItem = order.items.find(
          (it) => it.id === receivedItem.orderItemId
        );
        if (!matchedOrderItem) {
          throw createHttpError(
            404,
            `El ítem de orden #${key} no pertenece a esta orden de compra`
          );
        }

        const mustHaveExpiration =
          matchedOrderItem.product.requiresExpiration ||
          matchedOrderItem.product.isReagent ||
          matchedOrderItem.product.isLabReagent;

        const expDate = receivedItem.expirationDate ?? null;
        if (mustHaveExpiration && !expDate) {
          throw createHttpError(
            400,
            `El producto "${matchedOrderItem.product.name}" es perecedero y requiere fecha de vencimiento obligatoria`
          );
        }

        if (expDate !== null) {
          if (!(expDate instanceof Date) || Number.isNaN(expDate.getTime())) {
            throw createHttpError(
              400,
              'La fecha de vencimiento (expirationDate) no es válida'
            );
          }

          const expUtc = Date.UTC(
            expDate.getUTCFullYear(),
            expDate.getUTCMonth(),
            expDate.getUTCDate()
          );
          if (expUtc < todayUtc) {
            throw createHttpError(
              400,
              'No se puede recibir un lote con fecha de vencimiento ya pasada'
            );
          }
        }

        requestedLocationIds.add(receivedItem.locationId ?? 1);
      }

      const existingLocations = await tx.location.findMany({
        where: { id: { in: Array.from(requestedLocationIds) } },
        select: { id: true },
      });
      if (existingLocations.length !== requestedLocationIds.size) {
        throw createHttpError(
          404,
          'Una o más ubicaciones destino especificadas no existen',
          'NOT_FOUND'
        );
      }

      const currentYear = new Date().getFullYear();
      const moveReference = `MOV-REC-${currentYear}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const destinationLocationId = data.items[0]?.locationId ?? 1;

      const movement = await tx.stockMovement.create({
        data: {
          referenceNumber: moveReference,
          type: StockMovementType.ENTRADA_COMPRA,
          orderId: order.id,
          destinationLocationId,
          notes: data.notes ?? `Recepción de la orden ${order.orderNumber}`,
          createdById: data.receivedById,
        },
      });

      for (const receivedItem of data.items) {
        const orderItem = order.items.find(
          (item) => item.id === receivedItem.orderItemId
        );

        if (!orderItem) {
          throw new Error(
            `Ítem con ID ${receivedItem.orderItemId} no existe en la orden`
          );
        }

        const remaining =
          Number(orderItem.quantityOrdered) -
          Number(orderItem.quantityReceived) +
          Number(orderItem.quantityRejected);
        if (receivedItem.quantityReceived > remaining) {
          throw new Error(
            `La cantidad (${receivedItem.quantityReceived}) excede el saldo pendiente (${remaining})`
          );
        }

        const multiplier = Number(orderItem.multiplier);
        const baseQuantityToAdd = receivedItem.quantityReceived * multiplier;
        const targetLocationId =
          receivedItem.locationId ?? destinationLocationId;
        const costPerBaseUnit = Number(orderItem.unitPrice) / multiplier;

        // Modelo Híbrido Vía Verde / Ámbar:
        // Si requiresQuarantine es true (Vía Ámbar), entra a EN_CUARENTENA para inspección técnica.
        // Si requiresQuarantine es false o no viene (Vía Verde por defecto), entra directo a DISPONIBLE.
        const initialStatus =
          receivedItem.requiresQuarantine === true
            ? BatchStatus.EN_CUARENTENA
            : BatchStatus.DISPONIBLE;

        const normalizedLot = receivedItem.lotNumber.trim().toUpperCase();
        const existingBatch = await tx.stockBatch.findUnique({
          where: {
            productId_lotNumber_locationId: {
              productId: orderItem.productId,
              lotNumber: normalizedLot,
              locationId: targetLocationId,
            },
          },
          select: { id: true },
        });
        if (existingBatch) {
          throw createHttpError(
            409,
            `Ya existe un lote "${normalizedLot}" para este producto en la ubicación seleccionada`,
            'CONFLICT'
          );
        }

        const stockBatch = await tx.stockBatch.create({
          data: {
            productId: orderItem.productId,
            locationId: targetLocationId,
            lotNumber: normalizedLot,
            currentQuantity: baseQuantityToAdd,
            costPrice: costPerBaseUnit,
            expirationDate: receivedItem.expirationDate ?? null,
            status: initialStatus,
          },
        });

        await tx.stockMovementItem.create({
          data: {
            stockMovementId: movement.id,
            batchId: stockBatch.id,
            orderItemId: orderItem.id,
            quantity: baseQuantityToAdd,
            unitCost: costPerBaseUnit,
          },
        });

        await tx.orderItem.update({
          where: { id: orderItem.id },
          data: {
            quantityReceived: {
              increment: receivedItem.quantityReceived,
            },
          },
        });
      }

      const updatedOrder = await tx.order.findUnique({
        where: { id: data.orderId },
        include: { items: true },
      });

      const allCompleted = updatedOrder?.items.every(
        (item) =>
          Number(item.quantityReceived) - Number(item.quantityRejected) >=
          Number(item.quantityOrdered)
      );

      return tx.order.update({
        where: { id: data.orderId },
        data: {
          receptionStatus: allCompleted
            ? ReceptionStatus.COMPLETO
            : ReceptionStatus.PARCIAL,
          status: allCompleted ? OrderStatus.COMPLETADA : OrderStatus.PARCIAL,
        },
        include: {
          items: {
            include: {
              product: true,
              unit: true,
            },
          },
          supplier: true,
          currencyRel: true,
        },
      });
    });
  }
}
