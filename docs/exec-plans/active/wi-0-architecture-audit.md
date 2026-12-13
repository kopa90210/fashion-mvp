# WI-0 — Wardrobe intelligence architecture audit

**Baseline** `8c0345b` on `feat/wi-backend` · **Audit date** 11 December 2026 · **Status** Read-only review complete

## Problem and user value

For the 72-hour private beta, answer whether a user should look for one specific kind of garment, wear something they already own in a new way, keep their wardrobe as-is, or supply more wardrobe information. A purchase recommendation should show concrete ways the piece would earn its place. The answer must work without retailer inventory, prices, or availability.

The tracked baseline lacks the named `StyleGraph_Strategy_Product_Document.md` and `MVP_Implementation_Plan`. This audit uses the supplied repository instructions for product scope and checks implementation against the baseline. The [item intelligence plan](../completed/wardrobe-item-intelligence.md#completed-validation), [Style Edit evaluation plan](../completed/stylist-gemini-search.md#local-evaluation), [AI release gates](ai-g5-g8-release-lock.md), and [partnership demo plan](partnership-demo.md) provide context. Their recorded results are historical. The evidence below comes from source, migrations, and test inspection. Test suites and live services were outside this audit's verification.

## Existing capability matrix

| Capability | Disposition | Baseline and beta use |
| --- | --- | --- |
| Owned wardrobe, Fashion DNA and quiz signals | Reuse and improve | Read confirmed, active memberships and user-scoped DNA through the existing server loader. Add a decision-specific projection of structured attributes and expose coverage limits. [Loader](../../../src/lib/stylist/wardrobe.ts#L9-L30) |
| Item-level restyling and outfit ranking | Reuse | The item detail already offers anchored owned looks and co-occurring matches. Reuse the engine and owned-look deduplication. Preserve existing Today and item detail callers. [Item intelligence](../../../src/app/%28app%29/wardrobe/%5BitemId%5D/item-intelligence.ts#L26-L46) · [Engine](../../../src/lib/outfit/engine.ts#L238-L268) |
| Wardrobe analysis and style transformation | Reuse | Existing POST returns role counts, structural potential, short advice and optional target-style outfit with provenance. It validates membership and structure and offers deterministic fallback. Keep its response stable. [Route](../../../src/app/api/wardrobe/intelligence/route.ts#L24-L36) · [Advice](../../../src/lib/stylist/wardrobe-intelligence.ts#L8-L35) |
| Category gap ranking | Improve | Preserve role math as a cheap opportunity signal. Score usefulness with validated examples, an owned-substitute check, explicit evidence sufficiency and deterministic tie-breaking. [Gap ranking](../../../src/lib/stylist/discovery-gap.ts#L4-L14) |
| Purchase criteria | Reuse and improve | Existing role-specific subtype, color and material vocabulary is a starting point. Normalize aliases against wardrobe metadata and permit flexible attributes. [Criteria](../../../src/lib/stylist/purchase-criteria.ts#L2-L11) |
| Shopper outcome and unlock semantics | Replace for the new beta contract | Legacy shopper results support `shop/restyle/no-match/empty/clarify`. The new decision needs four explicit outcomes and separate structural and validated counts. Existing retail consumers retain their contract. [Result and fallback](../../../src/lib/stylist/recommend.ts#L7-L19) · [Metered shopper](../../../src/lib/stylist/metered-shopper.ts#L38-L44) |
| Provider orchestration, quotas and replay | Reuse | Keep the current orchestration and DB reservations. Start the new decision with zero provider calls. Reuse the existing ledger if optional AI explanation is warranted after beta. [Persisted orchestration](../../../src/lib/ai/persisted.ts#L6-L53) |
| Retailer discovery, matching, stock, verification and commerce | Defer | The legacy path can continue using these capabilities. The new decision completes independently of catalog configuration and retailer calls. [Retail branch](../../../src/app/api/stylist/route.ts#L153-L196) |

## Prioritized findings

### P0 — Distinguish structural capacity, validated examples and user acceptance

With top, bottom, one-piece and footwear counts `T, B, D, F`, the current owned structural potential is `(T×B + D)×F`. Adding one top yields `B×F`, one bottom `T×F`, one dress or jumpsuit `F`, one footwear piece `T×B + D`. One outerwear piece yields `(T×B + D)×F` **layered variants** of existing cores. The formulas count unique garment IDs per role and omit compatibility. In a closet with two tops, three bottoms, one dress and two footwear pieces, a hypothetical top has six structural opportunities. The result may still have zero approved examples. [Facts](../../../src/lib/stylist/wardrobe-intelligence.ts#L8-L11) · [Unlock formulas](../../../src/lib/stylist/recommend.ts#L56-L67)

The deterministic retail path checks a bounded set of five ranked examples, requires two distinct cores, then returns the structural count with two examples. The metered path uses zero to four model-proposed outfits, then checks IDs, structure, distinct cores and the suitability heuristic. A suggestion requires at least two accepted examples and reports their sample count as `ai_reviewed_sample`. Its `evaluatedCount` is the number returned after validation. It is neither the size of the full search space nor a record of all attempts. No count establishes real wearability, user demand or incremental value over an owned substitute. [Deterministic selection](../../../src/lib/stylist/recommend.ts#L70-L102) · [AI sample and display](../../../src/lib/stylist/metered-shopper.ts#L30-L44) · [Sample validator](../../../src/lib/stylist/shop-candidates.ts#L57-L75)

### P0 — Treat metadata coverage as evidence

Canonical ownership is the `user_wardrobe_items` membership. The server reads the authenticated user's active rows joined to confirmed items. A curated item deliberately added as an active membership counts as owned. Curated browsing inventory, style-only selections, drafts and retired memberships supply no evidence unless they meet that ownership filter. RLS separately protects membership and user uploads. Wardrobe migrations narrow editable columns and enforce scoped RPC operations. The loader separates media from model inputs and decorates current owned pieces with signed previews where available or a stored legacy URL. [Membership and RLS](../../../supabase/migrations/20260916150000_gate1_canonical_ownership.sql#L1-L52) · [Column grants](../../../supabase/migrations/20261124160656_wardrobe_column_permissions.sql#L1-L15) · [RPC ownership](../../../supabase/migrations/20261124182057_wardrobe_rpc_security_closure.sql#L1-L38) · [Loader and image hydration](../../../src/lib/stylist/wardrobe.ts#L13-L57)

The database has structured color, material, fit, pattern and formality fields, with empty JSON or nullable fields possible. The stylist query currently projects name, category/subcategory, role, style tags, fit and formality. The 250-row cap is applied before normalization and can silently hide coverage. The normalizer prefers explicit category, handles aliases and text inference, and defaults unresolved classifications to accessory. The audit has no population-level completeness measurements. WI-1 should surface truncation, invalid or ambiguous classification, and the difference between missing fields and known conflicts. Read and validate a small structured attribute set. User-confirmed ownership alone establishes neither field accuracy nor an exhaustive closet. [Schema](../../../supabase/migrations/0001_initial_schema.sql#L29-L43) · [Loader projection](../../../src/lib/stylist/wardrobe.ts#L13-L29) · [Normalization](../../../src/lib/wardrobe/normalize.ts#L26-L57)

### P0 — Establish compatibility and an owned counterfactual before recommending BUY

The engine scores the average of independent item affinities, with style, fit, formality and occasion proxies. Missing data can receive neutral weight. The structural validator checks required roles. The stylist suitability filter primarily detects loungewear combined with named formal or structured pieces. Retail redundancy relies partly on name and attribute regex matching. Those checks are useful generation and filtering primitives. They cannot assess color, silhouette, fabric compatibility or garment substitution comprehensively. The gap heuristic filters on occasion formality when present, excludes one-piece for the masculine collection, and orders by `unlocks / (1 + owned)^2` after a minimum of two structural opportunities. It does not compare against the best owned alternative. [Score and structure](../../../src/lib/outfit/engine.ts#L168-L231) · [Suitability and overlap](../../../src/lib/stylist/fashion-quality.ts#L13-L33) · [Gap heuristic](../../../src/lib/stylist/discovery-gap.ts#L5-L10)

The existing gap AI can abstain or choose an allowed role plus allowlisted criteria. Its deterministic fallback picks the highest structural role without criteria. In the route this branch depends on enabled live discovery, an empty catalog, and a positive budget. Criteria feed retailer search and appear as explanation text. There is no catalog-free typed decision. A neutral-colored garment with a common subtype is not useful by default. Rank archetypes only after a bounded same-occasion owned-substitute comparison. Abstain when missing metadata makes that comparison ambiguous. [Metered gap](../../../src/lib/stylist/metered-gap.ts#L9-L17) · [Route gating and criteria](../../../src/app/api/stylist/route.ts#L153-L196)

### P1 — Preserve metering and distinguish idempotency from result caching

The existing TypeScript metered paths use server-side Groq and Gemini adapters with configured models, bounded JSON output, cancellation and usage capture. Wardrobe analysis uses Groq then Gemini with deterministic fallback. The orchestrator has bounded timeout and secondary/retry slots. The ledger reserves attempts before provider invocation, tracks outcome, latency, token usage and configured cost, and uses DB provenance for persisted results. Per-user hourly API limits and per-user/global provider windows already exist. Across ledgered components, an advisory transaction lock caps a user/request pair at three charged provider attempts. External discovery's separate quota reservation is outside that ledger counter. QA mode blocks external calls and pilot feature authorization is environment-scoped. Preserve these boundaries, including the existing FastAPI integration for its current callers. [Adapters](../../../src/lib/ai/outfit-adapters.ts#L8-L30) · [Orchestrator](../../../src/lib/ai/orchestrator.ts#L27-L93) · [Persistence](../../../src/lib/ai/persisted.ts#L25-L53) · [Quota windows](../../../supabase/migrations/20261124143226_stylist_global_quota.sql#L13-L60) · [Request cap](../../../supabase/migrations/20261125182345_ai_request_call_cap.sql#L4-L21) · [Pilot guards](../../../src/lib/config/environment.ts#L96-L115)

| Existing mechanism | Guarantee and limit |
| --- | --- |
| AI decision ledger | User + request UUID + component key, fingerprint conflict detection, lease/token-guarded writes and revalidation on completed replay. A different request UUID can compute again. Nonclaimed states collapse to a null application result. Hourly quota runs before replay on the wardrobe route, so replay can still be throttled. [Ledger](../../../supabase/migrations/20261125081005_ai_decision_ledger.sql#L4-L59) · [Replay](../../../src/lib/ai/persisted.ts#L11-L25) · [Route](../../../src/app/api/wardrobe/intelligence/route.ts#L27-L36) |
| AI compatibility cache | Cross-request reuse of fresh accepted AI compatibility for the same user and fingerprint, within 24 hours and subject to catalog freshness. Fingerprint covers wardrobe projection, DNA/signals, candidate, catalog, intent, collection, prompt, instruction and model. Unprojected garment attributes cannot invalidate it. The cache is catalog-specific. [Fingerprint and expiry](../../../src/lib/stylist/compatibility-cache.ts#L11-L16) · [Reuse rules](../../../supabase/migrations/20261125183037_ai_compatibility_cache.sql#L3-L28) |
| Daily retailer research cache | One row per user, five-minute running lease, token-guarded completion, and TTL capped at six hours. The fingerprint covers Cairo day, projected wardrobe, DNA/signals, collection, budget, sizes, catalog and selected flags. Completed reuse bypasses fresh decision validation and only validates the top-level shape on read. The route still hydrates images and filters looks against the current owned pool. This cache serves retailer research. [Fingerprint and TTL](../../../src/lib/stylist/daily-research.ts#L17-L49) · [Claim/finish](../../../supabase/migrations/20261127042418_stylist_daily_research_cache.sql#L15-L42) · [Route](../../../src/app/api/stylist/route.ts#L61-L83) |
| Request and storage boundaries | The current analysis endpoint has a same-origin check, bounded JSON body, private no-store response, UUID requirement, authenticated user resolution and hourly quota. Ledger/cache tables enable RLS with service-only access. Preserve this boundary and repeat ownership checks against the request's snapshot. A concurrent edit can occur after loading the snapshot. The next read must rebuild evidence from current rows. [Route checks](../../../src/app/api/wardrobe/intelligence/route.ts#L7-L34) · [Ledger grants](../../../supabase/migrations/20261125081005_ai_decision_ledger.sql#L40-L43) · [Cache grants](../../../supabase/migrations/20261127042418_stylist_daily_research_cache.sql#L12-L14) |

### P1 — Test decision quality and product value explicitly

Existing tests exercise ownership and refusal of foreign IDs, role and outfit structure, deterministic fallbacks, bounded criteria, cache-key changes, expiry and quota regressions. The outfit engine tests cover ranking and structure. The composition tests cover layout. The extraction evaluation examples are labeled placeholders. The baseline has no identified gold set for catalog-free purchase decisions, archetype suitability, false BUYs, owned substitute rejection or human-rated unlocks. SQL call-cap coverage is sequential in the checked-in regression. Future concurrent verification should use a local database and separate sessions. [Wardrobe intelligence tests](../../../src/lib/stylist/wardrobe-intelligence.test.ts#L11-L20) · [Gap tests](../../../src/lib/stylist/discovery-gap.test.ts#L9-L14) · [Criteria tests](../../../src/lib/stylist/purchase-criteria.test.ts#L4-L8) · [Cache tests](../../../src/lib/stylist/compatibility-cache.test.ts#L9-L14) · [SQL call cap](../../../supabase/tests/ai_request_call_cap.sql#L1-L34) · [Extraction examples](../../../src/lib/pipeline/evaluation/golden-dataset.example.ts#L149-L158)

## Proposed architecture and data flow

1. **Request boundary** Extend the wardrobe intelligence endpoint with an explicit `action: 'daily_find'` variant and keep the current `{target}` variants intact. Accept an optional existing occasion enum. Derive the default from quiz signals. Reuse the existing origin, authentication and API quota checks. Make the new mode independently reversible through the existing pilot flag framework, with its own default-off flag.
2. **Owned evidence** Load the scoped snapshot including DNA and signals. Normalize attribute enums and aliases, tag unsupported values as unknown, and record coverage. Within the existing item budget, read one extra ordered row to detect truncation. Trim internal input to the work bound. Coverage and required roles gate the purchase decision.
3. **Deterministic decision** Use a small, hand-authored set of garment archetypes using existing role and criteria vocabularies. Shortlist by structural opportunity, generate bounded anchored outfits with the existing engine, then apply structure, ownership, compatibility and distinct-core rules. Attempt known same-role owned substitutions under the same occasion and compatibility rules. Compare outerwear against owned layering options and count it as a layer variant. Rank candidates by validated distinct evidence, confidence in observed fields and owned redundancy, with DNA alignment and a stable archetype key as tie-breakers. Document and version thresholds before calibration.
4. **Presentation** Return one typed decision with owned garment references and a single hypothetical specification when warranted. Keep the hypothetical garment out of ownership, persisted outfits and image hydration. Ground the explanation in deterministic reason codes and checked facts. BUY means an archetype is worth looking for if the user decides to shop.

| Decision | Precedence and meaning |
| --- | --- |
| `NEED_MORE_DATA` | The snapshot, target occasion or material metadata gap prevents a reliable decision. Include a concrete next input. Safe owned examples may still be offered. |
| `BUY` | Evidence is sufficient and one archetype has at least two distinct rule-validated incremental examples after an owned-substitute check. An unverified substitution comparison blocks BUY. |
| `RESTYLE` | Evidence is sufficient, no archetype clears the BUY gate, and at least one rule-validated owned outfit fits the occasion. |
| `NO_BUY` | Evidence is sufficient and the purchase check found explicit redundancy or insufficient incremental value, with no eligible new restyling example to surface. A failed read cannot establish this outcome. When a bounded sample leaves the redundancy or low-value conclusion unresolved, return NEED_MORE_DATA. |

The baseline deterministic engine can be reused for bounded generation while a decision-local validator handles pairwise compatibility. Changing the engine's global scoring would affect Today, calibration and swaps, and would widen the beta regression surface. Structured rules make these decisions cheaper to run and easier to inspect. They will abstain more often when attribute coverage is low. A catalog or model-led alternative would introduce eligibility, cost and reproducibility dependencies before validating the product hypothesis.

The new path is a bounded, read-only computation with no persisted side effects. Repeat requests against an unchanged snapshot and policy version should produce the same decision. Same-key requests after a wardrobe edit recompute from the current snapshot, so this path has no durable replay promise. Keep the endpoint's UUID and quota semantics explicit in tests. WI-3 should measure latency before considering cross-request caching. If required later, reuse the existing cache infrastructure after contract review. Include every consumed normalized field, DNA/signals, occasion and rule/contract version in any fingerprint, and revalidate current IDs on reuse.

## Proposed API contract

This is a design sketch for WI-1. Both the server serializer and future client should consume the same versioned contract. `Gap`, `PurchaseCriteria` and the occasion type below refer to their existing domain definitions.

```ts
type OwnedOutfitExample = {
  ownedItemIds: readonly string[]
}

type UnlockEvidence = {
  kind: 'new_core_combinations' | 'layered_variants'
  structuralOpportunities: number
  validatedSampleCount: number
  evaluatedSampleCount: number
  sampleBoundReached: boolean
  examples: readonly OwnedOutfitExample[]
}

type DailyFindBase = {
  version: 1
  policyVersion: string
  occasion: 'work' | 'going-out' | 'everyday'
  coverage: {
    eligibleItemCount: number
    missingAttributes: readonly (
      'classification' | 'color' | 'fit' | 'formality' | 'material'
    )[]
    truncated: boolean
  }
}

type DailyFindDecision = DailyFindBase & (
  | {
      decision: 'BUY'
      reason: 'INCREMENTAL_OUTFITS'
      specification: { role: Gap; criteria: PurchaseCriteria }
      evidence: UnlockEvidence
    }
  | {
      decision: 'RESTYLE'
      reason: 'OWNED_OUTFIT_AVAILABLE'
      outfits: readonly [OwnedOutfitExample, ...OwnedOutfitExample[]]
    }
  | {
      decision: 'NO_BUY'
      reason: 'OWNED_SUBSTITUTES' | 'LOW_INCREMENTAL_VALUE'
    }
  | {
      decision: 'NEED_MORE_DATA'
      reason: 'INSUFFICIENT_COVERAGE' | 'METADATA_INCOMPLETE' | 'POOL_TRUNCATED'
      nextInput: 'CONFIRM_MORE_GARMENTS' | 'COMPLETE_GARMENT_DETAILS' | 'NARROW_OCCASION'
      ownedExamples?: readonly OwnedOutfitExample[]
    }
)
```

BUY examples list the owned portion. Add the single specification as the anchor to validate their complete structure. Require an allowlisted role-specific subtype, allow flexible color and material where evidence permits, and omit retailer fields. Counts must be nonnegative safe integers. `validatedSampleCount` equals the number of returned examples and lies between two and both `evaluatedSampleCount` and `structuralOpportunities`. Count unique eligible combinations actually considered in the evaluated sample. Canonicalize before counting and reject repeats, foreign IDs, and optional-layer-only variation. For a layered variant, the core must be distinct and the same core must lack an equivalent owned layer for that occasion. `sampleBoundReached` identifies an incomplete sample of the stated opportunity set. A validated sample is a set of rule-passing examples under the recorded policy version. Human-rated wearability is a separate measure.

Return domain decisions as HTTP 200. Keep authorization, malformed input, throttling and infrastructure failures as HTTP errors. A database failure should produce the existing unavailable response. A valid empty wardrobe should produce NEED_MORE_DATA. Use private, no-store responses and avoid accepting browser-supplied outfit IDs or user IDs.

## File ownership

| Owner | Paths and responsibility |
| --- | --- |
| Backend | `src/app/api/wardrobe/intelligence/route.ts` and route tests for request dispatch, guards and serialization. `src/lib/stylist/wardrobe.ts` for scoped projection, or a decision-specific projection beside it if widening the legacy loader would change its cache keys. Proposed `src/lib/stylist/daily-find.ts` and colocated tests for pure evidence and decision rules. |
| Shared contract, backend-maintained | Proposed `src/lib/stylist/daily-find-contract.ts` for types and runtime validation with type-only domain imports. Frontend reviews consumer names and empty/error cases before adoption. |
| Existing infrastructure owners | `src/lib/outfit/`, `src/lib/ai/`, `src/lib/config/` and `supabase/` retain current ownership. The backend uses engine and security primitives and adds only pilot flag registration as needed. No DB changes are proposed for WI-1 through WI-3. |
| Frontend | Future client request and rendering in `src/app/(app)/search/StylistSearch.tsx` or a sibling component. The wardrobe item detail remains a separate consumer. Own four-state presentation and messaging about sample counts, confirmed ownership and the purchase spec. Consume the shared contract without replicating ranking or reading service credentials. WI-0 makes no component edits. |

## Smallest implementation sequence and acceptance gates

| Gate | Scope | Testable acceptance |
| --- | --- | --- |
| **WI-1 — Owned evidence and contract** | Implement the shared contract, scoped metadata projection and pure coverage, structural and owned-look functions. Keep the work local to backend modules with fixtures. | Confirmed active user uploads and explicitly owned curated items are eligible. Foreign, retired, draft, style-only and catalog-only records are excluded. Aliases normalize consistently and an unknown role stays unknown in decision evidence. Field gaps and the 250-row boundary are visible. Empty or ambiguous input yields NEED_MORE_DATA. Counts match hand-enumerated separates, one-piece and outerwear cases. Existing wardrobe, Today, outfit and stylist tests retain their behavior. |
| **WI-2 — Purchase spec and four decisions** | Add the bounded archetype evaluator, owned counterfactual and deterministic reason mapping. Use canned reason codes and existing vocabularies. | Synthetic gold cases cover all four outcomes. A structural count of six with only one validated distinct example cannot BUY. A compatible already-owned equivalent blocks BUY. A sound BUY has at least two distinct incremental examples, each with exactly one spec anchor and only current owned IDs otherwise. Fixtures cover known color conflicts and unsupported pattern evidence, formality extremes, outerwear, unknown attributes, duplicate IDs, and the case where a high-scoring but incompatible outfit would otherwise win. Reordering the same snapshot yields the same decision. An exhaustive small-pool oracle verifies structural formulas and the claimed validated sample. |
| **WI-3 — Integrate and qualify** | Add the flagged request variant, exercise the full authenticated route locally, and freeze the decision policy after offline evaluation. | The path makes zero Groq, Gemini, discovery or retailer calls with catalogs configured, empty or absent. Feature off, unauthenticated, cross-origin, malformed, oversize, throttled and read-failed requests return expected HTTP outcomes. Two users cannot see each other's garments. Concurrent duplicate requests have no persisted or provider side effects. Edit, removal and DNA/occasion change affect the next decision. Existing `{target}`, Ask and Daily shopper response contracts are stable. Run typecheck, lint, focused and full Vitest, and local SQL ownership/quota regressions before calling the release candidate verified. |

## Evaluation and validation metrics

- Freeze a versioned fixture set before tuning. Include sparse closets, malformed/unknown metadata, separable and one-piece wardrobes, duplicate garments, equivalent owned substitutes, incompatible occasions, layer-only variation, ownership negatives, and large bounded pools. Annotate expected decision, acceptable archetypes, examples, material unknowns and why a purchase would add value. Separate authored fixtures from any consented beta wardrobe snapshots.
- Proposed beta gate is zero foreign or retired IDs, zero hypothetical garments written as owned, zero retailer/provider calls on the new route, and zero BUYs in the fixture subset labeled redundant or insufficient. Have two reviewers independently assess whether displayed BUY examples are wearable for the stated occasion and incremental over owned options. Record disagreement and the numerator and denominator. The two-example threshold is an initial hypothesis. Measure the false-BUY rate, confirmed example usefulness and abstention by coverage.
- Measure the full request latency on bounded small and maximum-size snapshots. Record outcome, policy version, duration, coverage, number evaluated/validated and decision reason using existing observability. Keep logs free of garment names, signed URLs and free-form user content. Provider spend for the new path should remain zero.
- During the 72-hour beta, collect whether users tried an owned outfit, found the purchase spec useful, deferred an unnecessary purchase, or understood what wardrobe data to add. Report counts and completion denominators alongside rates. Save intent and perceived usefulness separately from actual purchases. No live baseline or beta quality claim is made by this source audit.

## Rollback

Disable the new pilot action while retaining current wardrobe analysis, style transformation and stylist behavior. The route extension, pure evaluator and shared contract can be reverted together. The planned stateless computation requires no data backfill or persistence rollback.
