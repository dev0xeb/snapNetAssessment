import { jest, describe, it, expect, beforeAll } from '@jest/globals';
import request from 'supertest';
import fastify from 'fastify';
import { v4 as uuidv4 } from 'uuid';

// Minimal test to verify endpoint routing works
const mockRoutes = async (f: any) => {
  f.get('/api/test', async () => ({ ok: true }));
};

const app = fastify();
app.register(mockRoutes);

describe('Minimal Integration', () => {
  beforeAll(async () => {
    await app.ready();
  });

  it('should respond to test endpoint', async () => {
    const res = await request(app.server).get('/api/test');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });
});
