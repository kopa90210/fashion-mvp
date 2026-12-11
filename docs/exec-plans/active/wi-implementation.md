# Wardrobe Intelligence private beta implementation

**Baseline** `8c0345b` · **Branch** `feat/wi-backend` · **Scope** WI-1 through WI-3

## Problem and user value

Help users decide whether to restyle, look for one garment, hold off, or complete their wardrobe data. A hypothetical specification earns its place through examples grounded in confirmed owned garments. This beta path works without retailer inventory or live provider calls.

## Architecture and boundaries

The authenticated wardrobe intelligence route uses the existing staging preview guard, same-origin check, 1 KiB JSON limit, UUID requirement and hourly quota. It reads confirmed wardrobe rows through active user-scoped memberships and reads the user's Fashion DNA and quiz signals. The legacy stylist and the new decision reuse the scoped query without sharing projections. The broader metadata projection therefore leaves the legacy cache keys and payloads stable.

WI-1 normalizes structured color and material, fit weights, formality, recognized patterns, season weights and category/role. Internal provenance distinguishes stored, normalized and unknown values. The schema does not provide reliable per-item occasion tags or field-level authorship for these inputs. Quiz occasion is available and garment formality is a proxy. Current field coverage is reported from the selected rows. A 251st row marks the ordered 250-item snapshot incomplete and blocks BUY. Confirmed active curated memberships are owned evidence. Catalog-only, draft, retired and foreign records are excluded.

WI-2 uses the existing outfit engine for ranked canonical combinations and the existing fashion suitability filter. It adds known occasion, formality, color and pattern constraints in the decision layer. It checks whether a same-role owned item with similar formality keeps the same outfit compatible. A missing field that prevents this comparison is unresolved. Each owned or archetype sample is capped at eight combinations under the default policy. Optional accessories do not change counts. Outerwear uses distinct core outfits and reports layered variants. Candidates are ten authored archetypes. In the default context the evaluator considers unfilled core roles. An explicit role allows testing an already-owned category, including outerwear, for redundancy. Base ranking rewards incremental rule-validated examples, penalizes owned substitutions and uses DNA or quiz style affinity as a tie-break signal. Thresholds and weights in `DEFAULT_EVALUATION_POLICY` are configurable server-side hypotheses.

WI-3 turns that evidence into a pure decision, then exposes it in a new action. Legacy `{target}` analysis, style transformation and retailer shopper routes retain their existing behavior. No database migration or cache infrastructure change is required. Deterministic evaluation is cheap and read-only, so a new response is recomputed from the current snapshot under the existing request quota. The retailer research cache carries retailer-specific state and expiry and would couple the new action to that path. The wardrobe revision covers normalized owned data. The decision ID additionally covers DNA, quiz signals, occasion, role, explicit cap and policy parameters. A repeat against the same effective inputs is stable. Edits, removals or preference/policy changes take effect on the next read. This is stable recomputation within the observed snapshot, with no persistent replay or cross-request cache. Concurrent requests can consume separate hourly quota reservations.

## Frontend integration

