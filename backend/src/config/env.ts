import dotenv from 'dotenv';

dotenv.config();

export const ENV = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: process.env.PORT || 3000,
  DATABASE_URL: process.env.DATABASE_URL,
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',
  REDIS_ENABLED: process.env.REDIS_ENABLED !== 'false',
  REDIS_KEY_PREFIX: process.env.REDIS_KEY_PREFIX || 'erp:',
  RATE_LIMIT_LOGIN_MAX: Number(process.env.RATE_LIMIT_LOGIN_MAX || 10),
  RATE_LIMIT_LOGIN_WINDOW_SEC: Number(
    process.env.RATE_LIMIT_LOGIN_WINDOW_SEC || 900
  ),
};
