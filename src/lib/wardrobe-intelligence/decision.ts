import type { Gap, Occasion } from '@/src/lib/stylist/intent'
import { DEFAULT_EVALUATION_POLICY, evaluateWardrobe, type EvaluationPolicy } from './compatibility'
import { DAILY_FIND_VERSION, type DailyFindDecision, type DecisionLimitation, type DeclinedGapEvidence } from './contracts'
import { evidenceDigest, type WardrobeEvidence } from './evidence'

export type DailyFindInput = {
  occasion?: Occasion
  desiredRole?: Gap
  maximumBudgetEgp?: number
}

export function decideDailyFind(
  evidence: WardrobeEvidence,
  input: DailyFindInput = {},
  policy: Readonly<EvaluationPolicy> = DEFAULT_EVALUATION_POLICY,
): DailyFindDecision {
  const occasion = input.occasion ?? (
    evidence.signals?.primaryOccasion === 'work-university' ? 'work'
      : evidence.signals?.primaryOccasion === 'going-out' ? 'going-out' : 'everyday'
  )
  const budget = input.maximumBudgetEgp === undefined ? null : { currency: 'EGP' as const, maximum: input.maximumBudgetEgp }
  if (budget && (!Number.isInteger(budget.maximum) || budget.maximum < 0 || budget.maximum > 100_000)) {
    throw new RangeError('Invalid daily find budget')
  }
  const { owned, ownedUnknown, gaps } = evaluateWardrobe(evidence, { occasion, desiredRole: input.desiredRole }, policy)
  const { coverage } = evidence
  const limitations: DecisionLimitation[] = ['CONFIRMED_WARDROBE_ONLY', 'RULE_BASED_SAMPLE']
  if (!coverage.completeScan) limitations.push('INCOMPLETE_WARDROBE_SCAN')
  if (coverage.unclassifiedItems || coverage.known.color < coverage.eligibleItems || coverage.known.formality < coverage.eligibleItems) {
    limitations.push('METADATA_GAPS')
  }
  if (owned.sampleBoundReached || gaps.some(gap => gap.unlock.sampleBoundReached)) limitations.push('SAMPLE_BOUND_REACHED')
  const base: Omit<DailyFindDecision, 'decision' | 'reason'> = {
    version: DAILY_FIND_VERSION,
    decisionId: evidenceDigest([DAILY_FIND_VERSION, evidence.revision, evidence.dna, evidence.signals, occasion, input.desiredRole ?? null, budget,
      policy.version, policy.sampleSize, policy.minNewExamples, policy.redundancyWeight, policy.styleWeight]),
    wardrobeRevision: evidence.revision,
    policyVersion: policy.version,
    occasion, budget, coverage, limitations, ownedEvidence: owned,
  }
  if (!coverage.completeScan) {
    return { ...base, decision: 'NEED_MORE_DATA', reason: 'INCOMPLETE_SCAN', nextInput: 'REVIEW_LARGE_WARDROBE' }
  }
  if (!coverage.eligibleItems) {
    return { ...base, decision: 'NEED_MORE_DATA', reason: 'EMPTY_WARDROBE', nextInput: 'CONFIRM_GARMENTS' }
  }
  if (budget?.maximum === 0) {
    return { ...base, decision: 'NO_BUY', reason: 'BUDGET_EXCLUDES_PURCHASE', gapEvidence: null }
  }

  const minimum = Math.max(2, policy.minNewExamples)
  const best = gaps.find(gap => gap.unlock.validatedCount >= minimum)
  if (best && !coverage.unclassifiedItems) {
    return {
      ...base,
      decision: 'BUY',
      reason: 'INCREMENTAL_OUTFITS',
      specification: best.candidate.spec,
      unlockEvidence: best.unlock,
      limitations: [...limitations, 'PRICE_UNKNOWN', ...(budget ? ['BUDGET_REQUIRES_PRICE_CHECK' as const] : [])],
    }
  }

  const assessed = gaps.filter(gap => gap.unlock.evaluatedCount > 0)
  const fullyAssessed = gaps.every(gap => !gap.unlock.sampleBoundReached && !gap.unknown)
  const representative = assessed[0]
  const gapEvidence: DeclinedGapEvidence | null = representative ? {
    role: representative.candidate.spec.role,
    testedArchetypes: assessed.length,
    structuralOpportunities: representative.unlock.structuralOpportunities,
    evaluatedCount: representative.unlock.evaluatedCount,
    incrementalCount: representative.unlock.validatedCount,
    ownedSubstitutionCount: representative.redundant,
  } : null
  if (input.desiredRole && gapEvidence && !coverage.unclassifiedItems && fullyAssessed
      && assessed.every(gap => gap.redundant === gap.unlock.evaluatedCount)) {
    return { ...base, decision: 'NO_BUY', reason: 'OWNED_SUBSTITUTE', gapEvidence }
  }
  if (owned.validatedCount) {
    return { ...base, decision: 'RESTYLE', reason: 'OWNED_OUTFITS_AVAILABLE' }
  }
  if (coverage.unclassifiedItems || ownedUnknown || gaps.some(gap => gap.unknown)) {
    return { ...base, decision: 'NEED_MORE_DATA', reason: 'INSUFFICIENT_METADATA', nextInput: 'COMPLETE_GARMENT_DETAILS' }
  }
  if (coverage.known.classification >= 2 && gapEvidence && !owned.sampleBoundReached && fullyAssessed) {
    return { ...base, decision: 'NO_BUY', reason: 'LOW_INCREMENTAL_VALUE', gapEvidence }
  }
  return {
    ...base,
    decision: 'NEED_MORE_DATA',
    reason: 'INSUFFICIENT_OUTFIT_EVIDENCE',
    nextInput: owned.evaluatedCount ? 'TRY_ANOTHER_OCCASION' : 'CONFIRM_GARMENTS',
  }
}
