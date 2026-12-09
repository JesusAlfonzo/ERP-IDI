import { prisma } from '../config/prisma.js';
import { CacheService } from './cache.service.js';
import { RealtimeService } from './realtime.service.js';

const CURRENCY_TTL_SECONDS = 120;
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

  static async getLatestRates() {
    return CacheService.getOrSet(
      CURRENCY_CACHE_KEYS.latestRates,
      CURRENCY_TTL_SECONDS,
      async () => {
        // Obtiene la última tasa registrada para cada moneda
        const currencies = await prisma.currency.findMany({
          include: {
            exchanges: {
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
    );
  }

  static async registerRate(data: RegisterExchangeRateDTO) {
    const currency = await prisma.currency.findUnique({
      where: { id: data.currencyId },
    });

    if (!currency) {
      throw new Error('Moneda no encontrada');
    }

    const created = await prisma.currencyExchange.create({
      data: {
        currencyId: data.currencyId,
        rate: data.rate,
        effectiveDate: data.effectiveDate ?? new Date(),
        createdById: data.createdById,
      },
      include: {
        currency: true,
      },
    });
    await CacheService.del(
      CURRENCY_CACHE_KEYS.latestRates,
      CURRENCY_CACHE_KEYS.currentRates
    );

    const latest = await this.getLatestRates();
    const ves = latest.find((c) => c.code === 'VES' || c.code === 'VED');
    const eur = latest.find((c) => c.code === 'EUR');
    RealtimeService.notifyExchangeRateUpdated({
      usdRate: ves?.latestRate ? Number(ves.latestRate) : Number(data.rate),
      eurRate: eur?.latestRate ? Number(eur.latestRate) : 0,
      effectiveDate: (data.effectiveDate ?? new Date()).toISOString().split('T')[0]!,
      updatedAt: new Date().toISOString(),
    });

    return created;
  }
}
