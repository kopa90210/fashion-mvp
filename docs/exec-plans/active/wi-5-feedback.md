# WI-5 Daily Find feedback and verification

**Workspace** `feat/wi-backend` · **Baseline** `9dedf28` · **Date** 12 December 2026

## Product scope and architecture

Capture whether beta users saw or found a Daily Find useful, already own the proposed kind of garment, accepted a displayed outfit example, or expressed purchase intent. These events measure behavior. They do not change Fashion DNA, save outfits, or complete a purchase.

The closest existing conventions are `preference_events` and `outfit_interactions`. Preference events are versioned alongside Fashion DNA and are consumed by calibration. Outfit interactions are the closer behavioral pattern, with an owner scope, bounded event vocabulary and database-enforced idempotency. They require a persisted outfit UUID, whereas Daily Finds has one brief and several transient examples. The available G1 saved-and-worn plan and related SQL implement durable outfit behavior. A separate G1 Daily Find analytics schema was not located in the checked-in plans or the local WI-Core documents.

WI-5 adds a minimal server-issued decision receipt and a behavioral event table. The receipt stores the authenticated owner, decision ID, wardrobe revision, verdict, policy version and displayed-example count. It contains no garment IDs, images, prompts, preference text, or provider data. The route issues it using a privileged client only after the deterministic engine returns a decision. It advertises feedback only after receipt registration succeeds. The original decision response stays available if receipt storage is unavailable.

## Frozen v1 handoff for Antigravity

Use the existing `POST /api/wardrobe/intelligence` Daily Find action to get the unchanged v1 decision body. Offer feedback when the response includes `Daily-Find-Feedback-Version: 1`. Send a same-origin authenticated JSON request to `POST /api/wardrobe/intelligence/feedback` with exactly these fields:

```json
{
  "version": 1,
  "decisionId": "<decisionId from the displayed brief>",
  "wardrobeRevision": "<wardrobeRevision from the displayed brief>",
  "event": "outfit_accepted",
  "outfitIndex": 0
}
```

Import the [shared v1 types](../../../src/lib/wardrobe-intelligence/feedback-contract.ts) and event vocabulary after the controlled merge. `outfitIndex` is required for `outfit_accepted` and omitted otherwise. Index from zero into `unlockEvidence.examples` on BUY and `ownedEvidence.examples` on other verdicts. Preserve the original index if rendering a subset. Only send acceptance for a real rendered example. The response is `{ "version": 1, "eventId": "<uuid>" }`. A duplicate returns that same ID. The feedback endpoint does not use a client idempotency key.

| Event | Eligibility and identity |
| --- | --- |
| `decision_viewed` | Once per issued decision. Record after it is displayed. |
| `helpful` or `not_helpful` | One shared vote per decision. An exact retry returns the same ID. Submitting the opposite vote after one has been recorded returns 409. |
| `already_owned` | BUY only, once per decision. The user reports already owning a garment like the proposed addition. |
| `outfit_accepted` | Once per displayed example index. This records acceptance of the suggestion. |
| `purchase_intent` | BUY only, once per decision. This means expressed interest in looking for or purchasing the specified garment. |

Errors return the existing JSON error format. HTTP 400 means invalid fields or ineligible event, 401 means signed out, 403 is origin denial, 404 means feedback disabled or decision unavailable, 409 means a revision mismatch or conflicting vote, 429 means quota reached, and 503 means temporarily unavailable. Retry the identical payload after transient failure. Client retries and UI remounts should avoid unnecessary quota reservations. Do not attach owner IDs, cohort labels, images, URLs, free text, or arbitrary context.

A decision issued against an earlier wardrobe revision can receive historical feedback when the request quotes that exact issued revision. A newer wardrobe revision is a distinct decision. An old ID paired with a different revision is rejected. An accepted example is evidence about a historical suggestion. It creates no current wardrobe or outfit mutation.

## Ownership, scope and cache review

- The issuance path uses the authenticated active membership loader and rejects draft, retired, foreign, mismatched and catalog-only records. The 251st ordered row is a sentinel for incomplete coverage. A truncated sample blocks BUY even if the visible rows appear to support it.
- Feedback requires a signed-in user, same-origin JSON and the existing API quota. Client input does not supply a user ID or analytics cohort. A database receipt lookup is scoped by owner and cohort. A valid-looking foreign or unknown decision ID is indistinguishable from an unavailable one. Tables use RLS, and ordinary roles cannot access the tables or invoke the write RPC.
- Both `ENABLE_DAILY_FIND` and `ENABLE_DAILY_FIND_FEEDBACK` are required. The existing authorized staging Preview branch and staging database restriction remain in force. The explicit QA header denies both the new feedback route and deterministic Daily Find issuance in the pilot path. Isolated SQL uses a separate cohort. Pilot metrics must filter to `cohort = 'pilot'`.
- WI-3 recomputes from the current wardrobe rather than using retailer caches. Editing or retiring a garment changes the wardrobe revision. Context, preference and policy changes alter decision identity. The new duplicate and default gap rules are versioned as `beta-v2`. The receipt is a historical authority for feedback, separate from result caching. The legacy retailer cache behavior remains outside the Daily Find path.
- The adversarial suite caught a default purchase recommendation for a missing one-piece role despite ample suitable owned separates. The default path now offers the owned looks in that case, while an explicit one-piece request remains evaluable. It also caught repeated evidence for near-identical garments. The sampler collapses canonical copies only when title, subtype, color, material, pattern, formality, fit and style attributes match under normalization. The theoretical ID-level count remains visible in diagnostic evidence.
- Ownership and structural assertions verify deterministic rules. Stored attributes can still be inaccurate, and an outfit can satisfy those rules without matching someone's taste. Human wearability and purchase usefulness are unvalidated.

