import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { CacheService } from '../services/cache.service.js';
import { CURRENCY_CACHE_KEYS } from '../services/currency.service.js';
import { RealtimeService } from '../services/realtime.service.js';
import {
  isValidCalendarDate,
  type UpdateExchangeRatesBody,
} from '../schemas/exchange-rate.schema.js';

/**
 * Desplazamiento fijo de Venezuela (America/Caracas, UTC-04:00, sin DST).
 * Garantiza que entre las 20:00 y 23:59 hora local no salte al día siguiente UTC.
 */
const VENEZUELA_OFFSET_MS = -4 * 60 * 60 * 1000;

/**
 * Retorna la fecha calendario actual (YYYY-MM-DD) en hora local Venezuela (UTC-04:00).
 */
export function getTodayLocalDateStr(now: Date = new Date()): string {
  const local = new Date(now.getTime() + VENEZUELA_OFFSET_MS);
  return local.toISOString().split('T')[0]!;
}

/**
 * Normaliza una fecha calendario YYYY-MM-DD (ya validada) a Date UTC medianoche
 * para coincidencias exactas con columnas `@db.Date` en PostgreSQL.
 */
function parseUtcDateOnly(raw?: string): { dateStr: string; dateObj: Date } {
  const trimmed = (raw || '').trim();
  const dateStr =
    trimmed && isValidCalendarDate(trimmed) ? trimmed : getTodayLocalDateStr();
  return {
    dateStr,
    dateObj: new Date(`${dateStr}T00:00:00.000Z`),
  };
}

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

/**
 * Construye el snapshot vigente de tasas de cambio tomando únicamente tasas
 * con `effectiveDate <= todayDateObj` (evita que tasas futuras secuestren `/current`).
 */
async function buildCurrentRatesSnapshot(todayDateObj: Date) {
  const currencies = await prisma.currency.findMany({
    include: {
      exchanges: {
        where: { effectiveDate: { lte: todayDateObj } },
        orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
        take: 1,
      },
    },
  });

  const ves = currencies.find((c) => c.code === 'VES' || c.code === 'VED');
  const eur = currencies.find((c) => c.code === 'EUR');

  const usdRate = ves?.exchanges[0]?.rate ? Number(ves.exchanges[0].rate) : 75.0;
  const eurRate = eur?.exchanges[0]?.rate ? Number(eur.exchanges[0].rate) : 81.5;

  const latestExchange = [ves?.exchanges[0], eur?.exchanges[0]]
    .filter((ex): ex is NonNullable<typeof ex> => !!ex)
    .sort((a, b) => b.effectiveDate.getTime() - a.effectiveDate.getTime())[0];

  const effectiveDateObj = latestExchange?.effectiveDate ?? todayDateObj;
  const effectiveDate = effectiveDateObj.toISOString().split('T')[0]!;
  const lastUpdated = effectiveDateObj.toISOString();

  return {
    rate: usdRate,
    usdRate,
    bcvRate: usdRate,
    eurRate,
    USD: usdRate,
    EUR: eurRate,
    VED: 1.0,
    VES: usdRate,
    date: effectiveDate,
    effectiveDate,
    lastUpdated,
    rates: {
      USD: usdRate,
      EUR: eurRate,
      VED: 1.0,
      VES: usdRate,
    },
  };
}

/**
 * GET /api/exchange-rates/current
 * Retorna las tasas oficiales BCV vigentes (effectiveDate <= hoy -04:00) para USD y EUR.
 * Envía cabeceras anti-caché estrictas para garantizar información en tiempo real.
 */
