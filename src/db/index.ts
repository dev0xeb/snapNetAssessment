import { Pool, PoolClient } from 'pg';
import { AsyncLocalStorage } from 'async_hooks';

export interface RequestContext {
  tenantId?: string;
  correlationId?: string;
}

export const requestContext = new AsyncLocalStorage<RequestContext>();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

export const getDb = () => pool;

/**
 * Execute work within a database client that has the tenant ID set for RLS.
 */
export async function withTenantDb<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const context = requestContext.getStore();
  if (!context?.tenantId) {
    throw new Error('Tenant ID not found in request context');
  }

  const client = await pool.connect();
  try {
    // Set the tenant ID for RLS
    await client.query(`SET LOCAL app.current_tenant_id = '${context.tenantId}'`);
    return await work(client);
  } finally {
    client.release();
  }
}

/**
 * Transactional version of withTenantDb
 */
export async function withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const context = requestContext.getStore();
  if (!context?.tenantId) {
    throw new Error('Tenant ID not found in request context');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL app.current_tenant_id = '${context.tenantId}'`);
    try {
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  } finally {
    client.release();
  }
}
