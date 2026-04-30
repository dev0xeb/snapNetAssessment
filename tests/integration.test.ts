import { jest, describe, it, expect, beforeAll, beforeEach, afterAll } from '@jest/globals';
import request from 'supertest';
import fastify from 'fastify';
import { v4 as uuidv4 } from 'uuid';
import { AsyncLocalStorage } from 'async_hooks';

const app = fastify();

jest.unstable_mockModule('../src/db/index.js', () => ({
  withTenantDb: jest.fn(),
  withTransaction: jest.fn(),
  getDb: jest.fn().mockReturnValue({ end: jest.fn() }),
  requestContext: new AsyncLocalStorage()
}));

jest.unstable_mockModule('../src/services/redis.js', () => ({
  default: {
    set: jest.fn(),
    quit: jest.fn(),
    eval: jest.fn(),
    on: jest.fn()
  },
  tryDecrementStock: jest.fn()
}));

const db = await import('../src/db/index.js');
const redis = await import('../src/services/redis.js');
const { default: routes } = await import('../src/api/routes.js');

app.addHook('preHandler', async (req, reply) => {
    (req as any).tenantId = req.headers['x-tenant-id'];
});
app.register(routes, { prefix: '/api' });

describe('Integration Tests', () => {
  const tenantId = uuidv4();
  const campaignId = uuidv4();
  const userId = uuidv4();
  
  beforeAll(async () => {
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await db.getDb().end();
    await redis.default.quit();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Product Management', () => {
    it('should create a product', async () => {
      (db.withTenantDb as jest.Mock<any>).mockResolvedValue({ id: 'p1', sku: 'SKU1' });

      const res = await request(app.server)
        .post('/api/products')
        .set('x-tenant-id', tenantId)
        .send({
          sku: 'SKU1',
          name: 'Product 1',
          price: 1000,
          stock: 10
        });

      expect(res.status).toBe(200);
      expect(res.body.sku).toBe('SKU1');
    });
  });

  describe('Campaigns', () => {
    it('should create a campaign and warm redis', async () => {
      const campaign = { id: campaignId, product_id: 'p1' };
      (db.withTenantDb as jest.Mock<any>).mockImplementation(async (cb: any) => {
          const mockClient = {
              query: jest.fn<any>()
                  .mockResolvedValueOnce({ rows: [campaign] } as any) // Insert campaign
                  .mockResolvedValueOnce({ rows: [{ stock: 50 }] } as any) // Fetch stock
          };
          return cb(mockClient);
      });
      (redis.default.set as jest.Mock<any>).mockResolvedValue('OK' as any);

      const res = await request(app.server)
        .post('/api/campaigns')
        .set('x-tenant-id', tenantId)
        .send({
          product_id: uuidv4(),
          start_time: new Date().toISOString(),
          end_time: new Date(Date.now() + 3600000).toISOString(),
          max_per_user: 5
        });

      expect(res.status).toBe(200);
      expect(redis.default.set as jest.Mock<any>).toHaveBeenCalledWith(`campaign:${campaignId}:stock`, 50);
    });
  });

  describe('Order Placement (Gatekeeper Pattern)', () => {
    it('should confirm order when stock is available in Redis', async () => {
      const idempotencyKey = 'unique-key-1';
      
      const spyDb = db.withTenantDb as jest.Mock<any>;
      spyDb.mockResolvedValueOnce(null); // No existing
      spyDb.mockResolvedValueOnce({ // Campaign active
          id: campaignId,
          start_time: new Date(Date.now() - 1000).toISOString(),
          end_time: new Date(Date.now() + 1000).toISOString(),
          max_per_user: 1
      });
      
      (redis.tryDecrementStock as jest.Mock<any>).mockResolvedValue({ success: true });
      (db.withTransaction as jest.Mock<any>).mockResolvedValue({ id: 'o1', status: 'CONFIRMED' });

      const res = await request(app.server)
        .post('/api/orders')
        .set('x-tenant-id', tenantId)
        .send({
          campaign_id: campaignId,
          user_id: userId,
          idempotency_key: idempotencyKey
        });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('CONFIRMED');
    });

    it('should reject order when out of stock in Redis', async () => {
      const spyDb = db.withTenantDb as jest.Mock<any>;
      spyDb.mockResolvedValueOnce(null);
      spyDb.mockResolvedValueOnce({
          id: campaignId,
          start_time: new Date(Date.now() - 1000).toISOString(),
          end_time: new Date(Date.now() + 1000).toISOString()
      });
      
      (redis.tryDecrementStock as jest.Mock<any>).mockResolvedValue({ success: false, reason: 'OUT_OF_STOCK' });

      const res = await request(app.server)
        .post('/api/orders')
        .set('x-tenant-id', tenantId)
        .send({
          campaign_id: campaignId,
          user_id: userId,
          idempotency_key: 'unique-key-2'
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('OUT_OF_STOCK');
    });

    it('should be idempotent on record lookup', async () => {
        const idempotencyKey = 'existing-key';
        (db.withTenantDb as jest.Mock<any>).mockResolvedValue({ id: 'o1', status: 'CONFIRMED' });

        const res = await request(app.server)
          .post('/api/orders')
          .set('x-tenant-id', tenantId)
          .send({
            campaign_id: campaignId,
            user_id: userId,
            idempotency_key: idempotencyKey
          });

        expect(res.status).toBe(200);
        expect(res.body.id).toBe('o1');
    });
  });

  describe('Order Listing & Pagination', () => {
      it('should return paginated orders with cursor', async () => {
          const orders = [{ id: 'o1', created_at: new Date() }];
          (db.withTenantDb as jest.Mock<any>).mockImplementation(async (cb: any) => {
              const mockClient = { query: jest.fn<any>().mockResolvedValue({ rows: orders } as any) };
              return cb(mockClient);
          });

          const res = await request(app.server)
            .get('/api/orders')
            .set('x-tenant-id', tenantId);

          expect(res.status).toBe(200);
          expect(res.body.data).toHaveLength(1);
          expect(res.body.next_cursor).toBeDefined();
      });
  });
});
