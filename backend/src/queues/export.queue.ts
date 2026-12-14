import crypto from 'node:crypto';
import { Queue, Worker, type Job } from 'bullmq';
import { ENV } from '../config/env.js';
import {
  getBullMQConnectionOptions,
  isRedisReady,
} from '../config/redis.js';
import { CacheService } from '../services/cache.service.js';
import { ExportService } from '../services/export.service.js';
import { RealtimeService } from '../services/realtime.service.js';
import { logger } from '../config/logger.js';
import type { ExportFiltersDTO } from '../schemas/export.schema.js';

export type ExportJobType = 'inventory-valuation' | 'kardex';

const GENERIC_EXPORT_ERROR_MESSAGE =
  'No se pudo completar la exportación. Intente nuevamente o contacte al administrador.';

export interface ExportJobPayload {
  type: ExportJobType;
  requestedById: number;
  createdAt: string;
  filters?: ExportFiltersDTO;
}

export interface ExportJobResult {
  csv: string;
  filename: string;
  requestedById: number;
  type: ExportJobType;
  createdAt: string;
  completedAt: string;
}

export interface ExportJobStatus {
  jobId: string;
  type: ExportJobType;
  status: 'waiting' | 'active' | 'completed' | 'failed';
  mode: 'bullmq' | 'fallback';
  requestedById: number;
  filename?: string;
  error?: string;
  createdAt: string;
  completedAt?: string;
}

interface FallbackJobEntry {
  status: ExportJobStatus;
  result?: ExportJobResult;
  expiresAt: number;
}

const EXPORT_QUEUE_NAME = 'exports';
const EXPORT_RESULT_TTL_SEC = 900; // 15 minutos
const fallbackJobs = new Map<string, FallbackJobEntry>();

let exportQueue: Queue<ExportJobPayload> | null = null;
let exportWorker: Worker<ExportJobPayload> | null = null;

function buildFilename(type: ExportJobType): string {
  const date = new Date().toISOString().split('T')[0];
  return type === 'inventory-valuation'
    ? `valorizacion_inventario_${date}.csv`
    : `kardex_movimientos_${date}.csv`;
}

async function generateExportCSV(
  type: ExportJobType,
  filters?: ExportFiltersDTO
): Promise<string> {
  if (type === 'inventory-valuation') {
    return ExportService.exportInventoryValuationCSV(filters);
  }
  return ExportService.exportKardexCSV(filters);
}

function cleanupExpiredFallbackJobs(): void {
  const now = Date.now();
  for (const [id, entry] of fallbackJobs.entries()) {
    if (entry.expiresAt <= now) {
      fallbackJobs.delete(id);
    }
  }
}

function getQueuePrefix(): string {
  const prefix = process.env.REDIS_KEY_PREFIX || ENV.REDIS_KEY_PREFIX;
  return prefix.endsWith(':') ? prefix.slice(0, -1) : prefix;
}

function getExportQueue(): Queue<ExportJobPayload> {
  if (!exportQueue) {
    exportQueue = new Queue<ExportJobPayload>(EXPORT_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: getQueuePrefix(),
      defaultJobOptions: {
        removeOnComplete: { age: EXPORT_RESULT_TTL_SEC, count: 100 },
        removeOnFail: { age: EXPORT_RESULT_TTL_SEC, count: 100 },
        attempts: 2,
      },
    });
  }
  return exportQueue;
}

export function startExportWorker(): Worker<ExportJobPayload> | null {
  if (!isRedisReady()) {
    return null;
  }
  if (exportWorker) {
    return exportWorker;
  }

  exportWorker = new Worker<ExportJobPayload>(
    EXPORT_QUEUE_NAME,
    async (job: Job<ExportJobPayload>) => {
      const { type, requestedById, createdAt, filters } = job.data;
      const csv = await generateExportCSV(type, filters);
      const filename = buildFilename(type);
      const completedAt = new Date().toISOString();

      const result: ExportJobResult = {
        csv,
        filename,
        requestedById,
        type,
        createdAt,
        completedAt,
      };

      await CacheService.set(
        `export:result:${job.id}`,
        result,
        EXPORT_RESULT_TTL_SEC
      );

      RealtimeService.notifyExportCompleted(requestedById, {
        jobId: String(job.id),
        type,
        filename,
        downloadUrl: `/api/exports/jobs/${job.id}/download`,
        completedAt,
      });

      return { filename, completedAt };
    },
    {
      connection: getBullMQConnectionOptions(),
      prefix: getQueuePrefix(),
      concurrency: 2,
    }
  );

  exportWorker.on('failed', (job, err) => {
    logger.error(
      { err, jobId: job?.id, type: job?.data?.type },
      'Error procesando job de exportación en BullMQ'
    );
    if (job?.data?.requestedById) {
      RealtimeService.notifyExportFailed(job.data.requestedById, {
        jobId: String(job.id),
        type: job.data.type,
        error: GENERIC_EXPORT_ERROR_MESSAGE,
      });
    }
  });

  exportWorker.on('error', (err) => {
    if (!(process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST))) {
      console.warn(`⚠️ Error en ExportWorker (BullMQ): ${err.message}`);
    }
  });

  return exportWorker;
}