export const getCurrentExchangeRates = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');

    const { dateObj: todayDateObj } = parseUtcDateOnly();

    const data = await CacheService.getOrSet(
      CURRENCY_CACHE_KEYS.currentRates,
      120,
      () => buildCurrentRatesSnapshot(todayDateObj)
    );

    res.status(200).json({
      status: 'SUCCESS',
      data,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/exchange-rates/by-date?date=YYYY-MM-DD
 * Retorna las tasas manuales registradas exactamente para la fecha indicada.
 * Si no hay tasa para esa fecha (ej. fin de semana/feriado), devuelve hasUsdRate/hasEurRate = false
 * junto al último valor referencial vigente hasta esa fecha (effectiveDate <= dateObj).
 */
export const getExchangeRatesByDate = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');

    const rawDate =
      typeof req.query.date === 'string' ? req.query.date.trim() : '';

    const { dateStr, dateObj } = parseUtcDateOnly(rawDate || undefined);

    const currencies = await prisma.currency.findMany({
      include: {
        exchanges: {
          where: { effectiveDate: { lte: dateObj } },
          orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
    });

    const ves = currencies.find((c) => c.code === 'VES' || c.code === 'VED');
    const eur = currencies.find((c) => c.code === 'EUR');

    const [exactUsd, exactEur] = await Promise.all([
      ves
        ? prisma.currencyExchange.findFirst({
            where: {
              currencyId: ves.id,
              effectiveDate: dateObj,
            },
            orderBy: { id: 'desc' },
          })
        : null,
      eur
        ? prisma.currencyExchange.findFirst({
            where: {
              currencyId: eur.id,
              effectiveDate: dateObj,
            },
            orderBy: { id: 'desc' },
          })
        : null,
    ]);

    const latestUsd = ves?.exchanges[0]?.rate ? Number(ves.exchanges[0].rate) : null;
    const latestEur = eur?.exchanges[0]?.rate ? Number(eur.exchanges[0].rate) : null;
    const latestDateObj = [ves?.exchanges[0], eur?.exchanges[0]]
      .filter((ex): ex is NonNullable<typeof ex> => !!ex)
      .sort((a, b) => b.effectiveDate.getTime() - a.effectiveDate.getTime())[0]
      ?.effectiveDate;

    res.status(200).json({
      status: 'SUCCESS',
      data: {
        date: dateStr,
        hasUsdRate: Boolean(exactUsd),
        hasEurRate: Boolean(exactEur),
        usdRate: exactUsd ? Number(exactUsd.rate) : null,
        usdRateId: exactUsd ? exactUsd.id.toString() : null,
        eurRate: exactEur ? Number(exactEur.rate) : null,
        eurRateId: exactEur ? exactEur.id.toString() : null,
        vesCurrencyId: ves?.id ?? null,
        eurCurrencyId: eur?.id ?? null,
        latestFallback: {
          USD: latestUsd,
          EUR: latestEur,
          effectiveDate: latestDateObj
            ? latestDateObj.toISOString().split('T')[0]
            : null,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT / POST /api/exchange-rates (y /current)
 * Actualiza o registra nuevas tasas oficiales de forma atómica (prisma.$transaction),
 * invalida caché tras el commit y emite broadcast Socket.IO consistente con lo persistido.
 */
export const updateExchangeRates = async (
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

    const {
      currencyId,
      code,
      rate,
      usdRate,
      eurRate,
      rates,
      effectiveDate,
    } = req.body as UpdateExchangeRatesBody;

    const { dateObj: effectiveDateObj } = parseUtcDateOnly(effectiveDate);

    // 1. Cargar catálogo de monedas y resolver estrictamente cada objetivo
    const allCurrencies = await prisma.currency.findMany();
    const byId = new Map(allCurrencies.map((c) => [c.id, c]));
    const byCode = new Map(allCurrencies.map((c) => [c.code.toUpperCase(), c]));
    const ves = byCode.get('VES') ?? byCode.get('VED');
    const eur = byCode.get('EUR');

    const resolveById = (id: number) => {
      const found = byId.get(id);
      if (!found) {
        throw createHttpError(
          `Moneda con id ${id} no encontrada`,
          404,
          'NOT_FOUND'
        );
      }
      return found;
    };

    const resolveByCode = (rawCode: string, allowUsdAlias = false) => {
      const normalized = rawCode.trim().toUpperCase();
      const found =
        byCode.get(normalized) ??
        (allowUsdAlias && normalized === 'USD' ? ves : undefined);
      if (!found) {
        throw createHttpError(
          `Moneda con código '${normalized}' no encontrada`,
          404,
          'NOT_FOUND'
        );
      }
      return found;
    };

    // Usar Map por currencyId para deduplicar y luego ordenar ascendentemente (orden determinista)
    const updatesByCurrencyId = new Map<number, number>();

    if (currencyId !== undefined && rate !== undefined) {
      const target = resolveById(currencyId);
      updatesByCurrencyId.set(target.id, rate);
    } else if (code !== undefined && rate !== undefined) {
      const target = resolveByCode(code, true);
      updatesByCurrencyId.set(target.id, rate);
    }

    if (usdRate !== undefined) {
      if (!ves) {
        throw createHttpError(
          'Moneda base VES/VED no encontrada en el catálogo',
          404,
          'NOT_FOUND'
        );
      }
      updatesByCurrencyId.set(ves.id, usdRate);
    }

    if (eurRate !== undefined) {
      if (!eur) {
        throw createHttpError(
          'Moneda EUR no encontrada en el catálogo',
          404,
          'NOT_FOUND'
        );
      }
      updatesByCurrencyId.set(eur.id, eurRate);
    }

    if (Array.isArray(rates)) {
      for (const item of rates) {
        const target =
          item.currencyId !== undefined
            ? resolveById(item.currencyId)
            : resolveByCode(item.code!, true);
        updatesByCurrencyId.set(target.id, item.rate);
      }
    } else if (rates && typeof rates === 'object') {
      for (const [key, val] of Object.entries(rates)) {
        const target = resolveByCode(key, true);
        updatesByCurrencyId.set(target.id, val);
      }
    }

    const orderedUpdates = Array.from(updatesByCurrencyId.entries())
      .map(([cId, r]) => ({ currencyId: cId, rate: r }))
      .sort((a, b) => a.currencyId - b.currencyId);

    if (orderedUpdates.length === 0) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message:
          'Debe especificar al menos una tasa de cambio válida a actualizar',
      });
      return;
    }

    // 2. Persistir atómicamente en Prisma dentro de una transacción
    await prisma.$transaction(async (tx) => {
      for (const item of orderedUpdates) {
        await tx.currencyExchange.create({
          data: {
            currencyId: item.currencyId,
            rate: item.rate,
            effectiveDate: effectiveDateObj,
            createdById: userId,
          },
        });
      }
    });

    // 3. Invalidar caché únicamente tras el commit exitoso
    await CacheService.del(
      CURRENCY_CACHE_KEYS.latestRates,
      CURRENCY_CACHE_KEYS.currentRates
    );

    // 4. Construir snapshot vigente real (coincidente con GET /current)
    const { dateObj: todayDateObj } = parseUtcDateOnly();
    const snapshot = await buildCurrentRatesSnapshot(todayDateObj);

    // 5. Emitir broadcast Socket.IO estrictamente alineado con el estado persistido vigente
    RealtimeService.notifyExchangeRateUpdated({
      usdRate: snapshot.usdRate,
      eurRate: snapshot.eurRate,
      effectiveDate: snapshot.effectiveDate,
      updatedAt: new Date().toISOString(),
    });

    // 6. Cabeceras anti-caché y respuesta HTTP 200 OK
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Tasa de cambio actualizada correctamente',
      data: snapshot,
    });
  } catch (error) {
    next(error);
  }
};
