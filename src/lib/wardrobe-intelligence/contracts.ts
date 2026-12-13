import type { Gap, Occasion } from '@/src/lib/stylist/intent'

export const DAILY_FIND_VERSION = 1

export type EvidenceField = 'classification' | 'color' | 'material' | 'fit' | 'formality' | 'season'
export type EvidenceCoverage = {
  eligibleItems: number
  unclassifiedItems: number
  completeScan: boolean
  known: Readonly<Record<EvidenceField, number>>
}

export type DecisionLimitation =
  | 'CONFIRMED_WARDROBE_ONLY'
  | 'RULE_BASED_SAMPLE'
  | 'SAMPLE_BOUND_REACHED'
  | 'INCOMPLETE_WARDROBE_SCAN'
  | 'METADATA_GAPS'
  | 'PRICE_UNKNOWN'
  | 'BUDGET_REQUIRES_PRICE_CHECK'

export type OwnedOutfitExample = {
  ownedItemIds: readonly string[]
}

export type OutfitEvidence = {
  evaluatedCount: number
  validatedCount: number
  sampleBoundReached: boolean
  examples: readonly OwnedOutfitExample[]
}

export type UnlockEvidence = OutfitEvidence & {
  kind: 'new_core_combinations' | 'layered_variants'
  structuralOpportunities: number
}

export type GarmentSpecification = {
  kind: 'hypothetical_garment'
  role: Gap
  subtype: string
  color: string | null
  material: string | null
  price: null
}

export type DeclinedGapEvidence = {
  role: Gap
  testedArchetypes: number
  structuralOpportunities: number
  evaluatedCount: number
  incrementalCount: number
  ownedSubstitutionCount: number
}

type DailyFindBase = {
  version: typeof DAILY_FIND_VERSION
  decisionId: string
  wardrobeRevision: string
  policyVersion: string
  occasion: Occasion
  budget: { currency: 'EGP'; maximum: number } | null
  coverage: EvidenceCoverage
  limitations: readonly DecisionLimitation[]
  ownedEvidence: OutfitEvidence
}

export type DailyFindDecision = DailyFindBase & (
  | {
      decision: 'BUY'
      reason: 'INCREMENTAL_OUTFITS'
      specification: GarmentSpecification
      unlockEvidence: UnlockEvidence
    }
  | {
      decision: 'RESTYLE'
      reason: 'OWNED_OUTFITS_AVAILABLE'
    }
  | {
      decision: 'NO_BUY'
      reason: 'OWNED_SUBSTITUTE' | 'LOW_INCREMENTAL_VALUE' | 'BUDGET_EXCLUDES_PURCHASE'
      gapEvidence: DeclinedGapEvidence | null
    }
  | {
      decision: 'NEED_MORE_DATA'
      reason: 'EMPTY_WARDROBE' | 'INCOMPLETE_SCAN' | 'INSUFFICIENT_METADATA' | 'INSUFFICIENT_OUTFIT_EVIDENCE'
      nextInput: 'CONFIRM_GARMENTS' | 'COMPLETE_GARMENT_DETAILS' | 'REVIEW_LARGE_WARDROBE' | 'TRY_ANOTHER_OCCASION'
    }
)
