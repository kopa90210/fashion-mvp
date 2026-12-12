# WI-4 Editorial Daily Finds

**Branch** `feat/wi-design` · **Baseline** `8c0345b` · **Backend boundary** `feat/wi-backend` at `9dedf28`

## Product decision

Search now opens on a wardrobe brief. A verdict, a bounded sample of outfits and an optional garment specification are enough to communicate the next decision. Ask Stylist is no longer mounted on Search. Its existing component and API remain reusable.

The page follows the existing Quiet Editorial Luxury direction with a serif masthead, restrained olive and stone surfaces, a paper decision card, and actual wardrobe previews. The hypothetical specification uses a separate typographic card. Owned-only examples use OutfitCanvas and its FlatLay. Mixed examples use GarmentImage for owned pieces and a labeled specification entry for the hypothetical piece. Missing imagery gets the existing garment fallback. Long names wrap and keep their own text direction.

## Contract, security and integration

The adapter reads the frozen version-1 HTTP response directly and projects presentation fields. It submits one authenticated same-origin JSON POST to `/api/wardrobe/intelligence` with `action: 'daily_find'`, a UUID `Idempotency-Key` and applicable optional occasion and whole EGP budget. The decoder checks a known verdict, evidence counts, distinct ID sets, and the hypothetical specification. It treats a 404 as disabled and separates authentication, quota, invalid request, and retryable transport failures from wardrobe decisions.

The collapsed preference drawer starts with the saved budget when available. Session changes to occasion and cap affect the next request. It makes no persistence or retailer calls. A positive cap remains a constraint on an eventual purchase, whose price and availability are unknown. The UI displays validated sample counts and omits theoretical combination counts.

The design branch does not contain the backend flag registration, endpoint variant, or shared type files. Direct shared type imports are deferred to the controlled integration merge. The adapter and four views were verified using the exact fixture export read from backend commit `9dedf28`. To integrate, merge the backend implementation and the existing shared design primitives into the release candidate, replace the temporary checks in Search and its preview action with the registered `pilotFeatureEnabled('ENABLE_DAILY_FIND')` and review the response projection against the shared v1 type. Verify an authenticated staging request with the approved preview guard before enabling the flag for beta.

Only the IDs in the returned examples are resolved. The preview action uses the same staging guard and the authenticated user's active, confirmed membership query. It signs private media after that read and drops third-party image URLs. No feedback collection is presented as saved. `DecisionFeedbackActions` links to wardrobe and permits another decision. WI-5 owns feedback persistence.

## Browser and regression evidence

| Check | Observed result |
| --- | --- |
| Edge decision matrix | 64 passed. Four decisions at 375, 390, 768 and 1280 CSS pixels, in English LTR and Arabic RTL, with light and dark appearances. |
| Evidence rendering | Two BUY examples and one RESTYLE example rendered from the fixtures. No horizontal page overflow. Garment images used `object-fit: contain`. A long name and missing photo rendered in BUY. |
| TypeScript | Passed using the installed, pinned project dependency tree. |
| Search lint | Zero errors. One existing warning in the unmodified legacy `StylistSearch.tsx`. |
| Existing Vitest regression | 75 files passed with 832 tests passed and four live-provider tests skipped. Includes Today, Wardrobe and Onboarding. |
| WI-4 focused Vitest | Two files and 11 tests passed. Request options, status mapping, malformed evidence, preview guards and image scope were exercised. |

Edge also passed the initial empty state, loading, HTTP 400/401/403/404/429/503 behavior, successful retry, native keyboard disclosure, visible keyboard focus and the English/Arabic switch. Seven same-origin decision requests were observed with distinct UUIDs and zero retailer or AI provider requests.

The Edge checks ran the real Search components and shared primitives in a temporary loopback Next.js fixture route. The browser supplied the exact backend decision fixtures through a same-origin intercepted request. Garment images came from the repository's normalized sample assets assigned to a synthetic wardrobe. One photo was intentionally missing. Font downloads used local fallback fonts in the test runner. This covers the frontend request and rendering contract. Authenticated hosted integration, final web-font rendering, and real beta behavior remain unverified.

### Browser screenshots

- [BUY, desktop light](wi-4-screenshots/buy-1280-en-light.png)
- [BUY, Arabic mobile light](wi-4-screenshots/buy-390-ar-light.png)
- [RESTYLE, tablet dark](wi-4-screenshots/restyle-768-en-dark.png)
- [NO_BUY, Arabic mobile dark](wi-4-screenshots/no-buy-390-ar-dark.png)
- [NEED_MORE_DATA, mobile light](wi-4-screenshots/need-more-data-375-en-light.png)

## Changed-file inventory

| Files | Responsibility |
| --- | --- |
| `src/app/(app)/search/page.tsx` | Mount Daily Finds and load guarded preference defaults. |
| `src/app/(app)/search/{EditorialDailyFinds,DailyFindDecisionView}.tsx` | Interaction state, decision display, purchase brief and outfit evidence. |
| `src/app/(app)/search/{daily-find-copy.ts,editorial.module.css}` | English and Arabic copy, theme, layout and focus treatment. |
| `src/app/(app)/search/daily-find-client{,.test}.ts` | Same-origin adapter and wire projection tests. |
| `src/app/(app)/search/daily-find-garments{,.test}.ts` | Bounded owned preview lookup and guard tests. |
| `docs/exec-plans/active/wi-4-editorial-daily-finds.md`, `docs/exec-plans/active/wi-4-screenshots/` | Handoff and actual browser images. |

## Rollback

Disable the existing Daily Find pilot flag to stop the new request. Revert the local WI-4 commit to restore the former Search entry point. No feedback records, provider changes, migration, deployment or remote writes are part of WI-4.
