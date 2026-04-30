import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenantDb } from '../db/index.js';
import { placeOrder } from '../services/order.service.js';
import redis from '../services/redis.js';

const ProductSchema = z.object({
  sku: z.string(),
  name: z.string(),
  price: z.number().int(), // in cents
  stock: z.number().int().nonnegative(),
});

const CampaignSchema = z.object({
  product_id: z.string().uuid(),
  start_time: z.string().datetime(),
  end_time: z.string().datetime(),
  max_per_user: z.number().int().optional(),
});

const OrderSchema = z.object({
  campaign_id: z.string().uuid(),
  user_id: z.string().uuid(),
  idempotency_key: z.string().min(8),
});

export default async function routes(fastify: FastifyInstance) {
  // --- Products ---
  fastify.post('/products', async (request, reply) => {
    const data = ProductSchema.parse(request.body);
    const tenantId = (request.headers['x-tenant-id'] as string);

    const res = await withTenantDb(async (client) => {
      const result = await client.query(
        'INSERT INTO products (tenant_id, sku, name, price, stock) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [tenantId, data.sku, data.name, data.price, data.stock]
      );
      return result.rows[0];
    });
    return res;
  });

  fastify.get('/products', async (request, reply) => {
    const res = await withTenantDb(async (client) => {
      const result = await client.query('SELECT * FROM products');
      return result.rows;
    });
    return res;
  });

  // --- Campaigns ---
  fastify.post('/campaigns', async (request, reply) => {
    const data = CampaignSchema.parse(request.body);
    const tenantId = (request.headers['x-tenant-id'] as string);

    const res = await withTenantDb(async (client) => {
      const result = await client.query(
        'INSERT INTO campaigns (tenant_id, product_id, start_time, end_time, max_per_user) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [tenantId, data.product_id, data.start_time, data.end_time, data.max_per_user]
      );
      const campaign = result.rows[0];

      // Pre-heat Redis stock
      const productRes = await client.query('SELECT stock FROM products WHERE id = $1', [data.product_id]);
      const stock = productRes.rows[0]?.stock || 0;
      await redis.set(`campaign:${campaign.id}:stock`, stock);

      return campaign;
    });
    return res;
  });

  // --- Orders ---
  fastify.post('/orders', async (request, reply) => {
    const data = OrderSchema.parse(request.body);
    const result = await placeOrder({
      campaignId: data.campaign_id,
      userId: data.user_id,
      idempotencyKey: data.idempotency_key,
    });

    if (result.error) {
      return reply.status(result.status || 400).send({
        code: result.error,
        message: `Order rejected: ${result.error}`,
        request_id: (reply.getHeader('x-request-id') as string),
      });
    }

    return result.order;
  });

  fastify.get('/orders', async (request, reply) => {
    const { status, start_date, end_date, cursor, limit = 50 } = request.query as any;
    
    const res = await withTenantDb(async (client) => {
      let query = 'SELECT * FROM orders WHERE 1=1';
      const params: any[] = [];

      if (status) {
        params.push(status);
        query += ` AND status = $${params.length}`;
      }
      if (start_date) {
        params.push(start_date);
        query += ` AND created_at >= $${params.length}`;
      }
      if (end_date) {
        params.push(end_date);
        query += ` AND created_at <= $${params.length}`;
      }

      // Keyset pagination
      if (cursor) {
        const [cursorDate, cursorId] = Buffer.from(cursor, 'base64').toString().split('|');
        params.push(cursorDate, cursorId);
        query += ` AND (created_at, id) < ($${params.length - 1}, $${params.length})`;
      }

      query += ` ORDER BY created_at DESC, id DESC LIMIT $${params.length + 1}`;
      params.push(limit);

      const result = await client.query(query, params);
      const orders = result.rows;

      let nextCursor = null;
      if (orders.length > 0) {
        const last = orders[orders.length - 1];
        nextCursor = Buffer.from(`${last.created_at.toISOString()}|${last.id}`).toString('base64');
      }

      return { data: orders, next_cursor: nextCursor };
    });

    return res;
  });
}