export async function enqueueExportJob(
  type: ExportJobType,
  requestedById: number,
  filters?: ExportFiltersDTO
): Promise<ExportJobStatus> {
  const createdAt = new Date().toISOString();

  if (isRedisReady()) {
    try {
      startExportWorker();
      const queue = getExportQueue();
      const job = await queue.add(type, {
        type,
        requestedById,
        createdAt,
        ...(filters ? { filters } : {}),
      });

      return {
        jobId: String(job.id),
        type,
        status: 'waiting',
        mode: 'bullmq',
        requestedById,
        createdAt,
      };
    } catch {
      // Fallback silencioso a ejecución en memoria si BullMQ falla
    }
  }

  cleanupExpiredFallbackJobs();
  const jobId = `fallback-${crypto.randomUUID()}`;
  const entry: FallbackJobEntry = {
    status: {
      jobId,
      type,
      status: 'waiting',
      mode: 'fallback',
      requestedById,
      createdAt,
    },
    expiresAt: Date.now() + EXPORT_RESULT_TTL_SEC * 1000,
  };
  fallbackJobs.set(jobId, entry);

  setImmediate(async () => {
    entry.status.status = 'active';
    try {
      const csv = await generateExportCSV(type, filters);
      const filename = buildFilename(type);
      const completedAt = new Date().toISOString();
      entry.result = {
        csv,
        filename,
        requestedById,
        type,
        createdAt,
        completedAt,
      };
      entry.status.status = 'completed';
      entry.status.filename = filename;
      entry.status.completedAt = completedAt;
      entry.expiresAt = Date.now() + EXPORT_RESULT_TTL_SEC * 1000;

      RealtimeService.notifyExportCompleted(requestedById, {
        jobId,
        type,
        filename,
        downloadUrl: `/api/exports/jobs/${jobId}/download`,
        completedAt,
      });
    } catch (err) {
      logger.error(
        { err, jobId, type },
        'Error procesando job de exportación en modo fallback'
      );
      entry.status.status = 'failed';
      entry.status.error = GENERIC_EXPORT_ERROR_MESSAGE;
      RealtimeService.notifyExportFailed(requestedById, {
        jobId,
        type,
        error: GENERIC_EXPORT_ERROR_MESSAGE,
      });
    }
  });

  return { ...entry.status };
}

export async function getExportJobStatus(
  jobId: string
): Promise<ExportJobStatus | null> {
  cleanupExpiredFallbackJobs();

  if (jobId.startsWith('fallback-')) {
    const entry = fallbackJobs.get(jobId);
    return entry ? { ...entry.status } : null;
  }

  if (!isRedisReady()) {
    return null;
  }

  try {
    const queue = getExportQueue();
    const job = await queue.getJob(jobId);
    if (!job) {
      return null;
    }

    const state = await job.getState();
    let mappedStatus: ExportJobStatus['status'] = 'waiting';
    if (state === 'active') mappedStatus = 'active';
    else if (state === 'completed') mappedStatus = 'completed';
    else if (state === 'failed') mappedStatus = 'failed';

    const returnValue = job.returnvalue as
      | { filename?: string; completedAt?: string }
      | undefined;

    return {
      jobId: String(job.id),
      type: job.data.type,
      status: mappedStatus,
      mode: 'bullmq',
      requestedById: job.data.requestedById,
      filename: returnValue?.filename,
      error:
        mappedStatus === 'failed' || job.failedReason
          ? GENERIC_EXPORT_ERROR_MESSAGE
          : undefined,
      createdAt: job.data.createdAt,
      completedAt: returnValue?.completedAt,
    };
  } catch {
    return null;
  }
}

export async function getExportJobResult(
  jobId: string
): Promise<ExportJobResult | null> {
  cleanupExpiredFallbackJobs();

  if (jobId.startsWith('fallback-')) {
    const entry = fallbackJobs.get(jobId);
    return entry?.result ?? null;
  }

  return CacheService.get<ExportJobResult>(`export:result:${jobId}`);
}

export async function stopExportQueue(): Promise<void> {
  const worker = exportWorker;
  const queue = exportQueue;
  exportWorker = null;
  exportQueue = null;

  if (worker) {
    await worker.close().catch(() => {});
  }
  if (queue) {
    await queue.close().catch(() => {});
  }
}
