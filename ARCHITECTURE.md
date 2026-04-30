# System Architecture: FlashSale Inventory & Orders Platform

## Overview

This system is a multi-tenant, high-concurrency flash sale platform designed for scalability, reliability, and strict inventory integrity.

## Explicit Assumptions & Design Decisions

To meet the core directives of stable load behavior over feature bloat, several explicit assumptions drove the design:
1. **Security Context (B2B)**: We assume the API is consumed server-to-server by tenant backend applications over HTTPS. Thus, a robust `x-api-key` header middleware lookup against PostgreSQL was chosen. Complex OAuth2 or Identity Provider (IdP) integrations were omitted to avoid over-engineering structural complexity.
2. **Consistency over Availability**: During a Flash Sale peak, overselling is catastrophic. We assume that rejecting purchases (`400 OUT_OF_STOCK`) when Redis or DB limits are aggressively debated is preferable to eventually consistent models that permit negative physical inventory.
3. **Multi-Tenancy Threshold**: We assume a shared-table schema backed by native PostgreSQL Row-Level Security (RLS) satisfies tenant isolation efficiently. Sharded databases or schema-per-tenant topologies present operational and migration complexity exceeding what is necessary for `200 req/s` burst loads.

## Data Model

### PostgreSQL Schema
- **Tenants**: Represents individual stores.
- **Products**: Tenant-owned inventory. Stores price as `BIGINT` (cents) to avoid precision issues.
- **Campaigns**: Defined sales periods for products.
- **Orders**: Customer purchase records with statuses (`PENDING`, `CONFIRMED`, `REJECTED`).
- **Idempotency Keys**: Used to prevent duplicate processing of the same request.

### Indexing Strategy
- `tenant_id` on all tables to support RLS and fast tenant-specific queries.
- `(campaign_id, user_id)` unique constraint on Orders if `max_per_user` is enforced at the DB level (though it's also checked in logic).
- `(idempotency_key, tenant_id)` unique index for fast lookups.
- Keyset pagination indexes on `(created_at, id)` for stable paging.
- **Campaign Windows**: Boundary behavior is strictly implemented as `start_time <= NOW <= end_time` (both inclusive). All times are handled in UTC.
- **Order Sorting**: Orders are sorted by `created_at DESC, id DESC`. This provides a stable, deterministic order across paginated results, avoiding the "jumping items" problem common with offset pagination during concurrent writes.

## Concurrency Strategy: The "Gatekeeper" Pattern

To handle bursts of >200 req/s on single products, the system uses a two-tier inventory management approach:

1.  **Tier 1: Redis Gatekeeper**:
    - Inventory is loaded into Redis when a campaign starts.
    - An atomic Lua script decrements stock in Redis.
    - If Redis decrement fails (out of stock), the request is rejected immediately without hitting the database.
2.  **Tier 2: DB Soft Reservation**:
    - If Redis succeeds, a "PENDING" order is created in PostgreSQL.
    - A background worker or the same transaction (depending on consistency requirements) finalizes the order.
    - This prevents "database melt" by capping the number of write operations to the actual physical stock available.

## Tenant Isolation

- **Shared Database, Shared Schema**: All tenants share the same tables.
- **PostgreSQL Row-Level Security (RLS)**:
    - Every table has a `tenant_id`.
    - A policy is applied: `USING (tenant_id = current_setting('app.current_tenant_id')::UUID)`.
    - The application sets this context on every connection checkout from the pool.

## Scaling Strategy

- **Horizontal Scaling**: The API service is stateless and can be scaled horizontally.
- **Redis Partitioning**: Redis can be clustered if inventory volume grows.
- **Database Scaling**: Read replicas for order listing/history queries. Primary DB mostly handles write-heavy order creation.

## Failure Modes and Mitigations

- **Redis Crash**: If Redis goes down, the system can fallback to direct DB writes (slower) or fail closed to prevent overselling. Inventory can be reconstructed from confirmed DB orders.
- **Network Glitch and Retry Zones**: Clients can safely retry operations if they receive a `5xx` error or encounter a network timeout. Duplicate orders are prevented via robust idempotency keys. Retries are NOT safe and should NOT be attempted on `4xx` errors (e.g., Validation Error or Campaign Ended).
- **Idempotency Strategy & Retention**: The `idempotency_key` is securely checked against the primary database before any stock decrement or transaction occurs. To prevent indefinite database bloat, idempotency keys and their associated request logs have a TTL (Time-to-Live) of 48 hours. A background cron job safely purges keys older than 48 hours.
- **Race conditions**: Prevented by atomic Redis operations and DB constraints.
