import type { Request, Response, NextFunction } from 'express';
import { DashboardService } from '../services/dashboard.service.js';
import { AlertCheckService } from '../services/alert-check.service.js';
import { serializeBigInt } from '../utils/serializer.js';
import { parseReportDate } from '../schemas/report.schema.js';

export const getDashboardData = async (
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

    const user = {
      id: req.user.id,
      roles: req.user.roles || [],
      department: req.user.department,
    };

    const startDateRaw =
      typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const endDateRaw =
      typeof req.query.endDate === 'string' ? req.query.endDate : undefined;

    const dateRange =
      startDateRaw || endDateRaw
        ? {
            startDate: startDateRaw
              ? (parseReportDate(startDateRaw, false) ?? undefined)
              : undefined,
            endDate: endDateRaw
              ? (parseReportDate(endDateRaw, true) ?? undefined)
              : undefined,
          }
        : undefined;

    const metrics = await DashboardService.getDashboardMetrics(user, dateRange);

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(metrics),
    });
  } catch (error) {
    next(error);
  }
};

export const getNotifications = async (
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

    const user = {
      id: req.user.id,
      roles: req.user.roles || [],
      department: req.user.department,
    };

    const rawExclude = req.query.excludeIds;
    const dismissedIds: string[] =
      typeof rawExclude === 'string' && rawExclude.trim().length > 0
        ? rawExclude
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

    const limit =
      typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const page =
      typeof req.query.page === 'string' ? Number(req.query.page) : 1;

    const notifications = await DashboardService.getNotifications(
      user,
      dismissedIds,
      { limit, page }
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: notifications,
    });
  } catch (error) {
    next(error);
  }
};

export const runAlertChecks = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const daysThreshold =
      typeof req.body?.daysThreshold === 'number'
        ? req.body.daysThreshold
        : 30;

    const summary = await AlertCheckService.runAllChecks(daysThreshold);

    res.status(200).json({
      status: 'SUCCESS',
      data: summary,
    });
  } catch (error) {
    next(error);
  }
};
