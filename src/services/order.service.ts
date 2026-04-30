import { withTransaction, withTenantDb, requestContext } from '../db/index.js';
import { tryDecrementStock } from './redis.js';
import logger from '../utils/logger.js';
import { v4 as uuidv4 } from 'uuid';
import { metrics } from '../utils/metrics.js';

export interface OrderRequest {
  campaignId: string;
  userId: string;
  idempotencyKey: string;
}

export async function placeOrder(orderReq: OrderRequest) {
  const timer = metrics.orderLatencyHistogram.startTimer();
  const context = requestContext.getStore();
  const requestId = context?.correlationId || uuidv4();

  // 1. Check Idempotency
  const existingOrder = await withTenantDb(async (client) => {
    const res = await client.query(
      'SELECT id, status, rejection_reason FROM orders WHERE idempotency_key = $1',
      [orderReq.idempotencyKey]
    );
    return res.rows[0];
  });

  if (existingOrder) {
    logger.info({ orderId: existingOrder.id }, 'Order already exists (idempotent retry)');
    return { order: existingOrder, source: 'cache' };
  }

  // 2. Fetch Campaign Details
  const campaign = await withTenantDb(async (client) => {
    const res = await client.query(
      `SELECT c.id, c.product_id, c.start_time, c.end_time, c.max_per_user, p.stock as current_db_stock
       FROM campaigns c
       JOIN products p ON c.product_id = p.id
       WHERE c.id = $1`,
      [orderReq.campaignId]
    );
    return res.rows[0];
  });

  if (!campaign) {
    return { error: 'CAMPAIGN_NOT_FOUND', status: 404 };
  }

  // 3. Validate Campaign window
  const now = new Date();
  if (now < new Date(campaign.start_time)) {
    metrics.orderTotalCounter.inc({ status: 'REJECTED', reason: 'CAMPAIGN_NOT_STARTED' });
    timer();
    return { error: 'CAMPAIGN_NOT_STARTED', status: 400 };
  }
  if (now > new Date(campaign.end_time)) {
    metrics.orderTotalCounter.inc({ status: 'REJECTED', reason: 'CAMPAIGN_ENDED' });
    timer();
    return { error: 'CAMPAIGN_ENDED', status: 400 };
  }

  // 4. Try Stock Decrement in Redis (The Gatekeeper)
  const stockResult = await tryDecrementStock(
    orderReq.campaignId,
    orderReq.userId,
    1,
    campaign.max_per_user
  );

  if (!stockResult.success) {
    // Record rejection in DB for observability if needed, or just return
    await withTenantDb(async (client) => {
        await client.query(
            `INSERT INTO orders (tenant_id, campaign_id, user_id, status, rejection_reason, idempotency_key, request_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [context?.tenantId, orderReq.campaignId, orderReq.userId, 'REJECTED', stockResult.reason, orderReq.idempotencyKey, requestId]
        );
    });
    metrics.orderTotalCounter.inc({ status: 'REJECTED', reason: stockResult.reason || 'REJECTED' });
    timer();
    return { error: stockResult.reason || 'REJECTED', status: 400 };
  }

  // 5. Finalize Order in DB
  try {
    const order = await withTransaction(async (client) => {
      // Create Pending Order
      const res = await client.query(
        `INSERT INTO orders (tenant_id, campaign_id, user_id, status, idempotency_key, request_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, status, created_at`,
        [context?.tenantId, orderReq.campaignId, orderReq.userId, 'CONFIRMED', orderReq.idempotencyKey, requestId]
      );
      
      // Also decrement physical stock in DB
      await client.query(
        'UPDATE products SET stock = stock - 1 WHERE id = $1 AND stock > 0',
        [campaign.product_id]
      );

      return res.rows[0];
    });

    metrics.orderTotalCounter.inc({ status: 'CONFIRMED' });
    timer();
    return { order, source: 'new' };
  } catch (err) {
    logger.error({ err }, 'Failed to finalize order');
    // Note: If DB fails after Redis decrement, we have a mismatch.
    // In a production system, we'd have a compensating action or a reconciliation worker.
    // For now, we'll return an error and expect the client to retry (idempotency will handle it if we didn't insert).
    throw err;
  }
}
