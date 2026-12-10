import type { Request, Response, NextFunction } from 'express';
import { FridgeAuditService } from '../services/fridge-audit.service.js';
import { LabService } from '../services/lab.service.js';
import { serializeBigInt } from '../utils/serializer.js';

const GLOBAL_AUDIT_VIEW_ROLES = [
  'ADMINISTRADOR',
  'COORDINADOR_LABORATORIO',
  'COORDINADOR',
  'ADMINISTRACION',
];

async function resolveAuditViewerAreaIds(
  req: Request
): Promise<number[] | null> {
  const roles = req.user?.roles ?? [];
  if (roles.some((r) => GLOBAL_AUDIT_VIEW_ROLES.includes(r))) {
    return null;
  }
  if (!req.user?.id) {
    return [];
  }
  return LabService.getUserAuthorizedAreaIds(req.user.id, roles);
}

export const createFridgeAudit = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const performedById = req.user?.id ? Number(req.user.id) : undefined;

    if (!performedById) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Usuario no autenticado',
      });
      return;
    }

    const { fridgeId, notes, items, autoReconcile } = req.body;

    const audit = await FridgeAuditService.createFridgeAudit({
      performedById,
      fridgeId: fridgeId !== undefined ? Number(fridgeId) : undefined,
      notes: notes ?? undefined,
      autoReconcile:
        autoReconcile !== undefined ? Boolean(autoReconcile) : undefined,
      items,
    });

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Auditoría de recuento físico registrada exitosamente',
      data: serializeBigInt(audit),
    });
  } catch (error) {
    next(error);
  }
};

export const listFridgeAudits = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userAreaIds = await resolveAuditViewerAreaIds(req);

    const filter = {
      performedById: req.query.performedById
        ? Number(req.query.performedById)
        : undefined,
      fridgeId: req.query.fridgeId ? Number(req.query.fridgeId) : undefined,
      labAreaId: req.query.labAreaId ? Number(req.query.labAreaId) : undefined,
      startDate: req.query.startDate as string | undefined,
      endDate: req.query.endDate as string | undefined,
      search: req.query.search as string | undefined,
      userAreaIds,
    };

    const audits = await FridgeAuditService.listFridgeAudits(filter);

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(audits),
    });
  } catch (error) {
    next(error);
  }
};

export const getFridgeAuditById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = Number(req.params.id);
    const userAreaIds = await resolveAuditViewerAreaIds(req);

    const audit = await FridgeAuditService.getFridgeAuditById(id, userAreaIds);

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(audit),
    });
  } catch (error) {
    next(error);
  }
};

export const reconcileFridgeAudit = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user?.id ? Number(req.user.id) : undefined;
    if (!userId) {
      res
        .status(401)
        .json({ status: 'UNAUTHORIZED', message: 'Usuario no autenticado' });
      return;
    }

    const auditId = Number(req.params.id);

    const audit = await FridgeAuditService.reconcileFridgeAudit(
      auditId,
      userId
    );

    res.status(200).json({
      status: 'SUCCESS',
      message:
        'Arqueo físico de nevera conciliado y stocks regularizados exitosamente',
      data: serializeBigInt(audit),
    });
  } catch (error) {
    next(error);
  }
};
