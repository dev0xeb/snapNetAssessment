import { FastifyRequest, FastifyReply } from 'fastify';
import { v4 as uuidv4 } from 'uuid';
import { requestContext, getDb } from '../db/index.js';
import logger from '../utils/logger.js';
import { ZodError } from 'zod';

export async function contextMiddleware(req: FastifyRequest, reply: FastifyReply) {
  const correlationId = (req.headers['x-request-id'] as string) || uuidv4();
  reply.header('x-request-id', correlationId);

  const apiKey = req.headers['x-api-key'] as string;
  let tenantId = req.headers['x-tenant-id'] as string; // fallback or explicit

  if (apiKey) {
    const res = await getDb().query('SELECT id FROM tenants WHERE api_key = $1', [apiKey]);
    if (res.rows.length === 0) {
      reply.status(401).send({
        code: 'UNAUTHORIZED',
        message: 'Invalid API Key',
        request_id: correlationId,
      });
      return reply;
    }
    tenantId = res.rows[0].id;
  } else if (!tenantId) {
    reply.status(401).send({
      code: 'UNAUTHORIZED',
      message: 'API Key is required',
      request_id: correlationId,
    });
    return reply;
  }

  return new Promise((resolve) => {
    requestContext.run({ tenantId, correlationId }, () => {
      resolve(undefined);
    });
  });
}

export async function authMiddleware(req: FastifyRequest, reply: FastifyReply) {
  const context = requestContext.getStore();
  if (!context?.tenantId) {
    reply.status(401).send({
      code: 'UNAUTHORIZED',
      message: 'Tenant ID is required',
      request_id: context?.correlationId,
    });
    return reply;
  }
}

export const errorHandler = (error: any, request: FastifyRequest, reply: FastifyReply) => {
  const context = requestContext.getStore();
  const requestId = context?.correlationId;

  if (error?.name === 'ZodError' || error instanceof ZodError) {
    reply.status(400).send({
      code: 'BAD_REQUEST',
      message: 'Validation failed',
      issues: error.issues,
      request_id: requestId,
    });
    return;
  }

  logger.error({ err: error, requestId }, 'Unhandled Error');

  const statusCode = error.statusCode || 500;
  reply.status(statusCode).send({
    code: error.code || 'INTERNAL_SERVER_ERROR',
    message: error.message || 'Internal Server Error',
    request_id: requestId,
  });
};
