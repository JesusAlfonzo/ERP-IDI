import { prisma } from '../config/prisma.js';
import { CacheService } from './cache.service.js';
import { RealtimeService } from './realtime.service.js';

const CURRENCY_TTL_SECONDS = 120;
const VENEZUELA_OFFSET_MS = -4 * 60 * 60 * 1000;

export const CURRENCY_CACHE_KEYS = {
  list: 'currencies:list',
  latestRates: 'exchange-rates:latest',
  currentRates: 'exchange-rates:current',
} as const;

export interface RegisterExchangeRateDTO {
  currencyId: number;
  rate: number;
  effectiveDate?: Date;
  createdById: number;
}

function getTodayUtcDateOnly(now: Date = new Date()): {
  dateStr: string;
  dateObj: Date;
} {
  const local = new Date(now.getTime() + VENEZUELA_OFFSET_MS);
  const dateStr = local.toISOString().split('T')[0]!;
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

export class CurrencyService {
  static async listCurrencies() {
    return CacheService.getOrSet(
      CURRENCY_CACHE_KEYS.list,
      CURRENCY_TTL_SECONDS,
      () =>
        prisma.currency.findMany({
          orderBy: { id: 'asc' },
        })
    );
  }

  private static async fetchLatestRatesFromDb(todayDateObj: Date) {
    // Obtiene la última tasa vigente (effectiveDate <= hoy UTC-4) para cada moneda
    const currencies = await prisma.currency.findMany({
      orderBy: { id: 'asc' },
      include: {
        exchanges: {
          where: { effectiveDate: { lte: todayDateObj } },
          orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
    });

    return currencies.map((curr) => ({
      id: curr.id,
      code: curr.code,
      name: curr.name,
      symbol: curr.symbol,
      isDefault: curr.isDefault,
      latestRate: curr.exchanges[0]?.rate ?? (curr.isDefault ? 1.0 : null),
      effectiveDate: curr.exchanges[0]?.effectiveDate ?? null,
    }));
  }

  static async getLatestRates() {
    const { dateObj: todayDateObj } = getTodayUtcDateOnly();
    return CacheService.getOrSet(
      CURRENCY_CACHE_KEYS.latestRates,
      CURRENCY_TTL_SECONDS,
      () => this.fetchLatestRatesFromDb(todayDateObj)
    );
  }

  static async registerRate(data: RegisterExchangeRateDTO) {
    const [currency, creator] = await Promise.all([
      prisma.currency.findUnique({
        where: { id: data.currencyId },
      }),
      prisma.user.findUnique({
        where: { id: data.createdById },
        select: { id: true },
      }),
    ]);

    if (!currency) {
      throw createHttpError(
        `Moneda con id ${data.currencyId} no encontrada`,
        404,
        'NOT_FOUND'
      );
    }

    if (!creator) {
      throw createHttpError(
        'Usuario autenticado no válido o inexistente',
        401,
        'UNAUTHORIZED'
      );
    }

    const { dateStr: todayDateStr, dateObj: todayDateObj } =
      getTodayUtcDateOnly();
    const effectiveDateObj = data.effectiveDate ?? todayDateObj;

    const created = await prisma.currencyExchange.create({
      data: {
        currencyId: data.currencyId,
        rate: data.rate,
        effectiveDate: effectiveDateObj,
        createdById: data.createdById,
      },
      include: {
        currency: true,
      },
    });

    await CacheService.del(
      CURRENCY_CACHE_KEYS.list,
      CURRENCY_CACHE_KEYS.latestRates,
      CURRENCY_CACHE_KEYS.currentRates
    );

    const latest = await this.fetchLatestRatesFromDb(todayDateObj);
    const ves = latest.find((c) => c.code === 'VES' || c.code === 'VED');
    const eur = latest.find((c) => c.code === 'EUR');
    const latestEffectiveDate = [ves?.effectiveDate, eur?.effectiveDate]
      .filter((d): d is Date => d instanceof Date)
      .sort((a, b) => b.getTime() - a.getTime())[0];

    RealtimeService.notifyExchangeRateUpdated({
      usdRate: ves?.latestRate ? Number(ves.latestRate) : 75.0,
      eurRate: eur?.latestRate ? Number(eur.latestRate) : 81.5,
      effectiveDate: latestEffectiveDate
        ? latestEffectiveDate.toISOString().split('T')[0]!
        : todayDateStr,
      updatedAt: new Date().toISOString(),
    });

    return created;
  }
}
