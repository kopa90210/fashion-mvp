import type { DailyFindDecision } from './contracts'

const base = {
  version: 1,
  decisionId: 'demo-decision',
  wardrobeRevision: 'demo-revision',
  policyVersion: 'beta-v1',
  occasion: 'work',
  budget: null,
  coverage: {
    eligibleItems: 3,
    unclassifiedItems: 0,
    completeScan: true,
    known: { classification: 3, color: 3, material: 3, fit: 3, formality: 3, season: 0 },
  },
  limitations: ['CONFIRMED_WARDROBE_ONLY', 'RULE_BASED_SAMPLE'],
  ownedEvidence: { evaluatedCount: 0, validatedCount: 0, sampleBoundReached: false, examples: [] },
} as const

/** Synthetic payloads for client integration. IDs represent confirmed garments in the example closet. */
export const dailyFindFixtures = {
  buy: {
    ...base,
    decisionId: 'demo-buy',
    decision: 'BUY',
    reason: 'INCREMENTAL_OUTFITS',
    limitations: [...base.limitations, 'PRICE_UNKNOWN'],
    specification: { kind: 'hypothetical_garment', role: 'bottom', subtype: 'trousers', color: 'navy', material: null, price: null },
    unlockEvidence: {
      kind: 'new_core_combinations', structuralOpportunities: 2, evaluatedCount: 2, validatedCount: 2,
      sampleBoundReached: false,
      examples: [{ ownedItemIds: ['top-1', 'shoes-1'] }, { ownedItemIds: ['top-2', 'shoes-1'] }],
    },
  },
  restyle: {
    ...base,
    decisionId: 'demo-restyle',
    decision: 'RESTYLE',
    reason: 'OWNED_OUTFITS_AVAILABLE',
    ownedEvidence: {
      evaluatedCount: 1, validatedCount: 1, sampleBoundReached: false,
      examples: [{ ownedItemIds: ['top-1', 'bottom-1', 'shoes-1'] }],
    },
  },
  noBuy: {
    ...base,
    decisionId: 'demo-no-buy',
    decision: 'NO_BUY',
    reason: 'BUDGET_EXCLUDES_PURCHASE',
    gapEvidence: null,
    budget: { currency: 'EGP', maximum: 0 },
  },
  needMoreData: {
    ...base,
    decisionId: 'demo-need-data',
    decision: 'NEED_MORE_DATA',
    reason: 'EMPTY_WARDROBE',
    nextInput: 'CONFIRM_GARMENTS',
    coverage: {
      eligibleItems: 0, unclassifiedItems: 0, completeScan: true,
      known: { classification: 0, color: 0, material: 0, fit: 0, formality: 0, season: 0 },
    },
  },
} as const satisfies Record<string, DailyFindDecision>
