# AI Usage Policy

This document outlines the use of AI tools in the development of the FlashSale Inventory & Orders platform.

## Tools Used

- **Antigravity (Google Deepmind)**: Used for architecting the solution, generating boilerplate code, implementing core business logic, documentation, and debugging complex test suites.

## High-Level Prompt Categories

- **Architecture Design**: Prompts regarding multi-tenant isolation using PostgreSQL RLS and high-concurrency handling using Redis Lua scripts.
- **Logic Implementation**: Generating services for order processing, inventory management, and campaign validation.
- **Testing**: Creating unit tests for business rules and load testing scripts.
- **Debugging & Troubleshooting**: Diagnosing hanging Jest test processes, fixing native ESM mocking issues, and resolving TypeScript strict type inference blockages.
- **Security & NFRs**: Hardening Fastify middleware with API key validation, translating Zod schema errors to `400 Bad Request`, and documenting safe-retry patterns in the architecture.
- **Documentation**: Structuring the ARCHITECTURE.md and README.md.

## Decisions and Changes

### Architecture & Implementation
- **Accepted**: The decision to use Redis as a "Gatekeeper" (pre-decrement) was accepted as it's the industry standard for high-concurrency flash sales to avoid DB contention.
- **Changed**: Refined the RLS implementation to use a more robust session management approach that handles connection pooling correctly.
- **Rejected**: Initial idea of using multi-schema for multi-tenancy was rejected in favor of shared-schema + RLS due to lower operational overhead and better resource utilization for this specific scale.

### Testing & Debugging
- **Accepted**: Implemented native ESM mocking using `jest.unstable_mockModule` for deep testing into decoupled DB/Redis layers without restructuring application-side exports artificially.
- **Changed**: Corrected Zod validation tests. The `idempotency_key` test input was failing validation before hitting business logic leading to silent 500 rejection loops; updated to `unique-key-2` to comply with the schema (`min(8)` restriction). Changed mock typings to use strict structural cast (`<any>`) to support Jest overloaded TS signature inferences (the `never` mismatch bug).
- **Rejected**: I rejected continuing with `jest.spyOn` on standard imports for mock simulation because ES modules enforce read-only bindings. I also rejected skipping the test hooks that left "open handles", ensuring `app.close()`, `redis.quit()`, and `db.end()` execute cleanly in teardown.

### Security & Non-Functional Requirements
- **Accepted**: We adopted an `x-api-key` validation pattern resolving via database lookups rather than blindly trusting the `x-tenant-id` header passed by clients. This aligns with B2B multi-tenant security norms.
- **Changed**: Improved error handling inside the Fastify middleware. Synchronous `ZodError` validation failures from route schemas (e.g., missing UUIDs, failed idempotency lengths) were previously bleeding out as unhandled `500` server errors. We intercepted and mapped them to well-formed `400 Bad Request` schema payload issues.
- **Rejected**: We rejected relying entirely on the unit tests for schema validation (`tests/basic.test.ts`). Instead, we converted it into a true Fastify integration test suite (`tests/validation.test.ts`) that hits the live API layer to confirm HTTP 400 and 401 bounding behavior under duress.
## Ownership Statement

I can explain and defend every architectural and implementation decision in this solution.
