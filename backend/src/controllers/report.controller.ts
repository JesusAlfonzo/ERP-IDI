import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { ReportService } from '../services/report.service.js';
import { serializeBigInt } from '../utils/serializer.js';

const GLOBAL_FINANCIAL_REPORT_ROLES = [
  'ADMINISTRADOR',
  'ADMINISTRACION',
  'COORDINADOR',
  'COORDINADOR_LABORATORIO',
];

async function resolveAllowedAreaIdsForUser(
  req: Request,
  requestedAreaId?: number
): Promise<{ allowedAreaIds?: number[]; forbidden: boolean }> {
  const roles = req.user?.roles ?? [];
  const hasGlobalAccess = roles.some((r) =>
    GLOBAL_FINANCIAL_REPORT_ROLES.includes(r)
  );
  if (hasGlobalAccess) {
    return { allowedAreaIds: undefined, forbidden: false };
  }

  const userId = req.user?.id;
  if (!userId) {
    return { allowedAreaIds: [], forbidden: true };
  }

  const assignments = await prisma.userLabArea.findMany({
    where: { userId },
    select: { labAreaId: true },
  });
  const allowedAreaIds = assignments.map((a) => a.labAreaId);

  if (requestedAreaId !== undefined && !allowedAreaIds.includes(requestedAreaId)) {
    return { allowedAreaIds, forbidden: true };
  }

  return { allowedAreaIds, forbidden: false };
}

export const getDashboardSummary = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const summary = await ReportService.getDashboardOverview();

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(summary),
    });
  } catch (error) {
    next(error);
  }
};

export const getCustomReport = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const filters = {
      reportType: (req.query.reportType as any) || 'KARDEX',
      startDate: req.query.startDate as string | undefined,
      endDate: req.query.endDate as string | undefined,
      productId: req.query.productId ? Number(req.query.productId) : undefined,
      categoryId: req.query.categoryId ? Number(req.query.categoryId) : undefined,
      supplierId: req.query.supplierId ? Number(req.query.supplierId) : undefined,
      departmentId: req.query.departmentId ? Number(req.query.departmentId) : undefined,
      userId: req.query.userId ? Number(req.query.userId) : undefined,
      movementType: req.query.movementType as string | undefined,
      status: req.query.status as string | undefined,
      search: req.query.search as string | undefined,
      bankAccountId: req.query.bankAccountId
        ? Number(req.query.bankAccountId)
        : undefined,
      paymentMethod: req.query.paymentMethod as string | undefined,
      currency: req.query.currency as string | undefined,
      sourceType: req.query.sourceType as
        | 'PURCHASE_ORDER'
        | 'SERVICE_ORDER'
        | undefined,
    };

    const result = await ReportService.generateCustomReport(filters);

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(result),
    });
  } catch (error) {
    next(error);
  }
};

export const getCostRealByExamReport = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const requestedAreaId = req.query.labAreaId
      ? Number(req.query.labAreaId)
      : undefined;
    const { allowedAreaIds, forbidden } = await resolveAllowedAreaIdsForUser(
      req,
      requestedAreaId
    );
    if (forbidden) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message: 'No tiene permisos para consultar reportes financieros de esta área',
      });
      return;
    }

    const filter = {
      examId: req.query.examId ? Number(req.query.examId) : undefined,
      labExamId: req.query.labExamId ? Number(req.query.labExamId) : undefined,
      labAreaId: requestedAreaId,
      allowedAreaIds,
      startDate: req.query.startDate as string | undefined,
      endDate: req.query.endDate as string | undefined,
    };

    const result = await ReportService.getCostRealByExam(filter);

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(result),
    });
  } catch (error) {
    next(error);
  }
};

export const getFinancialConsolidatedByAreaReport = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const requestedAreaId = req.query.labAreaId
      ? Number(req.query.labAreaId)
      : undefined;
    const { allowedAreaIds, forbidden } = await resolveAllowedAreaIdsForUser(
      req,
      requestedAreaId
    );
    if (forbidden) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message: 'No tiene permisos para consultar el consolidado financiero de esta área',
      });
      return;
    }

    const filter = {
      labAreaId: requestedAreaId,
      allowedAreaIds,
      startDate: req.query.startDate as string | undefined,
      endDate: req.query.endDate as string | undefined,
    };

    const result = await ReportService.getFinancialConsolidatedByArea(filter);

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(result),
    });
  } catch (error) {
    next(error);
  }
};

export const getItemTraceabilityReport = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const batchId =
      req.params.batchId ||
      req.query.batchId ||
      (req.params.id && !isNaN(Number(req.params.id)) ? req.params.id : undefined);
    const productId = req.params.productId || req.query.productId;
    const lotNumber = (req.query.lotNumber || req.params.lotNumber) as string | undefined;

    const result = await ReportService.getItemTraceability({
      batchId: batchId ? BigInt(batchId as string) : undefined,
      productId: productId ? Number(productId) : undefined,
      lotNumber,
    });

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(result),
    });
  } catch (error) {
    next(error);
  }
};