## Verification

| Check | Actual result |
| --- | --- |
| Initial checkout | Clean `feat/wi-backend` at `9dedf28`. Original WI commits `a34161c`, `fcf63e8`, `9dedf28` present. |
| Toolchain | Windows, Node 22.18.0 and npm 11.6.2 for the install. Lockfile v3. Installed Next.js 16.4.6 and Vitest 4.1.12. CI selects Node 22. The local `.nvmrc` names Node 20. |
| `npx --yes npm@11.6.2 ci` | Exit 0, 594 packages installed. No manifest or lockfile changes. |
| `npx tsc --noEmit` | Exit 0. |
| `npm run lint` | Exit 0, eight pre-existing warnings and zero errors. |
| `npm test` first parallel run | Failed on the initially reproduced dense-wardrobe false BUY and the existing 50 ms outfit-engine benchmark (71 ms measured under load). The policy false BUY was fixed without changing the outfit engine. |
| Final full Vitest | Exit 0 with the exact `npm test` command and no overlapping build. 81 files, 952 tests passed and four opt-in live tests skipped. A separate one-worker run overlapped the build and was stopped after the existing timing benchmark failed. |
| Focused evaluation and feedback | Exit 0. Seven files and 122 tests passed. |
| `npm run test:ai` | Exit 0. Fourteen stub tests passed and four opt-in live tests were skipped. |
| `npm run build` | Exit 0 with the workflow's public placeholders. Next.js 16.4.6 compiled in 101 seconds, finished TypeScript in 2.6 minutes, generated 19 pages and included the feedback route. |
| Lockfile audits | Full audit reported five findings (four moderate and one critical in `cross-spawn`). Runtime-only audit exited 0 with zero findings. This matches the workflow distinction between full reporting and the runtime gate. |

All 36 original labeled cases passed (16 BUY, 3 RESTYLE, 7 NO_BUY and 10 NEED_MORE_DATA). All 17 new adversarial tests passed. There are 15 independently labeled decisions and two invariant checks for duplicate counting and revision identity. Each labeled test also checks evidence membership, matching sample counts, and absence of a price claim on BUY.

| Adversarial case | Expected | Actual |
| --- | --- | --- |
| contradictory category and role | `NEED_MORE_DATA` | `NEED_MORE_DATA` |
| invalid formality is unknown | `NEED_MORE_DATA` | `NEED_MORE_DATA` |
| unsupported category and layer do not count as a garment role | `NEED_MORE_DATA` | `NEED_MORE_DATA` |
| near-equivalent pants serve the same purpose | `NO_BUY` | `NO_BUY` |
| similar substitute with unknown formality stays unresolved | `NEED_MORE_DATA` | `NEED_MORE_DATA` |
| known color conflict overrides seemingly good outfit structure | `NO_BUY` | `NO_BUY` |
| exact and near duplicate tops cannot unlock two distinct outfits | `NEED_MORE_DATA` | `NEED_MORE_DATA` |
| same names with different color evidence still offer distinct combinations | `BUY` | `BUY` |
| mixed garments do not make a casual shoe eligible for work | `BUY` | `BUY` |
| an explicitly zero budget rules out a purchase | `NO_BUY` | `NO_BUY` |
| an unverified price under a positive cap still needs a price check | `BUY` | `BUY` |
| accessories alone do not establish a purchase case | `NEED_MORE_DATA` | `NEED_MORE_DATA` |
| bounded sample in a dense wardrobe still produces owned options | `RESTYLE` | `RESTYLE` |
| a sentinel row after the ordered page blocks a buy | `NEED_MORE_DATA` | `NEED_MORE_DATA` |
| optional layers cannot inflate owned core combinations | `RESTYLE` | `RESTYLE` |

The existing [interaction design](../completed/outfit-interaction-ledger.md) documents the ledger conventions. The versioned candidate was created with the [Supabase migration CLI](https://supabase.com/docs/reference/cli/supabase-migration-new?example=supabase-migration-new-basic-usage).

### Local PostgreSQL

The Docker server came online during verification. A new PostgreSQL 17.6 database was restored from a schema-only local dump, with zero copied user rows, and caught up with repository migrations through WI-3 before applying the WI-5 candidate. The existing local app database was used only as a schema source. No hosted database was used.

| SQL check | Result |
| --- | --- |
| WI-5 feedback migration and rollback assertions | Passed. The SQL exercised service-only permissions, event allowlists, cross-account denial, revision mismatch, BUY-only events, example bounds, vote conflict, replay and QA separation. |
| Two concurrent sessions | Passed. The same purchase-intent event returned one UUID and left one row. |
| Wardrobe security closure | Passed with a synthetic curated fixture. |
| Stylist quota, AI ledger, provider request cap and compatibility cache | Four rollback suites passed. |

The [migration](../../../supabase/migrations/20261212153833_daily_find_feedback.sql) was generated by Supabase CLI 2.119.0. The [feedback SQL regression](../../../supabase/tests/daily_find_feedback.sql) and application route tests are checked in.

## Integration and rollback

Local code commits are `916d1d7` for adversarial evaluation and `1b09770` for feedback. The Antigravity integration contract is frozen above. UI hookup and direct shared-type adoption belong in the controlled merge with WI-4. No external Antigravity channel was identified for confirming receipt. Before enabling feedback on an approved staging Preview, review and apply the candidate through the normal release process and verify authenticated issuance and submission. The migration has only been applied to the isolated local database. No production access, deployment, remote migration or push occurred.

Disable `ENABLE_DAILY_FIND_FEEDBACK` to stop new receipt registration and feedback writes independently of the Daily Find experience.
