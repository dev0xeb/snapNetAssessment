# FlashSale Inventory & Orders Platform

A high-concurrency, multi-tenant flash sale system built with Node.js, PostgreSQL, and Redis.

## Features

- **Multi-tenant Isolation**: Enforced via PostgreSQL Row-Level Security (RLS).
- **High-Concurrency Gatekeeper**: Redis Lua scripts prevent overselling before hitting the database.
- **Idempotency**: Strong request deduplication for reliable retries.
- **Observability**: Structured JSON logging (Pino), Prometheus metrics, and request correlation IDs.
- **Performance**: Keyset (cursor-based) pagination for O(1) listing performance.

## Tech Stack

- **Runtime**: Node.js (TypeScript)
- **Framework**: Fastify
- **Database**: PostgreSQL (RLS, Transactions)
- **Cache**: Redis (Atomic Lua scripts)
- **Validation**: Zod
- **Testing**: Jest, Supertest, k6 (Load Testing)

## Getting Started

### Prerequisites

- Docker and Docker Compose

### Running the System

1.  Clone the repository.
2.  Run the infrastructure:
    ```bash
    docker-compose up -d
    ```
3.  The API will be available at `http://localhost:3000`.

### Local Development

1.  Install dependencies:
    ```bash
    npm install
    ```
2.  Set up environment variables (copy `.env.template` to `.env`).
3.  Run in dev mode:
    ```bash
    npm run dev
    ```

## API Documentation

The OpenAPI 3.0 specification is available at `docs/openapi.yaml`.

### Key Endpoints

- `POST /api/products`: Create a product (Tenant-scoped).
- `POST /api/campaigns`: Schedule a flash sale.
- `POST /api/orders`: Place an order using the Gatekeeper pattern.
- `GET /api/orders`: List orders with filtering and cursor pagination.

## High-Concurrency Strategy: The Gatekeeper

To prevent "database melt" during flash sales, we use Redis as an atomic gatekeeper.
1.  When a campaign is created, stock is synced to Redis.
2.  Incoming orders attempt to decrement stock in Redis using a Lua script.
3.  Only successful Redis decrements proceed to create a PostgreSQL order record.
4.  This guarantees inventory integrity while maintaining high throughput.

## Testing

### Unit Tests
```bash
npm test
```

### Load Testing (k6)
```bash
k6 run tests/load/burst.js
```
The system is designed to handle >200 req/s bursts locally.