- Use the frozen [v1 contract](../../../src/lib/wardrobe-intelligence/contracts.ts) and [four synthetic fixtures](../../../src/lib/wardrobe-intelligence/fixtures.ts). `dailyFindFixtures` is a typed fixture export.
- Send `POST /api/wardrobe/intelligence` with `Content-Type: application/json` and an `Idempotency-Key` UUID. Example body `{"action":"daily_find","occasion":"work","desiredRole":"bottom","maximumBudgetEgp":1500}`. The optional inputs are an existing occasion enum, one purchase role, and a whole EGP cap from 0 to 100,000. Pass any explicit cap applicable to the request. The adapter does not import budget defaults from the legacy retailer flow. Unknown keys, including supplied user IDs, are rejected.
- The action is off unless `ENABLE_DAILY_FIND=true` in the existing authorized staging preview. The authorized pilot branch/environment policy is unchanged. HTTP 200 contains any of the four decision variants. Handle 400 invalid input, 401 signed out, 403 origin denied, 404 flag or environment denied, 429 hourly limit and 503 unavailable separately from the decision states. Responses use `private, no-store`.
- Common fields are `version`, `decisionId`, `wardrobeRevision`, `policyVersion`, `occasion`, nullable `budget`, `coverage`, `limitations` and `ownedEvidence`. Coverage reports eligible rows, unclassified items, scan completeness and per-field known counts. Owned evidence reports evaluated and validated sample sizes, the bound indicator and owned ID examples.
- **BUY** pairs `specification` with `unlockEvidence`. Display the specification as a hypothetical garment, paired with owned portions of the validated examples. A positive cap makes this conditional on finding an actual item at or below that cap. Keep `price: null` and show the budget-check limitation. On a usable snapshot a zero cap gives NO_BUY. Do not treat the specification as a SKU or an owned garment.
- **RESTYLE** carries owned-only examples. Resolve the IDs using the existing authenticated wardrobe state.
- **NO_BUY** carries a reason and, except for the zero-budget decision, includes `gapEvidence` with role, number of tested archetypes and one representative archetype's structural, sampled, incremental and owned-substitution counts. Other status evidence remains in `ownedEvidence`.
- **NEED_MORE_DATA** carries `reason` and `nextInput`. Show the targeted prompt for insufficient metadata, incomplete scan or missing garments. An unavailable database read is HTTP 503.
- `structuralOpportunities` is theoretical. `evaluatedCount` is the distinct sample considered, and `validatedCount` is the number of rule-validated examples displayed. BUY requires at least two incremental examples after substitution checks. Human aesthetic validation, user acceptance, verified price and retailer availability are outside this evidence.

## Evaluation evidence

| Check | Result |
| --- | --- |
| Baseline TypeScript | Passed, no diagnostics |
| Baseline lint | Passed with eight existing warnings |
| Baseline targeted regression | 32 files, 347 tests passed |
| Latest focused WI and route tests | Six files, 81 tests passed |
| Full TypeScript | Passed, no diagnostics |
| Full lint | Passed with the same eight existing warnings. Changed code lint passed without warnings. |
| Full Vitest, one worker | 79 files, 908 tests passed, four opt-in live-provider tests skipped |
| Local SQL | Skipped because the Docker Linux engine was unavailable and `psql` was absent |

Local checks used the existing dependencies, including Vitest 4.1.11 and Next.js 16.3.5. The repository declares Vitest 4.1.12 and Next.js 16.4.6. The pinned-version build and test run remain unverified. No dependency or lockfile was changed.

All 36 authored examples matched the expected decision and passed evidence assertions (16 BUY, 3 RESTYLE, 7 NO_BUY, 10 NEED_MORE_DATA).

The [authored dataset](../../../src/lib/wardrobe-intelligence/evaluation-cases.ts) and [decision regression](../../../src/lib/wardrobe-intelligence/decision.test.ts) exercise the four states and check repeated-request stability, counts, distinct examples, valid roles and owned-ID membership. The route tests additionally exercise legacy responses, flag isolation, cross-user requests, fresh decisions after wardrobe changes, and the absence of external retailer or provider requests for the new action.

