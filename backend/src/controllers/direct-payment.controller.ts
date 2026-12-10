import type { Request, Response, NextFunction } from 'express';
import { DirectPaymentService } from '../services/direct-payment.service.js';
import { serializeBigInt } from '../utils/serializer.js';

function getParamId(req: Request): string {
  const rawId = req.params.id;
  return Array.isArray(rawId) ? (rawId[0] ?? '') : (rawId ?? '');
}

function handleDirectPaymentError(
  error: unknown,
  res: Response,
  next: NextFunction
): void {
  const err = error as any;
  if (
    (err?.statusCode === 409 || err?.status === 'CONFLICT') &&
    err?.existingSupplier
  ) {
    res.status(409).json({
      status: 'CONFLICT',
      message: err.message,
      existingSupplier: serializeBigInt(err.existingSupplier),
    });
    return;
  }
  next(error);
}

export const getDirectPayments = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const {
      search,
      status,
      departmentId,
      supplierId,
      method,
      currency,
      startDate,
      endDate,
      sourceAccountId,
    } = req.query;

    const payments = await DirectPaymentService.listDirectPayments({
      search: typeof search === 'string' && search.trim() ? search : undefined,
      status: typeof status === 'string' && status.trim() ? status : undefined,
      departmentId:
        typeof departmentId === 'string' && departmentId.trim()
          ? Number(departmentId)
          : undefined,
      supplierId:
        typeof supplierId === 'string' && supplierId.trim()
          ? Number(supplierId)
          : undefined,
      method: typeof method === 'string' && method.trim() ? method : undefined,
      currency:
        typeof currency === 'string' && currency.trim() ? currency : undefined,
      startDate:
        typeof startDate === 'string' && startDate.trim() ? startDate : undefined,
      endDate:
        typeof endDate === 'string' && endDate.trim() ? endDate : undefined,
      sourceAccountId:
        typeof sourceAccountId === 'string' && sourceAccountId.trim()
          ? Number(sourceAccountId)
          : undefined,
    });

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(payments),
    });
  } catch (error) {
    handleDirectPaymentError(error, res, next);
  }
};

export const getDirectPaymentById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = getParamId(req);
    const payment = await DirectPaymentService.getDirectPaymentById(BigInt(id));
    if (!payment) {
      res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Orden de servicio no encontrada',
      });
      return;
    }

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(payment),
    });
  } catch (error) {
    handleDirectPaymentError(error, res, next);
  }
};

export const createDirectPayment = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Usuario no autenticado',
      });
      return;
    }

    const {
      concept,
      beneficiary,
      supplierId,
      newSupplier,
      departmentId,
      estimatedDate,
      supportUrl,
      method,
      sourceAccountId,
      destinationAccount,
      referenceNumber,
      paymentDate,
      amountPaid,
      transactionCurrency,
      exchangeRate,
      notes,
      receiptImageUrl,
      reviewedBy,
      authorizedBy,
      approvedBy,
      immediateSettlement,
    } = req.body;

    if (immediateSettlement) {
      const userRoles = req.user.roles ?? [];
      const canSettleImmediately =
        userRoles.includes('ADMINISTRADOR') ||
        userRoles.includes('ADMINISTRACION');
      if (!canSettleImmediately) {
        res.status(403).json({
          status: 'FORBIDDEN',
          message:
            'Acceso denegado: Solo Administración o Administrador puede registrar pagos directos con liquidación inmediata.',
        });
        return;
      }
    }

    const payment = await DirectPaymentService.createDirectPayment({
      concept,
      beneficiary,
      supplierId: supplierId ?? null,
      newSupplier: newSupplier ?? null,
      departmentId: departmentId ?? null,
      estimatedDate: estimatedDate ? new Date(estimatedDate) : null,
      supportUrl,
      method,
      sourceAccountId: sourceAccountId ?? null,
      destinationAccount,
      referenceNumber,
      paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
      amountPaid: Number(amountPaid),
      transactionCurrency,
      exchangeRate: exchangeRate ?? null,
      notes,
      receiptImageUrl,
      reviewedBy,
      authorizedBy,
      approvedBy,
      registeredById: req.user.id,
      immediateSettlement: Boolean(immediateSettlement),
    });

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Orden de servicio creada exitosamente',
      data: serializeBigInt(payment),
    });
  } catch (error) {
    handleDirectPaymentError(error, res, next);
  }
};

