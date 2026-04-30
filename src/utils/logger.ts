import pino from 'pino';
import { requestContext } from '../db/index.js';

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  formatters: {
    level: (label) => {
      return { level: label.toUpperCase() };
    },
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  mixin() {
    const store = requestContext.getStore();
    return {
      tenantId: store?.tenantId,
      requestId: store?.correlationId,
    };
  },
  transport: process.env.NODE_ENV === 'development' ? {
    target: 'pino-pretty',
    options: {
      colorize: true,
    },
  } : undefined,
});

export default logger;
