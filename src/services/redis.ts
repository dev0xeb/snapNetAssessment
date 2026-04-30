import { Redis } from 'ioredis';
import logger from '../utils/logger.js';

const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: 3,
});

redis.on('error', (err) => {
  logger.error({ err }, 'Redis Connection Error');
});

/**
 * Lua script for atomic stock decrement.
 * 1. Checks if campaign is active (could be done part in logic, part in lua)
 * 2. Checks if user has already exceeded max_per_user (optional integration)
 * 3. Checks stock and decrements
 * Keys: [stock_key, user_limit_key]
 * Args: [amount, max_per_user]
 */
const DECREMENT_STOCK_LUA = `
local stock_key = KEYS[1]
local user_purchase_key = KEYS[2]
local amount = tonumber(ARGV[1])
local max_per_user = tonumber(ARGV[2])

-- Check stock
local current_stock = tonumber(redis.call('GET', stock_key) or "0")
if current_stock < amount then
    return -1 -- OUT_OF_STOCK
end

-- Check user limit if applicable
if max_per_user > 0 then
    local user_count = tonumber(redis.call('GET', user_purchase_key) or "0")
    if user_count + amount > max_per_user then
        return -2 -- MAX_PER_USER_EXCEEDED
    end
end

-- Decrement stock and increment user count
redis.call('DECRBY', stock_key, amount)
if max_per_user > 0 then
    redis.call('INCRBY', user_purchase_key, amount)
    -- Set TTL for user purchase limit to 24h (or campaign duration)
    redis.call('EXPIRE', user_purchase_key, 86400)
end

return 1 -- SUCCESS
`;

export async function tryDecrementStock(
  campaignId: string,
  userId: string,
  amount: number,
  maxPerUser: number | null
): Promise<{ success: boolean; reason?: 'OUT_OF_STOCK' | 'MAX_PER_USER_EXCEEDED' }> {
  const stockKey = `campaign:${campaignId}:stock`;
  const userKey = `campaign:${campaignId}:user:${userId}:buys`;

  const result = await redis.eval(
    DECREMENT_STOCK_LUA,
    2,
    stockKey,
    userKey,
    amount,
    maxPerUser || 0
  ) as number;

  if (result === 1) return { success: true };
  if (result === -1) return { success: false, reason: 'OUT_OF_STOCK' };
  if (result === -2) return { success: false, reason: 'MAX_PER_USER_EXCEEDED' };
  
  return { success: false };
}

export default redis;
