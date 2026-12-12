import { describe, expect, it } from 'vitest'
import { bottoms, evidence, garment, shoes, tops } from './test-wardrobe'
import { decideDailyFind, type DailyFindInput } from './decision'
import { evaluateWardrobe, DEFAULT_EVALUATION_POLICY } from './compatibility'
import type { DailyFindDecision } from './contracts'

const gap = [...tops, ...shoes]
const balanced = [...tops, ...bottoms, ...shoes]
const cloneDetails = { subcategory: 'shirt', material: { primary: 'cotton' }, pattern: 'solid' }
const clones = [
  garment('Work Shirt', 'top', 'white', cloneDetails),
  garment('work-shirt', 'top', 'white', cloneDetails),
  ...shoes,
]
const dense = Array.from({ length: 18 }, (_, i) => [
  garment(`top-${i}`, 'top'), garment(`bottom-${i}`, 'bottom'), garment(`shoe-${i}`, 'footwear'),
]).flat()

const cases: { name: string; rows: readonly unknown[]; expected: DailyFindDecision['decision']; input?: DailyFindInput }[] = [
  { name: 'contradictory category and role', rows: [...gap, garment('conflict', 'top', 'white', { layer_role: 'footwear' })], expected: 'NEED_MORE_DATA' },
  { name: 'invalid formality is unknown', rows: [...tops, garment('bad-formality', 'footwear', 'black', { formality_score: 4 })], expected: 'NEED_MORE_DATA' },
  { name: 'unsupported category and layer do not count as a garment role', rows: [...gap, garment('scarf wrap', 'accessory', 'navy', { category: 'costume_wrap', layer_role: 'cape' })], expected: 'NEED_MORE_DATA' },
  { name: 'near-equivalent pants serve the same purpose', rows: [...gap, garment('office pants', 'bottom', 'grey', { subcategory: 'chino', formality_score: 0.55 })], input: { desiredRole: 'bottom', occasion: 'work' }, expected: 'NO_BUY' },
  { name: 'similar substitute with unknown formality stays unresolved', rows: [...gap, garment('office pants', 'bottom', 'grey', { formality_score: null })], input: { desiredRole: 'bottom' }, expected: 'NEED_MORE_DATA' },
  { name: 'known color conflict overrides seemingly good outfit structure', rows: [garment('red top', 'top', 'red'), garment('red shirt', 'top', 'red'), garment('yellow shoe', 'footwear', 'yellow')], input: { desiredRole: 'bottom' }, expected: 'NO_BUY' },
  { name: 'exact and near duplicate tops cannot unlock two DISTINCT outfits', rows: [...clones, clones[0]], input: { desiredRole: 'bottom' }, expected: 'NEED_MORE_DATA' },
  { name: 'same names with different color evidence still offer distinct combinations', rows: [clones[0], garment('work-shirt', 'top', 'blue', cloneDetails), ...shoes], input: { desiredRole: 'bottom' }, expected: 'BUY' },
  { name: 'mixed garments do not make a casual shoe eligible for work', rows: [...tops, ...bottoms, garment('casual shoe', 'footwear', 'black', { formality_score: 0.1 })], input: { occasion: 'work', desiredRole: 'footwear' }, expected: 'BUY' },
  { name: 'an explicitly zero budget rules out a purchase', rows: gap, input: { maximumBudgetEgp: 0 }, expected: 'NO_BUY' },
  { name: 'an unverified price under a positive cap still needs a price check', rows: gap, input: { maximumBudgetEgp: 1 }, expected: 'BUY' },
  { name: 'accessories alone do not establish a purchase case', rows: [garment('watch', 'accessory')], expected: 'NEED_MORE_DATA' },
  { name: 'bounded sample in a dense wardrobe still produces owned options', rows: dense, expected: 'RESTYLE' },
  { name: 'a sentinel row after the ordered page blocks a buy', rows: [...gap, ...Array.from({ length: 248 }, (_, i) => garment(`accessory-${i}`, 'accessory'))], expected: 'NEED_MORE_DATA' },
  { name: 'optional layers cannot inflate owned core combinations', rows: [...balanced, garment('jacket', 'outerwear'), garment('bag', 'accessory')], expected: 'RESTYLE' },
]

describe('adversarial Daily Find evaluation', () => {
  it.each(cases)('$name → $expected', ({ rows, input, expected }) => {
    const wardrobe = evidence(rows)
    const decision = decideDailyFind(wardrobe, input)
    expect(decision.decision).toBe(expected)
    const ids = new Set(wardrobe.garments.map(item => item.id))
    const sample = decision.decision === 'BUY' ? decision.unlockEvidence : decision.ownedEvidence
    expect(sample.validatedCount).toBe(sample.examples.length)
    expect(sample.validatedCount).toBeLessThanOrEqual(sample.evaluatedCount)
    expect(sample.examples.flatMap(example => example.ownedItemIds).every(id => ids.has(id))).toBe(true)
    if (decision.decision === 'BUY') {
      expect(decision.specification.price).toBeNull()
      expect(decision.unlockEvidence.validatedCount).toBeGreaterThanOrEqual(2)
      if (input?.maximumBudgetEgp) expect(decision.limitations).toContain('BUDGET_REQUIRES_PRICE_CHECK')
    }
  })

  it('counts duplicate records as theoretical opportunities without promoting repeated evidence', () => {
    const { gaps } = evaluateWardrobe(evidence(clones), { occasion: 'work', desiredRole: 'bottom' }, DEFAULT_EVALUATION_POLICY)
    expect(gaps[0].unlock).toMatchObject({ structuralOpportunities: 2, evaluatedCount: 1, validatedCount: 1, sampleBoundReached: true })
  })

  it('changes stale revisions after an edit or retirement and keeps policy and preference changes distinct', () => {
    const initial = evidence(gap, { classic: 1 })
    const decision = decideDailyFind(initial)
    const edited = evidence([...gap.slice(1), garment('top-a', 'top', 'navy')], { classic: 1 })
    const retired = evidence(gap.slice(1), { classic: 1 })
    const styleChanged = evidence(gap, { relaxed: 1 }, {
      primaryOccasion: 'mixed', style: 'relaxed', fit: 'regular', formality: 'casual', exploration: 'familiar',
    })
    expect(edited.revision).not.toBe(initial.revision)
    expect(retired.revision).not.toBe(initial.revision)
    expect(styleChanged.revision).toBe(initial.revision)
    expect(decideDailyFind(styleChanged).decisionId).not.toBe(decision.decisionId)
    expect(decideDailyFind(initial, { occasion: 'going-out' }).decisionId).not.toBe(decision.decisionId)
  })
})
