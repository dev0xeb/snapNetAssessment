import { jest, describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import request from 'supertest';
import fastify from 'fastify';
import { v4 as uuidv4 } from 'uuid';
import { AsyncLocalStorage } from 'async_hooks';

const app = fastify();

jest.unstable_mockModule('../src/db/index.js', () => ({
  withTenantDb: jest.fn<any>(),
  withTransaction: jest.fn<any>(),
  getDb: jest.fn<any>().mockReturnValue({ 
      end: jest.fn<any>(), 
      query: jest.fn<any>().mockResolvedValue({ rows: [{ id: uuidv4() }] } as any) // mock valid API key 
  }),
  requestContext: new AsyncLocalStorage()
}));

jest.unstable_mockModule('../src/services/redis.js', () => ({
  default: { set: jest.fn(), quit: jest.fn(), eval: jest.fn(), on: jest.fn() },
  tryDecrementStock: jest.fn()
}));

const { errorHandler, contextMiddleware } = await import('../src/middleware/index.js');
const { default: routes } = await import('../src/api/routes.js');

app.addHook('preHandler', contextMiddleware);
app.setErrorHandler(errorHandler);
app.register(routes, { prefix: '/api' });

describe('Input Validation & Security Endpoints', () => {
  beforeAll(async () => {
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('Security: should return 401 Unauthorized if API key is missing', async () => {
    const res = await request(app.server)
        .post('/api/products')
        // No x-api-key provided
        .send({});
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  it('Products: should return 400 Bad Request on missing fields', async () => {
    const res = await request(app.server)
      .post('/api/products')
      .set('x-api-key', 'valid-key')
      .send({
        sku: 'SKU-INCOMPLETE'
        // missing name, price, stock
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(res.body.issues).toBeDefined();
  });

  it('Orders: should return 400 Bad Request on invalid UUIDs', async () => {
    const res = await request(app.server)
      .post('/api/orders')
      .set('x-api-key', 'valid-key')
      .send({
        campaign_id: 'not-a-uuid',
        user_id: uuidv4(),
        idempotency_key: 'unique-key-2'
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(res.body.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ['campaign_id'] })
      ])
    );
  });

  it('Orders: should return 400 Bad Request on too short idempotency_key', async () => {
    const res = await request(app.server)
      .post('/api/orders')
      .set('x-api-key', 'valid-key')
      .send({
        campaign_id: uuidv4(),
        user_id: uuidv4(),
        idempotency_key: 'short'
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(res.body.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ['idempotency_key'] })
      ])
    );
  });
});
