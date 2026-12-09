import { Queue, Worker, type Job } from 'bullmq';
import { ENV } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  getBullMQConnectionOptions,
  isRedisReady,
} from '../config/redis.js';
import { AlertCheckService } from '../services/alert-check.service.js';

type ScheduledJobName = 'inventory-alerts' | 'exchange-rate-reminder';

const SCHEDULER_QUEUE_NAME = 'scheduler';

let schedulerQueue: Queue | null = null;
let schedulerWorker: Worker | null = null;

function getQueuePrefix(): string {
  const prefix = process.env.REDIS_KEY_PREFIX || ENV.REDIS_KEY_PREFIX;
  return prefix.endsWith(':') ? prefix.slice(0, -1) : prefix;
}

export async function startSchedulerWorker(): Promise<Worker | null> {
  if (!isRedisReady()) {
    return null;
  }
  if (schedulerWorker) {
    return schedulerWorker;
  }

  const connection = getBullMQConnectionOptions();
  const prefix = getQueuePrefix();

  schedulerQueue = new Queue(SCHEDULER_QUEUE_NAME, {
    connection,
    prefix,
    defaultJobOptions: {
      removeOnComplete: { count: 50 },
      removeOnFail: { count: 50 },
    },
  });

  // Programar jobs repetitivos idempotentes (upsertJobScheduler en BullMQ v5/v6)
  await schedulerQueue.upsertJobScheduler(
    'daily-inventory-alerts',
    { pattern: process.env.CRON_INVENTORY_ALERTS || '30 7 * * *' },
    { name: 'inventory-alerts', data: { daysThreshold: 30 } }
  );

  await schedulerQueue.upsertJobScheduler(
    'weekday-exchange-rate-reminder',
    { pattern: process.env.CRON_EXCHANGE_RATE_CHECK || '30 8 * * 1-5' },
    { name: 'exchange-rate-reminder', data: {} }
  );

  schedulerWorker = new Worker(
    SCHEDULER_QUEUE_NAME,
    async (job: Job) => {
      const name = job.name as ScheduledJobName;
      if (name === 'inventory-alerts') {
        const days = Number(job.data?.daysThreshold || 30);
        return AlertCheckService.runInventoryAlertsCheck(days);
      }
      if (name === 'exchange-rate-reminder') {
        return AlertCheckService.runExchangeRateCheck();
      }
      return null;
    },
    {
      connection,
      prefix,
      concurrency: 1,
    }
  );

  schedulerWorker.on('error', (err) => {
    logger.warn({ err }, 'Error en SchedulerWorker (BullMQ)');
  });

  return schedulerWorker;
}

export async function stopSchedulerQueue(): Promise<void> {
  const worker = schedulerWorker;
  const queue = schedulerQueue;
  schedulerWorker = null;
  schedulerQueue = null;

  if (worker) {
    await worker.close().catch(() => {});
  }
  if (queue) {
    await queue.close().catch(() => {});
  }
}
