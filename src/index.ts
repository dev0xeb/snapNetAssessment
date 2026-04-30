import 'dotenv/config';
import fastify from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import { contextMiddleware, errorHandler } from './middleware/index.js';
import routes from './api/routes.js';
import logger from './utils/logger.js';
import { metrics } from './utils/metrics.js';
import { collectDefaultMetrics, register } from 'prom-client';

const app = fastify({
  logger: false, // We use our own pino instance
});

// Setup Metrics
collectDefaultMetrics();

// Extensions & Middleware
app.register(helmet);
app.register(cors);

app.addHook('onRequest', async (request, reply) => {
  metrics.requestCounter.inc({
    method: request.method,
    path: request.url,
  });
});

app.addHook('preHandler', contextMiddleware);

// Routes
app.register(routes, { prefix: '/api' });

// Health & Metrics
app.get('/health', async () => ({ status: 'UP', timestamp: new Date().toISOString() }));
app.get('/metrics', async (req, reply) => {
  reply.header('Content-Type', register.contentType);
  return register.metrics();
});

app.setErrorHandler(errorHandler);

const start = async () => {
  try {
    const port = Number(process.env.PORT) || 3000;
    await app.listen({ port, host: '0.0.0.0' });
    logger.info(`Server listening on port ${port}`);
  } catch (err) {
    logger.error(err);
    process.exit(1);
  }
};

start();
