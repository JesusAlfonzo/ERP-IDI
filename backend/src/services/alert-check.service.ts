import { BatchStatus } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { DashboardService } from './dashboard.service.js';
import { RealtimeService } from './realtime.service.js';

export interface InventoryAlertsSummary {
  expiringCount: number;
  expiredCount: number;
  lowStockCount: number;
  daysThreshold: number;
  checkedAt: string;
}

export interface ExchangeRateCheckSummary {
  hasTodayRate: boolean;
  date: string;
  checkedAt: string;
}

export class AlertCheckService {
  private static inFlightInventoryChecks = new Map<
    number,
    Promise<InventoryAlertsSummary>
  >();
  private static inFlightExchangeRateCheck: Promise<ExchangeRateCheckSummary> | null =
    null;

  /**
   * Revisa lotes próximos a vencer (o ya vencidos) y productos bajo stock mínimo.
   * Deduplica ejecuciones concurrentes (single-flight) para evitar notificaciones duplicadas.
   */
  static runInventoryAlertsCheck(
    daysThreshold = 30
  ): Promise<InventoryAlertsSummary> {
    const existing = this.inFlightInventoryChecks.get(daysThreshold);
    if (existing) {
      return existing;
    }

    const promise = this.executeInventoryAlertsCheck(daysThreshold).finally(
      () => {
        this.inFlightInventoryChecks.delete(daysThreshold);
      }
    );
    this.inFlightInventoryChecks.set(daysThreshold, promise);
    return promise;
  }

  private static async executeInventoryAlertsCheck(
    daysThreshold: number
  ): Promise<InventoryAlertsSummary> {
    const now = new Date();
    const todayUtc = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    );
    const thresholdDate = new Date(todayUtc);
    thresholdDate.setUTCDate(thresholdDate.getUTCDate() + daysThreshold);

    const [expiredCount, expiringCount, productsWithStock] = await Promise.all([
      prisma.stockBatch.count({
        where: {
          status: BatchStatus.DISPONIBLE,
          currentQuantity: { gt: 0 },
          expirationDate: { lt: todayUtc },
        },
      }),
      prisma.stockBatch.count({
        where: {
          status: BatchStatus.DISPONIBLE,
          currentQuantity: { gt: 0 },
          expirationDate: { gte: todayUtc, lte: thresholdDate },
        },
      }),
      prisma.product.findMany({
        where: {
          isActive: true,
          minStockAlert: { gt: 0 },
        },
        select: {
          id: true,
          minStockAlert: true,
          stockBatches: {
            where: {
              status: BatchStatus.DISPONIBLE,
              currentQuantity: { gt: 0 },
            },
            select: {
              currentQuantity: true,
            },
          },
        },
      }),
    ]);

    let lowStockCount = 0;
    for (const prod of productsWithStock) {
      const totalStock = prod.stockBatches.reduce(
        (sum, b) => sum + Number(b.currentQuantity),
        0
      );
      if (totalStock <= prod.minStockAlert) {
        lowStockCount += 1;
      }
    }

    const summary: InventoryAlertsSummary = {
      expiringCount,
      expiredCount,
      lowStockCount,
      daysThreshold,
      checkedAt: new Date().toISOString(),
    };

    if (expiredCount > 0 || expiringCount > 0 || lowStockCount > 0) {
      await DashboardService.invalidateCache();

      const parts: string[] = [];
      if (expiredCount > 0) parts.push(`${expiredCount} lote(s) vencido(s)`);
      if (expiringCount > 0) {
        parts.push(
          `${expiringCount} lote(s) por vencer (<= ${daysThreshold} días)`
        );
      }
      if (lowStockCount > 0) {
        parts.push(`${lowStockCount} producto(s) bajo stock mínimo`);
      }

      RealtimeService.notifyRoles(
        ['ADMINISTRADOR', 'COORDINADOR', 'ALMACENISTA'],
        {
          type: expiredCount > 0 ? 'ALERT' : 'WARNING',
          title: 'Revisión Automática de Inventario',
          message: `Se detectaron: ${parts.join(' · ')}.`,
          link: '/inventory/products',
        }
      );
    }

    return summary;
  }

  /**
   * Verifica si existe al menos una tasa BCV registrada para el día actual.
   * Deduplica ejecuciones concurrentes (single-flight) para evitar alertas duplicadas.
   */
  static runExchangeRateCheck(): Promise<ExchangeRateCheckSummary> {
    if (this.inFlightExchangeRateCheck) {
      return this.inFlightExchangeRateCheck;
    }

    const promise = this.executeExchangeRateCheck().finally(() => {
      this.inFlightExchangeRateCheck = null;
    });
    this.inFlightExchangeRateCheck = promise;
    return promise;
  }

  private static async executeExchangeRateCheck(): Promise<ExchangeRateCheckSummary> {
    const now = new Date();
    const dateStr = now.toISOString().split('T')[0]!;
    const todayUtc = new Date(`${dateStr}T00:00:00.000Z`);

    const count = await prisma.currencyExchange.count({
      where: {
        effectiveDate: todayUtc,
      },
    });

    const hasTodayRate = count > 0;
    const summary: ExchangeRateCheckSummary = {
      hasTodayRate,
      date: dateStr,
      checkedAt: new Date().toISOString(),
    };

    if (!hasTodayRate) {
      RealtimeService.notifyRoles(['ADMINISTRADOR', 'ADMINISTRACION'], {
        type: 'WARNING',
        title: 'Recordatorio: Tasa BCV del día pendiente',
        message: `Aún no se ha registrado la tasa oficial BCV para la fecha ${dateStr}.`,
        link: '/dashboard',
      });
    }

    return summary;
  }

  static async runAllChecks(daysThreshold = 30) {
    const [inventory, exchangeRate] = await Promise.all([
      this.runInventoryAlertsCheck(daysThreshold),
      this.runExchangeRateCheck(),
    ]);

    return {
      inventory,
      exchangeRate,
    };
  }
}