| Case | Expected | Actual | Evidence assertions |
| --- | --- | --- | --- |
| empty wardrobe | `NEED_MORE_DATA` | `NEED_MORE_DATA` | Pass |
| partial wardrobe with tops only | `NEED_MORE_DATA` | `NEED_MORE_DATA` | Pass |
| partial wardrobe with shoes only | `NEED_MORE_DATA` | `NEED_MORE_DATA` | Pass |
| missing color on all usable top options | `NEED_MORE_DATA` | `NEED_MORE_DATA` | Pass |
| missing footwear formality | `NEED_MORE_DATA` | `NEED_MORE_DATA` | Pass |
| uncertain metadata alongside valid owned looks | `RESTYLE` | `RESTYLE` | Pass |
| balanced wardrobe | `RESTYLE` | `RESTYLE` | Pass |
| clear bottom gap | `BUY` | `BUY` | Pass |
| clear footwear gap | `BUY` | `BUY` | Pass |
| redundant bottom purchase | `NO_BUY` | `NO_BUY` | Pass |
| existing same-purpose outerwear substitute | `NO_BUY` | `NO_BUY` | Pass |
| outerwear creates distinct layering variants | `BUY` | `BUY` | Pass |
| invalid color combination | `NO_BUY` | `NO_BUY` | Pass |
| one available combination is below the purchase threshold | `NO_BUY` | `NO_BUY` | Pass |
| duplicate tops leave one combination | `NO_BUY` | `NO_BUY` | Pass |
| duplicates cannot inflate a two-look gap | `BUY` | `BUY` | Pass |
| budget explicitly excludes purchase | `NO_BUY` | `NO_BUY` | Pass |
| positive cap requires verifying unknown price | `BUY` | `BUY` | Pass |
| price remains unknown with no explicit cap | `BUY` | `BUY` | Pass |
| classic preferences break an equal evidence tie | `BUY` | `BUY` | Pass |
| relaxed preferences break an equal evidence tie | `BUY` | `BUY` | Pass |
| oversize wardrobe has unresolved coverage | `NEED_MORE_DATA` | `NEED_MORE_DATA` | Pass |
| exact scan limit is complete | `NEED_MORE_DATA` | `NEED_MORE_DATA` | Pass |
| repeat decision over identical wardrobe | `BUY` | `BUY` | Pass |
| catalog absent with a usable gap | `BUY` | `BUY` | Pass |
| no provider configured with a usable gap | `BUY` | `BUY` | Pass |
| catalog-only row cannot fill a wardrobe gap | `BUY` | `BUY` | Pass |
| foreign membership cannot fill a wardrobe gap | `BUY` | `BUY` | Pass |
| retired membership cannot fill a wardrobe gap | `BUY` | `BUY` | Pass |
| unknown classification may conceal substitutes | `NEED_MORE_DATA` | `NEED_MORE_DATA` | Pass |
| one piece and footwear can restyle | `RESTYLE` | `RESTYLE` | Pass |
| two one pieces have a footwear gap | `BUY` | `BUY` | Pass |
| work occasion uses formal confirmed garments | `BUY` | `BUY` | Pass |
| everyday occasion excludes the same formal garments | `NEED_MORE_DATA` | `NEED_MORE_DATA` | Pass |
| unknown substitute color prevents unsupported purchase | `NEED_MORE_DATA` | `NEED_MORE_DATA` | Pass |
| loungewear and formal shoes fail the existing suitability rule | `NO_BUY` | `NO_BUY` | Pass |

## Changed-file inventory and gate history

| Area | Files |
| --- | --- |
| WI-1 shared wardrobe data and contract | `src/lib/stylist/wardrobe.ts`, `src/lib/stylist/wardrobe.test.ts`, `src/lib/wardrobe-intelligence/{contracts,evidence,evidence.test,fixtures}.ts` |
| WI-2 compatibility and evaluation support | `src/lib/wardrobe-intelligence/{compatibility,compatibility.test,test-wardrobe}.ts` |
| WI-3 decision, evaluation and adapter | `src/lib/wardrobe-intelligence/{decision,decision.test,evaluation-cases}.ts`, `src/app/api/wardrobe/intelligence/{route,daily-find.test}.ts`, `src/lib/config/environment.ts` |
| Plans | `docs/exec-plans/active/{wi-0-architecture-audit,wi-implementation}.md` |

- WI-1 `a34161c` established the wardrobe evidence and contract.
- WI-2 `fcf63e8` added bounded compatibility and substitution checks.
- WI-3 is the local commit containing this report and the adapter. Run `git log -3 --oneline` for the gate identifiers.

## Rollback and validation still needed

Disable the Daily Find flag to remove the adapter independently. There is no decision data to backfill or roll back. Local SQL ownership and quota regressions require a running local Postgres/Supabase instance. Docker Desktop's Linux engine was unavailable in the session and `psql` was absent from PATH. Ownership, quota and staging checks were exercised with local application mocks. Beta readiness still requires two reviewers to grade example wearability and incremental value and a 72-hour consented user trial to measure usage, purchase-spec usefulness and unnecessary purchase deferral. No production access, remote migrations, deployment or Git push occurred.
