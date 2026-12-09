import crypto from 'node:crypto';
import pino from 'pino';
import { pinoHttp } from 'pino-http';

const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

export const logger = pino({
  level: isTest ? 'silent' : process.env.LOG_LEVEL || 'info',
  base: {
    service: 'erp-idi-backend',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export const httpLogger = pinoHttp({
  logger,
  genReqId(req, res) {
    const existing = req.headers['x-request-id'];
    const id =
      typeof existing === 'string' && existing.trim().length > 0
        ? existing.trim()
        : crypto.randomUUID();
    res.setHeader('X-Request-Id', id);
    return id;
  },
  customLogLevel(_req, res, err) {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  autoLogging: {
    ignore(req) {
      return req.url === '/api/health';
    },
  },
});
