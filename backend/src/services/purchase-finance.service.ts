import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { OrderStatus, PaymentMethod, PaymentStatus } from '@prisma/client';

const MAX_MONETARY_AMOUNT = 999_999_999_999_999.99;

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

function normalizeCurrencyCode(code?: string | null): string {
  const c = (code || 'USD').trim().toUpperCase();
  return c === 'VES' ? 'VED' : c;
}

function convertToOrderCurrency(
  amount: number,
  txCurrency: string,
  orderCurrency: string,
  rate: number,
  bcvUsd: number,
  bcvEur: number
): number {
  if (txCurrency === orderCurrency) {
    return amount;
  }
  if (orderCurrency === 'VED' && txCurrency === 'USD') {
    const r = rate > 0 ? rate : bcvUsd;
    return amount * r;
  }
  if (orderCurrency === 'USD' && txCurrency === 'VED') {
    const r = rate > 0 ? rate : bcvUsd;
    return r > 0 ? amount / r : amount;
  }
  if (orderCurrency === 'VED' && txCurrency === 'EUR') {
    const r = rate > 0 ? rate : bcvEur;
    return amount * r;
  }
  if (orderCurrency === 'EUR' && txCurrency === 'VED') {
    const r = rate > 0 ? rate : bcvEur;
    return r > 0 ? amount / r : amount;
  }
  if (orderCurrency === 'EUR' && txCurrency === 'USD') {
    const usdRate = rate > 1 ? rate : bcvUsd;
    return bcvEur > 0 ? (amount * usdRate) / bcvEur : amount;
  }
  if (orderCurrency === 'USD' && txCurrency === 'EUR') {
    const eurRate = rate > 0 ? rate : bcvEur;
    return bcvUsd > 0 ? (amount * eurRate) / bcvUsd : amount;
  }
  return amount;
}

export interface RegisterInvoiceDTO {
  orderId: bigint;
  invoiceNumber: string;
  controlNumber?: string | null;
  invoiceDate: Date;
  taxAmount: number;
  totalAmount: number;
  fileUrl?: string | null;
}

export interface RegisterPaymentDTO {
  orderId: bigint;
  method?: string; // 'TRANSFERENCIA', 'PAGO_MOVIL', 'EFECTIVO', 'ZELLE'
  paymentMethod?: PaymentMethod;
  sourceAccountId?: number | null;
  destinationAccount?: string | null;
  currencyId?: number;
  amount?: number;
  amountPaid?: number;
  transactionCurrency?: string;
  exchangeRate?: number | null;
  bankName?: string | null;
  referenceNumber?: string | null;
  paymentDate?: Date;
  receiptImageUrl?: string | null;
  reviewedBy?: string | null;
  authorizedBy?: string | null;
  approvedBy?: string | null;
  registeredById: number;
}

