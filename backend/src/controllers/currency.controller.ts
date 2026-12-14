import type { Request, Response, NextFunction } from 'express';
import { CurrencyService } from '../services/currency.service.js';
import { serializeBigInt } from '../utils/serializer.js';
import { prisma } from '../config/prisma.js';
import type { RegisterCurrencyRateBody } from '../schemas/currency.schema.js';

function createHttpError(
  message: string,
  statusCode: number,
  status: string
): Error & { statusCode: number; status: string } {
  const err = new Error(message) as Error & {
    statusCode: number;
    status: string;
  };
  err.statusCode = statusCode;
  err.status = status;
  return err;
}

export const getCurrenciesWithRates = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    const data = await CurrencyService.getLatestRates();
    res.status(200).json({ status: 'SUCCESS', data: serializeBigInt(data) });
  } catch (error) {
    next(error);
  }
};

export const registerExchangeRate = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Usuario no autenticado',
      });
      return;
    }

    const { currencyId, code, rate, usdRate, eurRate, effectiveDate } =
      req.body as RegisterCurrencyRateBody;

    let targetCurrencyId: number | undefined = currencyId;
    let targetRate: number | undefined = rate;

    // Si no vino currencyId explícito, resolverlo de forma estricta por code o por usdRate/eurRate
    if (targetCurrencyId === undefined) {
      const allCurrencies = await prisma.currency.findMany();
      const byCode = new Map(
        allCurrencies.map((c) => [c.code.toUpperCase(), c])
      );
      const ves = byCode.get('VES') ?? byCode.get('VED');
      const eur = byCode.get('EUR');

      if (code !== undefined) {
        const normalizedCode = code.trim().toUpperCase();
        const found =
          byCode.get(normalizedCode) ??
          (normalizedCode === 'USD' ? ves : undefined);
        if (!found) {
          throw createHttpError(
            `Moneda con código '${normalizedCode}' no encontrada`,
            404,
            'NOT_FOUND'
          );
        }
        targetCurrencyId = found.id;
      } else if (usdRate !== undefined) {
        if (!ves) {
          throw createHttpError(
            'Moneda base VES/VED no encontrada en el catálogo',
            404,
            'NOT_FOUND'
          );
        }
        targetCurrencyId = ves.id;
        targetRate = usdRate;
      } else if (eurRate !== undefined) {
        if (!eur) {
          throw createHttpError(
            'Moneda EUR no encontrada en el catálogo',
            404,
            'NOT_FOUND'
          );
        }
        targetCurrencyId = eur.id;
        targetRate = eurRate;
      }
    }

    if (targetCurrencyId === undefined || targetRate === undefined) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message:
          'Debe especificar el id o código de la moneda y una tasa de cambio válida',
      });
      return;
    }

    const effectiveDateObj = effectiveDate
      ? new Date(`${effectiveDate}T00:00:00.000Z`)
      : undefined;

    const exchange = await CurrencyService.registerRate({
      currencyId: targetCurrencyId,
      rate: targetRate,
      ...(effectiveDateObj ? { effectiveDate: effectiveDateObj } : {}),
      createdById: userId,
    });

    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Tasa de cambio registrada exitosamente',
      data: serializeBigInt(exchange),
    });
  } catch (error) {
    next(error);
  }
};