export const submitServiceOrder = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = getParamId(req);
    const updated = await DirectPaymentService.submitForApproval(BigInt(id));
    res.status(200).json({
      status: 'SUCCESS',
      message: 'Orden de servicio enviada a aprobación',
      data: serializeBigInt(updated),
    });
  } catch (error) {
    handleDirectPaymentError(error, res, next);
  }
};

export const approveServiceOrder = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Usuario no autenticado',
      });
      return;
    }

    const id = getParamId(req);
    const { notes } = req.body || {};
    const updated = await DirectPaymentService.approveServiceOrder(
      BigInt(id),
      req.user.id,
      typeof notes === 'string' ? notes : undefined
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Orden de servicio aprobada exitosamente',
      data: serializeBigInt(updated),
    });
  } catch (error) {
    handleDirectPaymentError(error, res, next);
  }
};

export const rejectServiceOrder = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Usuario no autenticado',
      });
      return;
    }

    const id = getParamId(req);
    const { reason } = req.body || {};
    const updated = await DirectPaymentService.rejectServiceOrder(
      BigInt(id),
      req.user.id,
      typeof reason === 'string' ? reason : ''
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Orden de servicio rechazada',
      data: serializeBigInt(updated),
    });
  } catch (error) {
    handleDirectPaymentError(error, res, next);
  }
};

export const generatePaymentOrder = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Usuario no autenticado',
      });
      return;
    }

    const id = getParamId(req);
    const { notes } = req.body || {};
    const updated = await DirectPaymentService.generatePaymentOrder(
      BigInt(id),
      req.user.id,
      typeof notes === 'string' ? notes : undefined
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Orden de pago generada exitosamente',
      data: serializeBigInt(updated),
    });
  } catch (error) {
    handleDirectPaymentError(error, res, next);
  }
};

export const registerServicePayment = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Usuario no autenticado',
      });
      return;
    }

    const id = getParamId(req);
    const {
      method,
      sourceAccountId,
      destinationAccount,
      referenceNumber,
      paymentDate,
      amountPaid,
      transactionCurrency,
      exchangeRate,
      receiptImageUrl,
      notes,
      reviewedBy,
      authorizedBy,
      approvedBy,
    } = req.body || {};

    const updated = await DirectPaymentService.registerServicePayment(
      BigInt(id),
      req.user.id,
      {
        method,
        sourceAccountId: sourceAccountId !== undefined ? sourceAccountId : undefined,
        destinationAccount,
        referenceNumber,
        paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
        amountPaid: amountPaid !== undefined ? Number(amountPaid) : undefined,
        transactionCurrency,
        exchangeRate: exchangeRate !== undefined ? exchangeRate : undefined,
        receiptImageUrl,
        notes,
        reviewedBy,
        authorizedBy,
        approvedBy,
      }
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Pago registrado y orden de servicio cerrada exitosamente',
      data: serializeBigInt(updated),
    });
  } catch (error) {
    handleDirectPaymentError(error, res, next);
  }
};

export const cancelServiceOrder = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Usuario no autenticado',
      });
      return;
    }

    const id = getParamId(req);
    const { reason } = req.body || {};
    const updated = await DirectPaymentService.cancelServiceOrder(
      BigInt(id),
      req.user.id,
      typeof reason === 'string' ? reason : undefined
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Orden de servicio cancelada',
      data: serializeBigInt(updated),
    });
  } catch (error) {
    handleDirectPaymentError(error, res, next);
  }
};

export const deleteDirectPayment = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userRoles = req.user?.roles ?? [];
    if (!userRoles.includes('ADMINISTRADOR')) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message:
          'Acceso denegado: Solo el Administrador puede eliminar órdenes de servicio.',
      });
      return;
    }

    const id = getParamId(req);
    const reason = (req.body?.reason || req.query?.reason || '').toString();

    await DirectPaymentService.deleteDirectPayment(
      BigInt(id),
      req.user?.id,
      reason
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Orden de servicio eliminada exitosamente',
    });
  } catch (error) {
    handleDirectPaymentError(error, res, next);
  }
};
