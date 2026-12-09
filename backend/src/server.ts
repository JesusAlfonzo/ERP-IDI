import http from 'node:http';
import app from './app.js';
import { ENV } from './config/env.js';
import { logger } from './config/logger.js';
import { closeRedis, initRedis } from './config/redis.js';
import {
  attachRedisAdapterToSocket,
  closeSocketServer,
  initSocketServer,
} from './config/socket.js';
import { startExportWorker, stopExportQueue } from './queues/export.queue.js';
import {
  startSchedulerWorker,
  stopSchedulerQueue,
} from './queues/scheduler.queue.js';

const httpServer = http.createServer(app);
initSocketServer(httpServer);

httpServer.listen(ENV.PORT, () => {
  logger.info(
    { port: ENV.PORT },
    `SGCI Backend corriendo en http://localhost:${ENV.PORT}`
  );
  logger.info(
    `Health check disponible en http://localhost:${ENV.PORT}/api/health`
  );
  logger.info(`Socket.IO activo en ws://localhost:${ENV.PORT}`);

  // Inicialización no bloqueante de Redis, Redis Adapter y Workers BullMQ (con fallback automático)
  void initRedis().then(async (connected) => {
    if (connected) {
      const adapterAttached = await attachRedisAdapterToSocket();
      if (adapterAttached) {
        logger.info('Socket.IO Redis Adapter conectado');
      }
      startExportWorker();
      logger.info('BullMQ ExportWorker iniciado');

      await startSchedulerWorker();
      logger.info('BullMQ SchedulerWorker iniciado (alertas programadas)');
    }
  });
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'Señal recibida. Cerrando servicios...');
  await stopSchedulerQueue();
  await stopExportQueue();
  await closeSocketServer();
  await closeRedis();
  httpServer.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