export class PurchaseFinanceService {
  /**
   * Registro de Factura Fiscal asociada a una Orden
   */
  static async registerInvoice(data: RegisterInvoiceDTO) {
    const trimmedNumber = data.invoiceNumber?.trim() ?? '';
    if (!trimmedNumber) {
      throw createHttpError(400, 'El número de factura (invoiceNumber) es obligatorio');
    }

    if (
      !(data.invoiceDate instanceof Date) ||
      Number.isNaN(data.invoiceDate.getTime())
    ) {
      throw createHttpError(400, 'La fecha de factura (invoiceDate) no es válida');
    }

    if (
      !Number.isFinite(data.totalAmount) ||
      data.totalAmount <= 0 ||
      data.totalAmount > MAX_MONETARY_AMOUNT
    ) {
      throw createHttpError(
        400,
        'El monto total de la factura (totalAmount) debe ser mayor a 0 y dentro del rango permitido'
      );
    }

    if (
      !Number.isFinite(data.taxAmount) ||
      data.taxAmount < 0 ||
      data.taxAmount > data.totalAmount
    ) {
      throw createHttpError(
        400,
        'El monto de impuesto (taxAmount) debe estar entre 0 y el total de la factura'
      );
    }

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM orders WHERE id = ${data.orderId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw createHttpError(404, 'Orden de compra no encontrada', 'NOT_FOUND');
      }

      const order = await tx.order.findUnique({
        where: { id: data.orderId },
        include: { invoices: true },
      });

      if (!order) {
        throw createHttpError(404, 'Orden de compra no encontrada', 'NOT_FOUND');
      }

      if (
        order.status === OrderStatus.BORRADOR ||
        order.status === OrderStatus.CANCELADA
      ) {
        throw createHttpError(
          409,
          `No se pueden registrar facturas para una orden en estado ${order.status}`,
          'CONFLICT'
        );
      }

      const duplicate = order.invoices.find(
        (inv) => inv.invoiceNumber.trim().toUpperCase() === trimmedNumber.toUpperCase()
      );
      if (duplicate) {
        throw createHttpError(
          409,
          `Ya existe una factura con número "${trimmedNumber}" registrada en esta orden`,
          'CONFLICT'
        );
      }

      const orderCurrency = normalizeCurrencyCode(order.currency);
      const orderTotalAgreed = Number(
        orderCurrency === 'VED'
          ? Number(order.totalAmountBs) > 0
            ? order.totalAmountBs
            : order.total
          : orderCurrency === 'EUR'
            ? order.total
            : Number(order.totalAmountUsd) > 0
              ? order.totalAmountUsd
              : order.total
      );

      const alreadyInvoiced = order.invoices.reduce(
        (acc, inv) => acc + Number(inv.totalAmount),
        0
      );
      const tolerance = orderCurrency === 'VED' ? 1.0 : 0.05;
      const newTotalInvoiced = Math.round((alreadyInvoiced + data.totalAmount) * 100) / 100;

      if (newTotalInvoiced > orderTotalAgreed + tolerance) {
        throw createHttpError(
          400,
          `El monto acumulado de facturas (${newTotalInvoiced.toFixed(2)} ${orderCurrency}) excede el total de la orden (${orderTotalAgreed.toFixed(2)} ${orderCurrency})`
        );
      }

      return tx.orderInvoice.create({
        data: {
          orderId: data.orderId,
          invoiceNumber: trimmedNumber,
          controlNumber: data.controlNumber ? data.controlNumber.trim() : null,
          invoiceDate: data.invoiceDate,
          taxAmount: data.taxAmount,
          totalAmount: data.totalAmount,
          fileUrl: data.fileUrl ?? null,
        },
      });
    });
  }

  /**
   * Registro de Pago / Abono con recalculo atómico de PaymentStatus y soporte multi-moneda / multi-método
   */
  static async registerPayment(data: RegisterPaymentDTO) {
    return prisma.$transaction(async (tx) => {
      // Bloqueo pesimista sobre la orden para evitar doble pago / sobrepago concurrente
      const locked = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM orders WHERE id = ${data.orderId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw createHttpError(404, 'Orden de compra no encontrada', 'NOT_FOUND');
      }

      const order = await tx.order.findUnique({
        where: { id: data.orderId },
        include: {
          currencyRel: true,
          supplier: true,
          payments: {
            include: {
              currency: true,
              sourceAccount: true,
            },
          },
        },
      });

      if (!order) {
        throw createHttpError(404, 'Orden de compra no encontrada', 'NOT_FOUND');
      }

      if (
        order.status === OrderStatus.BORRADOR ||
        order.status === OrderStatus.CANCELADA
      ) {
        throw createHttpError(
          409,
          `No se pueden registrar pagos para una orden en estado ${order.status}`,
          'CONFLICT'
        );
      }

      if (order.paymentStatus === PaymentStatus.PAGADO) {
        throw createHttpError(
          409,
          'Esta orden ya se encuentra totalmente pagada',
          'CONFLICT'
        );
      }

      // 1. Determinar monto pagado
      const rawAmount =
        data.amountPaid !== undefined && data.amountPaid !== null
          ? Number(data.amountPaid)
          : Number(data.amount || 0);

      if (
        !Number.isFinite(rawAmount) ||
        rawAmount <= 0 ||
        rawAmount > MAX_MONETARY_AMOUNT
      ) {
        throw createHttpError(
          400,
          'El monto del pago debe ser un número finito mayor a 0 y dentro del rango permitido'
        );
      }

      if (
        data.exchangeRate !== undefined &&
        data.exchangeRate !== null &&
        (!Number.isFinite(Number(data.exchangeRate)) ||
          Number(data.exchangeRate) <= 0)
      ) {
        throw createHttpError(
          400,
          'La tasa de cambio (exchangeRate) debe ser un número mayor a 0'
        );
      }

      if (
        data.paymentDate !== undefined &&
        (!(data.paymentDate instanceof Date) ||
          Number.isNaN(data.paymentDate.getTime()))
      ) {
        throw createHttpError(
          400,
          'La fecha de pago (paymentDate) no es válida'
        );
      }

      // 2. Determinar moneda de la transacción y de la orden
      const txCurrency = normalizeCurrencyCode(data.transactionCurrency);
      const orderCurrency = normalizeCurrencyCode(order.currency);

      // 3. Obtener o resolver tasas de cambio oficiales
      const currencies = await tx.currency.findMany({
        include: {
          exchanges: {
            orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
            take: 1,
          },
        },
      });
      const ves = currencies.find((c) => c.code === 'VES' || c.code === 'VED');
      const eur = currencies.find((c) => c.code === 'EUR');
      const bcvUsd = ves?.exchanges[0]?.rate ? Number(ves.exchanges[0].rate) : 75.0;
      const bcvEur = eur?.exchanges[0]?.rate ? Number(eur.exchanges[0].rate) : 81.5;

      let effectiveRate =
        data.exchangeRate !== undefined && data.exchangeRate !== null
          ? Number(data.exchangeRate)
          : null;
      if (!effectiveRate || effectiveRate <= 0) {
        if (
          (orderCurrency === 'VED' && txCurrency === 'USD') ||
          (orderCurrency === 'USD' && txCurrency === 'VED')
        ) {
          effectiveRate = bcvUsd;
        } else if (
          (orderCurrency === 'VED' && txCurrency === 'EUR') ||
          (orderCurrency === 'EUR' && txCurrency === 'VED')
        ) {
          effectiveRate = bcvEur;
        } else if (txCurrency === 'VED') {
          effectiveRate = bcvUsd;
        } else if (txCurrency === 'EUR') {
          effectiveRate = bcvEur;
        } else {
          effectiveRate = 1.0;
        }
      }

      // 4. Calcular amortizedAgreed (en la moneda pactada de la orden) y amortizedAmountUsd (en USD)
      let amortizedAgreed = convertToOrderCurrency(
        rawAmount,
        txCurrency,
        orderCurrency,
        effectiveRate,
        bcvUsd,
        bcvEur
      );

      // Amortización en USD referencial (Tasa EUR es en Bs./EUR)
      let amortizedAmountUsd = rawAmount;
      if (txCurrency === 'VED') {
        const usdDiv =
          orderCurrency === 'USD' && effectiveRate > 0 ? effectiveRate : bcvUsd;
        amortizedAmountUsd = usdDiv > 0 ? rawAmount / usdDiv : rawAmount;
      } else if (txCurrency === 'EUR') {
        const rateEur = effectiveRate > 0 ? effectiveRate : bcvEur;
        amortizedAmountUsd = bcvUsd > 0 ? (rawAmount * rateEur) / bcvUsd : rawAmount;
      } else {
        amortizedAmountUsd = rawAmount;
      }

      amortizedAgreed = Math.round(amortizedAgreed * 100) / 100;
      amortizedAmountUsd = Math.round(amortizedAmountUsd * 100) / 100;

      if (amortizedAgreed <= 0) {
        throw createHttpError(
          400,
          'El monto del pago es demasiado pequeño y amortiza 0.00 en la moneda de la orden'
        );
      }

      // 5. Determinar total contratado y acumulado abonado en la moneda de la orden
      const totalAgreed = Number(
        orderCurrency === 'VED'
          ? (Number(order.totalAmountBs) > 0 ? order.totalAmountBs : order.total)
          : orderCurrency === 'EUR'
            ? order.total
            : (Number(order.totalAmountUsd) > 0 ? order.totalAmountUsd : order.total)
      );

      const orderTotalUsd = Number(
        Number(order.totalAmountUsd) > 0
          ? order.totalAmountUsd
          : orderCurrency === 'USD'
            ? totalAgreed
            : bcvUsd > 0
              ? totalAgreed / bcvUsd
              : totalAgreed
      );

      let alreadyPaidAgreed = 0;
      let alreadyPaidUsd = 0;

      for (const p of order.payments) {
        let pCurr = (p.transactionCurrency || (p.currencyId === 1 ? 'USD' : 'VED')).trim().toUpperCase();
        if (pCurr === 'VES') pCurr = 'VED';

        const pAmt = Number(p.amountPaid ?? p.amount ?? 0);
        const pRate = Number(p.exchangeRate || 1.0);
        const pAmortUsd = Number(p.amortizedAmountUsd || 0);

        // En USD
        if (pAmortUsd > 0) {
          alreadyPaidUsd += pAmortUsd;
        } else if (pCurr === 'USD') {
          alreadyPaidUsd += pAmt;
        } else if (pCurr === 'VED' && pRate > 0) {
          alreadyPaidUsd += pAmt / pRate;
        } else if (pCurr === 'EUR') {
          alreadyPaidUsd += bcvUsd > 0 ? (pAmt * (pRate > 10 ? pRate : bcvEur)) / bcvUsd : pAmt;
        } else {
          alreadyPaidUsd += pAmt;
        }

        // En la moneda de la orden
        alreadyPaidAgreed += convertToOrderCurrency(
          pAmt,
          pCurr,
          orderCurrency,
          pRate,
          bcvUsd,
          bcvEur
        );
      }

      alreadyPaidAgreed = Math.round(alreadyPaidAgreed * 100) / 100;
      alreadyPaidUsd = Math.round(alreadyPaidUsd * 100) / 100;

      const remainingAgreed = Math.max(0, Math.round((totalAgreed - alreadyPaidAgreed) * 100) / 100);
      const tolerance = orderCurrency === 'VED' ? 1.0 : 0.05;

      // Validación de no sobrepasar la deuda
      if (amortizedAgreed > remainingAgreed + tolerance) {
        throw new Error(
          `El monto abonado (${amortizedAgreed.toFixed(2)} ${orderCurrency}) supera la deuda restante (${remainingAgreed.toFixed(2)} ${orderCurrency}) de la orden`
        );
      }

      // 6. Mapear método de pago
      const cleanMethod = (data.method || 'TRANSFERENCIA').toUpperCase();
      let mappedPaymentMethod: PaymentMethod = PaymentMethod.TRANSFERENCIA_NACIONAL;

      if (data.paymentMethod && Object.values(PaymentMethod).includes(data.paymentMethod)) {
        mappedPaymentMethod = data.paymentMethod;
      } else if (cleanMethod === 'TRANSFERENCIA') {
        mappedPaymentMethod =
          txCurrency === 'USD'
            ? PaymentMethod.TRANSFERENCIA_USD
            : PaymentMethod.TRANSFERENCIA_BS;
      } else if (cleanMethod === 'PAGO_MOVIL') {
        mappedPaymentMethod = PaymentMethod.PAGO_MOVIL;
      } else if (cleanMethod === 'EFECTIVO') {
        mappedPaymentMethod =
          txCurrency === 'USD'
            ? PaymentMethod.EFECTIVO_USD
            : PaymentMethod.EFECTIVO_BS;
      } else if (cleanMethod === 'ZELLE') {
        mappedPaymentMethod = PaymentMethod.TRANSFERENCIA_USD;
      }

      // 7. Resolver cuenta bancaria origen si se suministró
      let resolvedBankName = data.bankName ? data.bankName.trim() : null;
      let sourceAccountId: number | null = null;
      if (data.sourceAccountId !== undefined && data.sourceAccountId !== null) {
        const sourceAcc = await tx.bankAccount.findUnique({
          where: { id: Number(data.sourceAccountId) },
        });
        if (!sourceAcc) {
          throw createHttpError(
            404,
            `La cuenta bancaria origen con ID ${data.sourceAccountId} no existe`,
            'NOT_FOUND'
          );
        }
        if (!sourceAcc.isActive) {
          throw createHttpError(
            409,
            `La cuenta bancaria "${sourceAcc.bankName}" se encuentra inactiva y no puede utilizarse para pagos`,
            'CONFLICT'
          );
        }
        sourceAccountId = sourceAcc.id;
        if (!resolvedBankName) resolvedBankName = sourceAcc.bankName;
      }

      // 8. Resolver currencyId
      let currencyId = data.currencyId ? Number(data.currencyId) : null;
      if (currencyId !== null) {
        const targetCurr = await tx.currency.findUnique({
          where: { id: currencyId },
          select: { id: true },
        });
        if (!targetCurr) {
          throw createHttpError(
            404,
            `La moneda con ID ${currencyId} no existe`,
            'NOT_FOUND'
          );
        }
      } else {
        const targetCurr = await tx.currency.findFirst({
          where: { code: txCurrency === 'VED' ? { in: ['VES', 'VED'] } : txCurrency },
        });
        currencyId = targetCurr?.id ?? 1;
      }

      // 9. Crear el registro en OrderPayment
      const payment = await tx.orderPayment.create({
        data: {
          orderId: data.orderId,
          method: cleanMethod,
          paymentMethod: mappedPaymentMethod,
          sourceAccountId,
          destinationAccount: data.destinationAccount ? data.destinationAccount.trim() : null,
          bankName: resolvedBankName,
          referenceNumber: data.referenceNumber ? data.referenceNumber.trim() : null,
          currencyId,
          transactionCurrency: txCurrency,
          exchangeRate: effectiveRate,
          amount: rawAmount,
          amountPaid: rawAmount,
          amortizedAmountUsd,
          paymentDate: data.paymentDate ?? new Date(),
          receiptImageUrl: data.receiptImageUrl ?? null,
          reviewedBy: data.reviewedBy ? data.reviewedBy.trim() : null,
          authorizedBy: data.authorizedBy ? data.authorizedBy.trim() : null,
          approvedBy: data.approvedBy ? data.approvedBy.trim() : null,
          registeredById: data.registeredById,
        },
        include: {
          currency: true,
          sourceAccount: true,
        },
      });

      // 10. Actualizar PaymentStatus de la Orden
      const newTotalPaidAgreed = Math.round((alreadyPaidAgreed + amortizedAgreed) * 100) / 100;
      const isFull = newTotalPaidAgreed >= totalAgreed - tolerance;

      const nextPaymentStatus = isFull
        ? PaymentStatus.PAGADO
        : PaymentStatus.PAGADO_PARCIAL;

      await tx.order.update({
        where: { id: order.id },
        data: {
          paymentStatus: nextPaymentStatus,
        },
      });

      // 11. Asentar registro en el Kardex General (PAGO_ORDEN)
      const refNum = `PAGO-OC-${order.orderNumber ?? order.id}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      await tx.stockMovement.create({
        data: {
          referenceNumber: refNum,
          type: 'PAGO_ORDEN',
          orderId: data.orderId,
          createdById: data.registeredById,
          productId: null,
          notes: `Abono a Proveedor ${order.supplier?.name ?? 'Orden #' + order.orderNumber}: ${txCurrency} ${rawAmount.toFixed(2)} (Amortiza ${amortizedAgreed.toFixed(2)} ${orderCurrency} / Equiv. $${amortizedAmountUsd.toFixed(2)}) - Ref: ${payment.referenceNumber ?? 'S/R'}`,
        },
      });

      const newTotalPaidUsd = Math.round((alreadyPaidUsd + amortizedAmountUsd) * 100) / 100;
      return {
        payment,
        orderCurrency,
        totalAgreed,
        alreadyPaidAgreed: newTotalPaidAgreed,
        remainingDebtAgreed: Math.max(0, Math.round((totalAgreed - newTotalPaidAgreed) * 100) / 100),
        orderTotalUsd,
        alreadyPaidUsd: newTotalPaidUsd,
        remainingDebtUsd: Math.max(0, Math.round((orderTotalUsd - newTotalPaidUsd) * 100) / 100),
        paymentStatus: nextPaymentStatus,
      };
    });
  }

  /**
   * Resumen financiero de una Orden (facturas, pagos y saldo pendiente)
   */
  static async getOrderFinancialSummary(orderId: bigint) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        invoices: true,
        currencyRel: true,
        payments: {
          include: {
            currency: true,
            sourceAccount: true,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!order) {
      throw createHttpError(404, 'Orden de compra no encontrada', 'NOT_FOUND');
    }

    const orderCurrency = normalizeCurrencyCode(order.currency);

    const currencies = await prisma.currency.findMany({
      include: {
        exchanges: {
          orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
    });
    const ves = currencies.find((c) => c.code === 'VES' || c.code === 'VED');
    const eur = currencies.find((c) => c.code === 'EUR');
    const bcvUsd = ves?.exchanges[0]?.rate ? Number(ves.exchanges[0].rate) : 75.0;
    const bcvEur = eur?.exchanges[0]?.rate ? Number(eur.exchanges[0].rate) : 81.5;

    const totalAgreed = Number(
      orderCurrency === 'VED'
        ? (Number(order.totalAmountBs) > 0 ? order.totalAmountBs : order.total)
        : orderCurrency === 'EUR'
          ? order.total
          : (Number(order.totalAmountUsd) > 0 ? order.totalAmountUsd : order.total)
    );

    const orderTotalUsd = Number(
      Number(order.totalAmountUsd) > 0
        ? order.totalAmountUsd
        : orderCurrency === 'USD'
          ? totalAgreed
          : orderCurrency === 'EUR'
            ? (bcvUsd > 0 ? (totalAgreed * bcvEur) / bcvUsd : totalAgreed)
            : bcvUsd > 0
              ? totalAgreed / bcvUsd
              : totalAgreed
    );

    let alreadyPaidAgreed = 0;
    let totalPaidUsd = 0;

    for (const p of order.payments) {
      let pCurr = (p.transactionCurrency || (p.currencyId === 1 ? 'USD' : 'VED')).trim().toUpperCase();
      if (pCurr === 'VES') pCurr = 'VED';

      const pAmt = Number(p.amountPaid ?? p.amount ?? 0);
      const pRate = Number(p.exchangeRate || 1.0);
      const pAmortUsd = Number(p.amortizedAmountUsd || 0);

      if (pAmortUsd > 0) {
        totalPaidUsd += pAmortUsd;
      } else if (pCurr === 'USD') {
        totalPaidUsd += pAmt;
      } else if (pCurr === 'VED' && pRate > 0) {
        totalPaidUsd += pAmt / pRate;
      } else if (pCurr === 'EUR') {
        const rateEur = pRate > 0 ? pRate : bcvEur;
        totalPaidUsd += bcvUsd > 0 ? (pAmt * rateEur) / bcvUsd : pAmt;
      } else {
        totalPaidUsd += pAmt;
      }

      alreadyPaidAgreed += convertToOrderCurrency(
        pAmt,
        pCurr,
        orderCurrency,
        pRate,
        bcvUsd,
        bcvEur
      );
    }

    alreadyPaidAgreed = Math.round(alreadyPaidAgreed * 100) / 100;
    totalPaidUsd = Math.round(totalPaidUsd * 100) / 100;
    const remainingAgreed = Math.max(0, Math.round((totalAgreed - alreadyPaidAgreed) * 100) / 100);
    const remainingDebtUsd = Math.max(0, Math.round((orderTotalUsd - totalPaidUsd) * 100) / 100);

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      currency: orderCurrency,
      exchangeRate: Number(order.exchangeRate),
      totalAgreed,
      alreadyPaidAgreed,
      remainingAgreed,
      totalAmountUsd: orderTotalUsd,
      totalAmountBs: Number(order.totalAmountBs),
      totalPaidUsd,
      remainingDebtUsd,
      paymentStatus: order.paymentStatus,
      paymentsCount: order.payments.length,
      invoicesCount: order.invoices.length,
      payments: order.payments,
      invoices: order.invoices,
    };
  }
}
