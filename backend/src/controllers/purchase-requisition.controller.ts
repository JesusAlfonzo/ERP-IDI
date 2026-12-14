import type { Request, Response, NextFunction } from 'express';
import { PurchaseRequisitionService } from '../services/purchase-requisition.service.js';
import { PurchaseRequisitionStatus } from '@prisma/client';
import { serializeBigInt } from '../utils/serializer.js';

const isPurchasingOrAdmin = (roles: string[] = []): boolean => {
  return (
    roles.includes('ADMINISTRADOR') ||
    roles.includes('COMPRAS') ||
    roles.includes('ADMINISTRACION')
  );
};

export const getRequisitions = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { status, search } = req.query;

    const requisitions = await PurchaseRequisitionService.listRequisitions({
      status:
        typeof status === 'string' &&
        Object.values(PurchaseRequisitionStatus).includes(
          status as PurchaseRequisitionStatus
        )
          ? (status as PurchaseRequisitionStatus)
          : undefined,
      search:
        typeof search === 'string' && search.trim() !== ''
          ? search.trim()
          : undefined,
    });

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(requisitions),
    });
  } catch (error) {
    next(error);
  }
};

export const getRequisitionById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!id) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message: 'ID de preorden no proporcionado',
      });
      return;
    }

    const requisition = await PurchaseRequisitionService.getRequisitionById(
      BigInt(id)
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(requisition),
    });
  } catch (error) {
    next(error);
  }
};

export const createRequisition = async (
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

    const userRoles = req.user.roles ?? [];
    if (!isPurchasingOrAdmin(userRoles)) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message:
          'Solo personal de Compras o Administrador puede generar preórdenes de compra.',
      });
      return;
    }

    const { departmentId, departmentSection, justification, notes, items } = req.body;

    const requisition = await PurchaseRequisitionService.createRequisition({
      departmentId,
      departmentSection,
      justification,
      notes: notes ?? null,
      createdById: req.user.id,
      items: items.map((it: { productId: bigint; unitId: number; quantityRequested: number; estimatedPrice?: number | null }) => ({
        productId: it.productId,
        unitId: it.unitId,
        quantityRequested: it.quantityRequested,
        estimatedPrice: it.estimatedPrice ?? null,
      })),
    });

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Preorden de compra creada exitosamente',
      data: serializeBigInt(requisition),
    });
  } catch (error) {
    next(error);
  }
};

export const updateRequisitionStatus = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userRoles = req.user?.roles ?? [];
    if (!isPurchasingOrAdmin(userRoles)) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message: 'Acceso denegado.',
      });
      return;
    }

    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;
    const { status } = req.body;

    if (!id || !status) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message: 'ID y estado son obligatorios.',
      });
      return;
    }

    if (
      !Object.values(PurchaseRequisitionStatus).includes(
        status as PurchaseRequisitionStatus
      )
    ) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message: 'Estado de preorden no válido.',
      });
      return;
    }

    const updated = await PurchaseRequisitionService.updateStatus(
      BigInt(id),
      status as PurchaseRequisitionStatus
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: `Preorden actualizada a ${status}`,
      data: serializeBigInt(updated),
    });
  } catch (error) {
    next(error);
  }
};

export const convertRequisitionToOrder = async (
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

    const userRoles = req.user.roles ?? [];
    if (!isPurchasingOrAdmin(userRoles)) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message:
          'Solo Compras o Administración puede convertir preórdenes en órdenes de compra.',
      });
      return;
    }

    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!id) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message: 'ID de preorden no proporcionado',
      });
      return;
    }

    const { supplierId, currencyId, currency, exchangeRate, notes, items } = req.body;

    const order = await PurchaseRequisitionService.convertToOrder(BigInt(id), {
      supplierId,
      currencyId,
      currency,
      exchangeRate: exchangeRate ?? undefined,
      notes: notes ?? null,
      createdById: req.user.id,
      items: items.map(
        (it: {
          itemId?: bigint;
          productId: bigint;
          unitId: number;
          quantityOrdered: number;
          unitPrice: number;
          isExempt?: boolean;
        }) => ({
          itemId: it.itemId,
          productId: it.productId,
          unitId: it.unitId,
          quantityOrdered: it.quantityOrdered,
          unitPrice: it.unitPrice,
          isExempt: it.isExempt,
        })
      ),
    });

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Preorden adjudicada y orden de compra generada exitosamente',
      data: serializeBigInt(order),
    });
  } catch (error) {
    next(error);
  }
};
