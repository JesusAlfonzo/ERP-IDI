import type { Request, Response, NextFunction } from 'express';
import { type ZodType } from 'zod';

export const validateRequest = (schema: ZodType) => {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      req.body = await schema.parseAsync(req.body);
      next();
    } catch (error) {
      next(error);
    }
  };
};

export const validateParams = (schema: ZodType) => {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      await schema.parseAsync(req.params);
      next();
    } catch (error) {
      next(error);
    }
  };
};

export const validateQuery = (schema: ZodType) => {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const queryToValidate: Record<string, unknown> = {
        ...(req.query as Record<string, unknown>),
      };
      // Permitir `_t` como cache-buster global del cliente Axios sin relajar `.strict()`
      if (typeof queryToValidate._t === 'string') {
        delete queryToValidate._t;
      }
      await schema.parseAsync(queryToValidate);
      next();
    } catch (error) {
      next(error);
    }
  };
};
