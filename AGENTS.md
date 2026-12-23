# Web Tools Everything Engineering Guide

## Architecture

- `apps/web` is the authenticated React product shell.
- `apps/api` is the Fastify modular monolith and serves the production web build.
- `packages/domain` owns shared schemas, financial value conversion, and deterministic analytics.
- Runtime data belongs under `data/` and must never be committed.

## Module Contract

Every new tool must declare a stable module id, navigation label and icon, frontend route, backend route prefix, authorization requirement, migrations, and tests. Cross-module imports go through shared packages; modules do not reach into another module's storage implementation.

## Financial Rules

- Store money as integer minor units and quantities/prices as scaled integers.
- Deposits and withdrawals are external cash flows, not profit and loss.
- Buys and sells are allocation events, not income and expense.
- Never label security attribution as exact when linked trading events are incomplete.
- All reports expose their actual start/end snapshot dates and calculation quality.

## Change Discipline

Keep migrations append-only, API routes versioned under `/api/v1`, and CSV formats documented. Add focused tests for every formula or migration change. Preserve the image module when changing shared infrastructure.
