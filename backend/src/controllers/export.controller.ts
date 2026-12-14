import type { Request, Response, NextFunction } from 'express';
import { ExportService } from '../services/export.service.js';
import {
  enqueueExportJob,
  getExportJobResult,
  getExportJobStatus,
  type ExportJobType,
} from '../queues/export.queue.js';

export const downloadInventoryValuationCSV = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const query = req.query as {
      productId?: string;
      categoryId?: string;
      locationId?: string;
    };
    const csvContent = await ExportService.exportInventoryValuationCSV({
      productId: query.productId,
      categoryId: query.categoryId ? Number(query.categoryId) : undefined,
      locationId: query.locationId ? Number(query.locationId) : undefined,
    });
    const filename = `valorizacion_inventario_${new Date().toISOString().split('T')[0]}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(csvContent);
  } catch (error) {
    next(error);
  }
};

export const downloadKardexCSV = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const query = req.query as {
      startDate?: string;
      endDate?: string;
      productId?: string;
      locationId?: string;
    };
    const csvContent = await ExportService.exportKardexCSV({
      startDate: query.startDate,
      endDate: query.endDate,
      productId: query.productId,
      locationId: query.locationId ? Number(query.locationId) : undefined,
    });
    const filename = `kardex_movimientos_${new Date().toISOString().split('T')[0]}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(csvContent);
  } catch (error) {
    next(error);
  }
};

export const createExportJob = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { type, filters } = req.body as {
      type: ExportJobType;
      filters?: {
        startDate?: string;
        endDate?: string;
        productId?: string;
        categoryId?: number;
        locationId?: number;
      };
    };

    const userRoles = req.user?.roles || [];
    if (
      type === 'kardex' &&
      !userRoles.includes('ADMINISTRADOR') &&
      !userRoles.includes('ALMACENISTA')
    ) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message: 'No tiene permisos para exportar el Kardex',
      });
      return;
    }

    const job = await enqueueExportJob(type, req.user?.id || 0, filters);

    res.status(202).json({
      status: 'ACCEPTED',
      data: {
        ...job,
        statusUrl: `/api/exports/jobs/${job.jobId}`,
        downloadUrl: `/api/exports/jobs/${job.jobId}/download`,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getExportJob = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const jobId = String(req.params.jobId || '');
    const job = await getExportJobStatus(jobId);

    if (!job) {
      res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Trabajo de exportación no encontrado o expirado',
      });
      return;
    }

    const isAdmin = req.user?.roles?.includes('ADMINISTRADOR');
    if (!isAdmin && job.requestedById !== req.user?.id) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message: 'No tiene permisos para consultar este trabajo de exportación',
      });
      return;
    }

    res.status(200).json({
      status: 'SUCCESS',
      data: {
        ...job,
        ...(job.status === 'completed'
          ? { downloadUrl: `/api/exports/jobs/${job.jobId}/download` }
          : {}),
      },
    });
  } catch (error) {
    next(error);
  }
};

export const downloadExportJobResult = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const jobId = String(req.params.jobId || '');
    const job = await getExportJobStatus(jobId);

    if (!job) {
      res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Trabajo de exportación no encontrado o expirado',
      });
      return;
    }

    const isAdmin = req.user?.roles?.includes('ADMINISTRADOR');
    if (!isAdmin && job.requestedById !== req.user?.id) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message: 'No tiene permisos para descargar este trabajo de exportación',
      });
      return;
    }

    if (job.status !== 'completed') {
      res.status(409).json({
        status: 'CONFLICT',
        message: `El trabajo de exportación aún no está listo (estado actual: ${job.status})`,
      });
      return;
    }

    const result = await getExportJobResult(jobId);
    if (!result) {
      res.status(404).json({
        status: 'NOT_FOUND',
        message: 'El archivo generado ya expiró. Solicite una nueva exportación.',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename}"`
    );
    res.status(200).send(result.csv);
  } catch (error) {
    next(error);
  }
};
