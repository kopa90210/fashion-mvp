# Wardrobe Intelligence private beta

## Problem and user value

Help users decide whether to restyle, look for one garment, hold off, or complete their wardrobe data. A hypothetical specification must earn its place through examples using confirmed owned garments.

## Current repository state and product scope

Baseline is `8c0345b` on `feat/wi-backend`. The approved [WI-0 audit](wi-0-architecture-audit.md) records the existing engine, ownership, metered provider and legacy shopper paths. This execution covers backend WI-1 through WI-3.

## Architecture and data flow

Authenticated membership and DNA read → bounded normalized evidence → deterministic owned and hypothetical outfit samples → existing staging guard and typed response. Keep decision ranking in application code. A request makes no provider or retailer calls.

## Contracts, database and security

Freeze v1 in `src/lib/wardrobe-intelligence/contracts.ts`. Use the existing wardrobe intelligence endpoint and its auth, request and quota guards. No migrations are required for the proposed stored attributes. Missing item occasion metadata and field-level authorship remain unknown. Keep signed media, prompts, telemetry and persistence credentials outside the response.

## Implementation gates

1. Normalize scoped evidence and freeze the shared contract.
2. Generate and validate bounded outfit samples with owned substitution checks.
3. Connect the pure decision to staging after deterministic evaluation passes.

## Failure modes, observability and rollback

A failed read follows the existing unavailable path. Empty or incomplete evidence produces a targeted domain outcome. Existing quota applies even to duplicate requests. Use deterministic revision and decision identity to distinguish changed inputs. Measure aggregate outcomes and bounded sample sizes in QA. Disable the new flag to remove the route variant.

## Test evidence

Verification in progress.

## Validation metric

Track evidence validity, false BUY on redundant or insufficient fixtures, and whether beta participants use the owned looks or purchase criteria.
